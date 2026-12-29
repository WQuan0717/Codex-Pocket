// Both clients use loopback. The pairing, grants and Codex rows are disposable.
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {request} from 'node:https';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {identity,start} from '../windows/bridge.mjs';

const require=createRequire(import.meta.url);
const {PNG}=require('../windows/node_modules/pngjs'),jsQR=require('jsqr');
const temp=mkdtempDisposableSync(join(tmpdir(),'pocket-sync-'));
const rows=Array.from({length:25},(_,i)=>({
 id:randomUUID(),title:'笔记 '+i,project:'示例',updated:1730000000-i,
 model:'private',effort:'private',cwd:'private',preview:'private',messages:['private']
}));
const ids=rows.map(t=>t.id),[a,b]=ids,old=randomUUID();
let app,keys,secret,available=rows,sends=0;
const codex={
 // A desktop title may fall back to a message preview. The phone must opt out.
 list:({metadataOnly}={})=>metadataOnly?available:available.map(t=>({...t,title:t.preview})),
 read:id=>({id}),history:()=>({messages:['private']}),
 ops:{inspect:()=>({queued:1}),restrict(){}},enqueue(){sends++},close(){}
};
const launch=()=>start({keys,store:join(temp.path,'devices.json'),initial:[old],codex,
 makeWorker:()=>assert.fail('unexpected worker'),openDesktop:async()=>false});
const headers=token=>({'Content-Type':'application/json',Authorization:'Bearer '+token});
async function admin(route,data={},expected=200){
 const u=new URL(app.adminURL);
 const r=await fetch(u.origin+'/'+route,{method:'POST',headers:headers(u.hash.slice(1)),
   body:JSON.stringify(data),signal:AbortSignal.timeout(5000)});
 assert.equal(r.status,expected,'admin /'+route);
 return r.json();
}
async function phone(route,data={},expected=200){
 const r=await new Promise((resolve,reject)=>{
   const req=request({hostname:'127.0.0.1',port:app.port,path:'/'+route,method:'POST',
     headers:headers(secret),agent:false,rejectUnauthorized:false,signal:AbortSignal.timeout(5000)},resolve);
   req.on('error',reject);req.end(JSON.stringify(data));
 });
 assert.equal(createHash('sha256').update(r.socket.getPeerCertificate().raw).digest('base64'),keys.pin);
 let body='';r.setEncoding('utf8');for await(const chunk of r)body+=chunk;
 assert.equal(r.statusCode,expected,'phone /'+route);
 const result=JSON.parse(body);
 if(r.statusCode!==200)assert.deepEqual(result,{ok:false});
 return result;
}
async function pair(){
 const png=PNG.sync.read(Buffer.from((await admin('invite')).qr.split(',')[1],'base64'));
 const {code}=JSON.parse(jsQR(png.data,png.width,png.height).data);
 secret=randomBytes(32).toString('base64url');
 await phone('pair',{code,secret});
 const state=await admin('status');
 assert.equal(state.phoneSync,false);assert.match(state.pairing,/^.+$/);
 return state;
}
// Hold exactly one Codex call across a change of authorization, without sleeps.
async function during(target,method,post,change){
 const entered=Promise.withResolvers(),release=Promise.withResolvers(),original=target[method];
 target[method]=async(...args)=>{
   target[method]=original;entered.resolve();await release.promise;return original(...args);
 };
 const pending=post();
 try{
   await Promise.race([entered.promise,pending.then(()=>assert.fail('expected Codex '+method))]);
   await change();
 }finally{target[method]=original;release.resolve()}
 await pending;
}
const duringList=(post,change)=>during(codex,'list',post,change);

