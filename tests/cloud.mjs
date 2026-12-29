import {start,identity} from '../windows/bridge.mjs';
import {join,resolve} from 'node:path';
import https from 'node:https';
import {syncBuiltinESMExports,createRequire} from 'node:module';
import {readFileSync,mkdtempSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {createServer} from 'node:tls';
import {connect,createServer as tcp} from 'node:net';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {PNG}=require('../windows/node_modules/pngjs');
const jsQR=require('jsqr');
const [java,cp,python,mode]=process.argv.slice(2),live=mode==='live';
const custom=mode==='custom',migrate=mode==='local';
let upgraded=false;
const staging=mode==='stage',stage=staging?readFileSync('build/stagepath','utf8').trim():'';
if(staging)assert(/^\/root\/pocket-1\.0-stage-[a-zA-Z0-9]{8}$/.test(stage));
const ssh=['-o','BatchMode=yes','-o','ConnectTimeout=8','-o','StrictHostKeyChecking=yes'];
let remote=process.env.POCKET_RELAY_SSH;
if(staging||live){
 if(!remote)remote=readFileSync('.private/relay-ssh-host.txt','utf8').trim();
 assert(remote&&!/^-|\s/.test(remote),'Set POCKET_RELAY_SSH to an SSH alias or user@host.');
}
const tmp=mkdtempSync(resolve('build/relay-tests/cloud-')),env={...process.env,POCKET_DATA:tmp};
let hub,proxy,endpoint=true,port=443;
const ids=[],phones=[],computers=[],sockets=new Set();
function admin(...args){
 assert(args.every(x=>/^[\w-]+$/.test(x)));
 const data=staging||live?execFileSync('ssh',[...ssh,remote,staging?'POCKET_DATA='+stage+'/isolated python3 -I -B '+stage+'/pocket.py':'/opt/pocket-relay-v2/admin',...args],{windowsHide:true}):execFileSync(python,['relay/pocket.py',...args],{env,windowsHide:true});
 return JSON.parse(data.toString())
}
function issue(name){
 const v=admin('invite',name,'--hours','1');ids.push(v.id);return v;
}
async function local(){
 let backend;
 if(staging){
   const tmp=tcp();await new Promise(ok=>tmp.listen(0,'127.0.0.1',ok));backend=tmp.address().port;await new Promise(ok=>tmp.close(ok));
   hub=spawn('ssh',[...ssh,'-o','ExitOnForwardFailure=yes','-L','127.0.0.1:'+backend+':127.0.0.1:18763',remote,'cd '+stage+' && python3 -I -B stage.py'],{stdio:['pipe','pipe','inherit'],windowsHide:true});
   assert.equal((await once(hub.stdout,'data'))[0].toString().trim(),'READY');
 }else{
   hub=spawn(python,['relay/pocket.py','serve','--port','0'],{env,stdio:['ignore','pipe','inherit'],windowsHide:true});
   const [line]=await once(hub.stdout,'data');backend=Number(line.toString().trim().split(' ').at(-1));
 }
 assert(backend>0);
 proxy=createServer({pfx:readFileSync('build/relay-tests/localhost.p12'),passphrase:'local-test-only'},s=>{
   const u=connect({host:'127.0.0.1',port:backend});
   function stop(){s.destroy();u.destroy();sockets.delete(s)}
   sockets.add(s);
   for(const f of [u,s]){
     f.on('error',stop);f.on('close',stop);
     f.on('data',c=>assert(!c.includes('PRIVATE-TEST-PAYLOAD')));
   }
   s.pipe(u).pipe(s);
 });
 proxy.on('tlsClientError',()=>{});
 await new Promise(r=>proxy.listen(0,'127.0.0.1',r));port=proxy.address().port;
 endpoint={hostname:'127.0.0.1',servername:'localhost',port,ca:readFileSync('build/relay-tests/ca.pem')};
}
async function pc(name){
 const dir=join(tmp,name),id=randomUUID(),keys=identity(dir);
 const c={id,sent:0,extra:randomUUID()};
 c.restart=async()=>{
   c.app?.close();
   c.app=await start({keys,store:join(dir,'devices.json'),initial:[id],cloud:custom||upgraded?true:endpoint,configurable:custom||upgraded,codex:{
     close(){},read:async t=>({id:t}),history:async()=>({sample:'TEST'.repeat(105000)}),
     list:async()=>[id,c.extra].map((id,i)=>({id,title:'PRIVATE-TEST-PAYLOAD '+i,project:'Pocket',updated:100-i})),
     enqueue:async(i,k,text)=>{assert.equal(i,id);assert.equal(text,'PRIVATE-TEST-PAYLOAD ☁');c.sent++;return 'queued'}
   }});
 };
 await c.restart();
 c.post=async(route,data={},expected=200)=>{
   if(custom&&route==='enroll'){route='configure';data={...data,kind:'relay',address:'https://relay.example.test:9443/'}}
   const u=new URL(c.app.adminURL);
   const r=await fetch(u.origin+'/'+route,{method:'POST',headers:{Authorization:'Bearer '+u.hash.slice(1),'Content-Type':'application/json'},body:JSON.stringify(data)});
   assert.equal(r.status,expected);return r.json();
 };
 c.settle=async phase=>{
   for(let j=0;j<165;j++){
     const now=(await c.post('status')).relay;
     if(now.phase===phase)return now;
     await sleep(120);
   }
   throw Error(name+' relay did not reach '+phase+' (current '+c.app.status().phase+')');
 };
 c.qr=async()=>{
   const img=PNG.sync.read(Buffer.from((await c.post('invite')).qr.split(',')[1],'base64'));
   return JSON.parse(jsQR(img.data,img.width,img.height).data)
 };
 computers.push(c);return c;
}
function phone(c,peer){
 const opts=['-Djava.net.preferIPv4Stack=true','-Dfile.encoding=UTF-8'];
 if(!live)opts.push('-Djavax.net.ssl.trustStore=build/relay-tests/localhost.p12','-Djavax.net.ssl.trustStorePassword=local-test-only');
 const p=spawn(java,[...opts,'-cp',cp,'top.wquan0717.codexpocket.CloudPhone'],{stdio:['pipe','pipe','inherit'],windowsHide:true});
 const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]();
 p.stdin.on('error',()=>{});phones.push(p);
 c.expect=async s=>assert.equal((await lines.next()).value,s);
 c.send=s=>p.stdin.write(s+'\n');
 c.send(JSON.stringify({qr:c.code,port,tag:c.tag,thread:c.id,peer:peer.id,otherRoute:peer.code.route,extra:custom?c.extra:null}));
}
const deadline=setTimeout(()=>{console.error('Test timed out');for(const p of phones)p.kill();hub?.kill();process.exit(2)},130000);
try{
 if(!live)await local();
 if(custom||migrate){
   const request=https.request;
   https.request=(opts,...args)=>{
     if(!custom&&opts.hostname==='127.0.0.1'){
       assert.equal(opts.hostname,'127.0.0.1');
       return request(opts,...args);
     }
     assert.equal(opts.hostname,custom?'relay.example.test':'monitor.wquan0717.top');assert.equal(opts.port,custom?9443:443);
     return request({...opts,...endpoint},...args);
   };
   syncBuiltinESMExports();
 }
 const a=await pc('A'),b=await pc('B'),first=issue('qa-'+randomUUID().slice(0,8));
 await a.post('invite',{},409);
 assert.equal((await a.post('enroll',{invite:first.code})).result,'registered');
 assert.equal((await b.post('enroll',{invite:first.code})).result,'invalid');
 const second=issue('qa-'+randomUUID().slice(0,8));
 assert.equal((await b.post('enroll',{invite:second.code})).result,'registered');
 for(const c of computers){
    c.tag=(await c.settle('online')).tag;
    const firstQR=await c.post('invite',{reuse:true});
    const sameQR=await c.post('invite',{reuse:true});
    assert(firstQR.qr===sameQR.qr&&firstQR.expires===sameQR.expires);
    const nextQR=await c.post('invite',{reuse:false});
    assert(firstQR.qr!==nextQR.qr);
    c.code=await c.qr();assert.equal(c.code.v,custom?3:2);
 }
 assert.notEqual(a.tag,b.tag);assert.notEqual(a.code.pin,b.code.pin);
 console.log('PASS one-time invites, separate registration, QR, pin and device code');
 if(process.env.POCKET_TEST_HEARTBEAT==='1'){
    await sleep(22000);
    assert(computers.every(c=>c.app.status().phase==='online'));
    console.log('PASS idle relay heartbeat before first pairing');
 }
 phone(a,b);phone(b,a);
 await Promise.all(computers.map(c=>c.expect('PAIRED')));
 for(const c of computers){assert.equal(c.sent,1);assert(c.app.status().paired)}
 console.log('PASS two concurrent Android clients, isolated history, wrong route, wrong pin, duplicate send');
 if(custom){
   const {pairing}=await a.post('status');
   await a.post('phone-sync',{enabled:true,pairing});
   a.send('SYNC');b.send('DENIED');
   await Promise.all(computers.map(c=>c.expect('SYNCED')));
   assert.equal((await a.post('status')).count,2);
   assert.equal((await b.post('status')).count,1);
   console.log('PASS Android sync catalog and selection through isolated relay, separate grant per computer');
 }
 if(migrate)upgraded=true;
 await a.restart();await a.settle('online');
 if(migrate){
   const state=await a.post('status');
   assert.equal(state.network.selected.kind,'relay');assert(state.paired);assert.equal(state.count,1);
   console.log('PASS 1.1 registration migration retains route, pairing and grants');
 }
 if(!live){for(const s of sockets)s.destroy();await sleep(2500);await Promise.all(computers.map(c=>c.settle('online')))}
 for(const c of computers)c.send('CHECK');
 await Promise.all(computers.map(c=>c.expect('RESTORED')));
 console.log('PASS restart and reconnect with saved pairing');
 if(custom){
   const view=admin('status');
   assert.equal(view.devices.length,2);
   assert(view.devices.every(d=>d.online&&d.used&&d.paired===1&&d.links>0));
   assert.equal(view.events.filter(e=>e.kind==='paired').length,2);
   for(const secret of [first.code,second.code,a.code.route,b.code.route,'PRIVATE-TEST-PAYLOAD'])assert(!JSON.stringify(view).includes(secret));
   console.log('PASS independent relay, pairing events, active connection counts, no secrets in status');
   for(let n=0;n<2;n++)assert.deepEqual(admin('rename',second.id,'desk-2'),{renamed:true,id:second.id,label:'desk-2'});
   assert.equal(admin('rename','0000000000000000','not-registered').renamed,false);
   const renamed=admin('status');
   assert.equal(renamed.events.filter(e=>e.kind==='renamed').length,1);
   assert.equal(renamed.devices.find(d=>d.id===second.id).label,'desk-2');
   assert.equal(renamed.devices.find(d=>d.id===first.id).label,view.devices.find(d=>d.id===first.id).label);
   assert(renamed.devices.every(d=>d.online&&d.paired===1));
   console.log('PASS rename is scoped, idempotent and preserves pairing');
 }
 assert.equal(admin('revoke',first.id).revoked,1);
 if(custom)assert.deepEqual(admin('status').devices.map(x=>x.id),[second.id]);
 ids.splice(ids.indexOf(first.id),1);
 await a.settle('revoked');
 a.send('REVOKED');b.send('OK');
 await Promise.all(computers.map(c=>c.expect('PASS')));
 console.log('PASS live revocation closes active phone, second computer unaffected');
}finally{
 clearTimeout(deadline);
 for(const p of phones)p.kill();
 for(const c of computers)c.app.close();
 for(const s of sockets)s.destroy();
 proxy?.close();if(staging)hub?.stdin.end();else hub?.kill();
 for(const id of ids)assert.equal(admin('revoke',id).revoked,1);
}
