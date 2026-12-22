import {hash} from '../windows/operations.mjs';
import {questionCard,encodeReply,answersIn} from '../windows/questions.mjs';
import {start,identity} from '../windows/bridge.mjs';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:https';
import {connect} from 'node:tls';
import {createRequire} from 'node:module';
import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const require=createRequire(import.meta.url);
const {PNG}=require('../windows/node_modules/pngjs');
const jsQR=require('jsqr');
const [java,classpath]=process.argv.slice(2);
const thread=randomUUID();let sent=0,seen=0;
let first;const store=mkdtempSync('build/relay-tests/state-')+'/devices.json';
const codex={ops:{restrict:()=>{},quota:async()=>({windows:[{left:47}]}),status:async()=>({state:'completed'}),browse:async()=>({count:3}),control:async()=>({done:true})},image:async(id,ref)=>id===thread&&ref==='a'.repeat(64)?first:null,read:async id=>({id}),history:async id=>({messages:['TEST-SECRET-POCKET'.repeat(12000)]}),enqueue:async(id,ticket,text,images)=>{
    if(images){assert.equal(images.length,4);assert.equal(text,'');first=images[0];assert.equal(PNG.sync.read(Buffer.from(first.split(',')[1],'base64')).width,620)}
    if(text.includes('[Pocket 文件]')){const path=text.split('[Pocket 文件] ')[1].split('\n')[0];assert.equal(readFileSync(path,'utf8'),'TEST-SECRET-POCKET')}
    sent++;return 'queued'},close(){}};
const t={id:thread,sessionId:thread,cwd:process.cwd(),name:'Sample',status:{type:'idle'},model:'local-only',modelProvider:'test'};
const probe=async()=>({t,s:{state:'completed',turn:'first'},visible:true,tail:'stub',account:'test'});
codex.ops.inspect=probe;codex.ops.permitsFull=async()=>true;
const queuedHead={id:randomUUID(),clientUserMessageId:randomUUID(),input:[{type:'text',text:'mock head'}]};
codex.ops.queue=async()=>[queuedHead];
const baseHistory=codex.history;
const card=questionCard(thread,{id:'test',status:'completed',items:[{type:'agentMessage',delivery:'async',id:'call_L1',questions:[{title:'选择？',options:['A','B']},{title:'说明？'}]}]});
let received=false;
codex.ops.replyAsync=async(id,b,check,managed)=>{
 check();assert(!managed);assert.equal(id,thread);assert.equal(b.key,card.key);assert(!received);
 const rows=answersIn(encodeReply(card,b.answers));assert.equal(rows[0].answer,'B');assert.equal(rows[1].answer,'TEST-SECRET-POCKET 😀');
 received=true;return {delivery:'queued'};
};
codex.history=async id=>({...await baseHistory(id),state:{state:'completed',...(!received?{asyncQuestion:card,asyncKey:card.key}:{})},pending:[{id:queuedHead.id,version:hash(queuedHead)}]});
let ended=0,opened=0;
const makeWorker=()=>({
 read:codex.read,history:async()=>({messages:[],state:{state:'completed'}}),
 ops:{...codex.ops,identity:async()=>'test',owns:id=>id===thread,take:async(id,original,scope)=>({thread:t,cwd:t.cwd,runtimeWorkspaceRoots:[t.cwd],model:t.model,approvalPolicy:scope==='danger-full-access'?'never':'on-request',approvalsReviewer:'user',sandbox:{type:scope==='danger-full-access'?'dangerFullAccess':'readOnly'}})},
 shutdown:async()=>{ended++;return true},close(){}});
const keys=identity();
const s=await start({host:'127.0.0.1',peer:'127.0.0.2',port:0,keys,store,codex,makeWorker,openDesktop:async id=>{assert.equal(id,thread);opened++;return true},initial:[thread]});
const proxy=createServer({pfx:readFileSync('build/relay-tests/localhost.p12'),passphrase:'local-test-only'});
const u=new URL(s.adminURL);
async function admin(route,payload={}){
 const r=await fetch(u.origin+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+u.hash.slice(1)},body:JSON.stringify(payload)});
 assert.equal(r.status,200);return r.json();
}
try{
 await admin('share',{thread,file:{name:'chart.csv',bytes:Buffer.alloc(1200000,65).toString('base64')}});
 const {qr}=await admin('invite');
 const img=PNG.sync.read(Buffer.from(qr.split(',')[1],'base64'));
 const details=JSON.parse(jsQR(img.data,img.width,img.height).data);
 proxy.on('upgrade',(req,socket,head)=>{
   assert.equal(req.url,'/pocket/v1/link');assert.equal(req.headers.authorization,undefined);assert.equal(req.headers.upgrade,'pocket-tls');seen++;
   const upstream=connect({host:'127.0.0.1',localAddress:'127.0.0.2',port:s.port,ca:require('node:tls').createSecureContext?undefined:undefined,rejectUnauthorized:false},()=>{
     const cert=upstream.getPeerCertificate();
     assert.equal(Buffer.from(cert.fingerprint256.replaceAll(':',''),'hex').toString('base64'),keys.pin);
     upstream.write('GET /pocket/v1/link HTTP/1.1\r\nHost: private\r\nConnection: Upgrade\r\nUpgrade: pocket-tls\r\nX-Pocket-Proof: '+req.headers['x-pocket-proof']+'\r\n\r\n');
     socket.pipe(upstream).pipe(socket);
   });
   const end=()=>{socket.destroy();upstream.destroy()};
   for(const stream of [upstream,socket]){stream.on('close',end);stream.on('error',end);stream.on('data',b=>{
      assert(!b.includes('TEST-SECRET-POCKET')&&!b.includes(details.code)&&!b.includes('Bearer '));
   })}
 });
 await new Promise(ok=>proxy.listen(0,'127.0.0.1',ok));
 const p=spawn(java,['-Djava.net.preferIPv4Stack=true','-Djavax.net.ssl.trustStore=build/relay-tests/localhost.p12','-Djavax.net.ssl.trustStorePassword=local-test-only','-cp',classpath,'top.wquan0717.codexpocket.RelayTest'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const exit=new Promise(res=>p.once('exit',res));
 p.stdin.write(JSON.stringify({...details,thread,outer:proxy.address().port})+'\n');
 for await(const line of createInterface({input:p.stdout})){
    if(line==='PC_BACK'){
      const pre=await admin('handover',{action:'check',thread});assert.equal(pre.action,'release');
      const result=await admin('handover',{action:'release',thread,token:pre.token,open:true});assert.equal(result.status,'released');assert.equal(result.opened,true);
      p.stdin.write('BACK\n');continue;
    }
    if(line==='REVOKE'){await admin('revoke');p.stdin.end('OK\n')}else console.log(line)
 }
 assert.equal(await exit,0);assert(received);assert.equal(sent,3);assert.equal(ended,2);assert.equal(opened,2);assert(seen>=5);
 console.log('PASS one delivery per message, no readable messages or pairing code at relay');
}finally{s.close();proxy.close();proxy.closeAllConnections()}