try{
 keys=identity(temp.path);app=await launch();
 const fresh=await admin('status');
 assert.equal(fresh.pairing,'');assert.equal(fresh.phoneSync,false);assert.match(fresh.revision,/^.+$/);
 await admin('phone-sync',{enabled:true,pairing:''},409);
 const {pairing,revision}=await pair();
 const toggle=async enabled=>{
   const result=await admin('phone-sync',{enabled,pairing});
   assert.equal(result.phoneSync,enabled);assert.match(result.revision,/^.+$/);
 };
 const catalog=()=>phone('sync-catalog');
 const save=(snapshot,ids,status)=>phone('sync-save',{revision:snapshot.revision,ids},status);
 const check=({revision},status)=>phone('sync-status',{revision},status);
 await phone('sync-catalog',{},403);await phone('sync-save',{ids:[a],revision},403);
 await check({revision},403);
 await admin('phone-sync',{enabled:true,pairing:randomUUID()},409);
 await admin('phone-sync',{enabled:'true',pairing},400);
 await toggle(true);
 const pc=await admin('catalog'),first=await catalog();
 assert.equal(pc.revision,(await admin('status')).revision);
 assert.match(first.revision,/^.+$/);assert.deepEqual(first.ids,[old]);
 assert.deepEqual(await check(first),{current:true});
 assert.deepEqual(Object.keys(first).sort(),['ids','revision','rows']);
 assert.deepEqual(first.rows.map(t=>t.id).sort(),[...ids].sort());
 for(const {locked,...row} of first.rows){
   if(locked!==undefined)assert.equal(typeof locked,'boolean');
   const {id,title,project,updated}=rows.find(t=>t.id===row.id);
   assert.deepEqual(row,{id,title,project,updated});
 }
 assert.deepEqual((await phone('list')).rows,[{id:old}]);
 await phone('history',{thread:a},403);
 await phone('send',{thread:a,id:randomUUID(),text:'fixture'},403);
 assert.equal(sends,0);
 await phone('sync-save',{ids:[a]},409);
 for(const invalid of [null,[null],['bad'],[a,a],ids])await save(first,invalid,400);
 await save(first,[a,randomUUID()],403);
 assert.deepEqual((await catalog()).ids,[old]);
 const full=[old,...ids.slice(0,23)],saved=await save(first,full);
 assert.equal(saved.count,24);assert.deepEqual(saved.ids,full);
 await check(first,409);
 await admin('allow',{ids:[b],revision:pc.revision},409);
 const before=await catalog();
 await admin('allow',{ids:[b]}); // Legacy manager without a revision.
 await save(before,[a],409);
 assert.deepEqual((await catalog()).ids,[b]);
 await save(await catalog(),[old],403);
 const visible=await catalog();
 available=rows.slice(1);
 await save(visible,[b,a],409);
 const narrowed=await catalog();
 available=rows;
 await save(narrowed,[b,a],403);
 assert.deepEqual((await catalog()).ids,[b]);

 const desktop=await admin('catalog'),mobile=await catalog();
 await duringList(()=>save(mobile,[a,b],409),()=>admin('allow',{ids:[a],revision:desktop.revision}));
 assert.deepEqual((await catalog()).ids,[a]);
 await phone('history',{thread:b},403);
 await during(codex.ops,'inspect',()=>phone('handover',{thread:a,action:'check'}),async()=>{
   const busy=await catalog();
   assert.equal(busy.rows.find(t=>t.id===a).locked,true);
   await save(busy,[b],409);
 });
 const granted=await catalog();
 assert.deepEqual(granted.ids,[a]);
 await duringList(()=>phone('sync-catalog',{},409),async()=>{
   await toggle(false);
   await check(granted,403);
   await phone('sync-catalog',{},403);await save(granted,[b],403);
   assert.deepEqual((await phone('list')).rows,[{id:a}]);
   await toggle(true);
 });
 await check(granted,409);
 await save(granted,[b],409);
 const previous=await catalog();
 app.close();app=await launch();
 await save(previous,[b],409);
 const active=await admin('status');
 assert.equal(active.phoneSync,true);
 const restored=await catalog();
 assert.deepEqual(restored.ids,[a]);
 await duringList(()=>save(restored,[b],401),()=>admin('revoke'));
 await check(restored,401);
 await phone('sync-catalog',{},401);
 assert.equal((await admin('status')).pairing,'');
 const next=await pair();
 assert.notEqual(next.pairing,active.pairing);
 await admin('phone-sync',{enabled:true,pairing:active.pairing},409);
 await phone('sync-catalog',{},403);
 console.log('PASS phone sync permissions, minimal catalog, selection limits, stale changes, restart and re-pairing');
}finally{app?.close();temp.remove()}
