// The test has no external listeners. Both adapters and the peer are simulated.
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import https from 'node:https';
import {syncBuiltinESMExports,createRequire} from 'node:module';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {start,identity} from '../windows/bridge.mjs';
import {endpoint,addresses,permitted,perServer,legacyRelay} from '../windows/connections.mjs';
const require=createRequire(import.meta.url);
const {PNG}=require('../windows/node_modules/pngjs'),jsQR=require('jsqr');
for(const v of ['relay','http://relay.example','https://example.org/?token=a','localhost','192.168.1.2','relay.example:0','a.test:99999','a@b.test','a.test./'])assert(!endpoint(v),v);
assert.equal(endpoint('https://My.Relay.Example:443/').address,'my.relay.example');
const nic=(address,netmask='255.255.255.0')=>[{address,netmask}];
os.networkInterfaces=()=>({'Wi-Fi':nic('192.168.20.2'),Tailscale:nic('100.94.20.1','255.255.255.255'),VPN:nic('100.95.1.1'),WAN:nic('203.0.113.2'),VMware:nic('192.168.22.1')});
syncBuiltinESMExports();
const [lan,tail]=addresses();
assert.equal(addresses().length,2);
assert(permitted(lan,'192.168.20.78'));assert(!permitted(lan,'192.168.21.78'));
assert(permitted(tail,'100.64.80.11'));assert(!permitted(tail,'100.128.80.11'));
const listen=net.Server.prototype.listen;
let port,remote;
net.Server.prototype.listen=function(...args){
 if(args[0]?.port===47861){
   assert([lan.ip,tail.ip].includes(args[0].host));
   args[0]={port:0,host:'127.0.0.1'};
   this.prependListener('connection',socket=>Object.defineProperty(socket,'remoteAddress',{value:remote}));
   this.once('listening',()=>port=this.address().port);
 }
 return listen.apply(this,args);
};
const dir=mkdtempSync('build/direct-'),keys=identity(dir);
assert.deepEqual(perServer(keys,legacyRelay,true),keys);
assert.notEqual(perServer(keys,'a.example').route,perServer(keys,'b.example').route);
assert.notEqual(perServer(keys,'a.example',false,'1').device,perServer(keys,'a.example',false,'2').device);
const id=randomUUID(),store=join(dir,'devices.json');
const launch=()=>start({cloud:true,configurable:true,initial:[id],store,keys,codex:{close(){},read:async()=>({id})}});
let app=await launch();
async function admin(route,body={},expected=200){
 const u=new URL(app.adminURL);
 const r=await fetch(u.origin+'/'+route,{method:'POST',headers:{Authorization:'Bearer '+u.hash.slice(1),'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal(r.status,expected);return r.json();
}
function post(route,data,qr,token){
 return new Promise((ok,no)=>{
   const req=https.request({hostname:'127.0.0.1',port,path:'/'+route,method:'POST',rejectUnauthorized:false,agent:false,
     headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}},r=>{
      const raw=r.socket.getPeerCertificate().raw;
      assert.equal(createHash('sha256').update(raw).digest('base64'),qr.pin);
      r.resume();r.on('end',()=>ok(r.statusCode));
   });
   req.setTimeout(5000,()=>req.destroy());req.on('error',no);req.end(JSON.stringify(data));
 });
}
try{
 for(const choice of [lan,tail]){
   assert.equal((await admin('status')).network.phase,'new');
   assert.equal((await admin('configure',{kind:'lan',ip:'0.0.0.0'})).result,'missing');
   assert.equal((await admin('configure',choice)).result,'registered');
   const png=PNG.sync.read(Buffer.from((await admin('invite')).qr.split(',')[1],'base64'));
   const qr=JSON.parse(jsQR(png.data,png.width,png.height).data);
   assert.equal(qr.v,3);assert.equal(qr.mode,choice.kind);assert.equal(qr.ip,choice.ip);assert.equal(qr.port,47861);
   assert(!qr.route&&!qr.server);
   const secret=randomBytes(32).toString('base64url');
   remote='203.0.113.9';
   await assert.rejects(post('pair',{code:qr.code,secret},qr,secret));
   remote=choice.ip;
   assert.equal(await post('pair',{code:qr.code,secret},qr,secret),200);
   assert.equal(await post('list',{},qr,secret),200);
   assert.notEqual(await post('status',{},qr,secret),200);
   await admin('configure',{kind:'reset'},409);
   app.close();app=await launch();
   assert.equal((await admin('status')).network.selected.kind,choice.kind);
   assert.equal(await post('list',{},qr,secret),200);
   await admin('revoke');assert.equal(await post('list',{},qr,secret),401);
   await admin('configure',{kind:'reset'});
   console.log('PASS simulated '+choice.kind+' adapter, QR, TLS pin, peer filter, pair, restart, management isolation and revoke');
 }
}finally{app.close()}
