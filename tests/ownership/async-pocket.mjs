import {home,cwd,env,opts,server,events,toolNext,calls,finish,input,waitFor,cleanup,sleep} from './async-fixture.mjs';
import {start,identity} from '../../windows/bridge.mjs';
import {client} from '../../windows/codex.mjs';
import {answersIn} from '../../windows/questions.mjs';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {request} from 'node:https';
import assert from 'node:assert/strict';
const orig=process.cwd();
process.env={...env,LOCALAPPDATA:home};process.chdir(cwd);
const secret=randomBytes(32).toString('base64url');
const store=join(home,'test-device.json');
let pc,reader,app,thread,keys,owner;
async function post(route,data,code=200,token=secret){
 return new Promise((ok,fail)=>{
  const q=request({hostname:'127.0.0.1',port:app.port,path:route,method:'POST',rejectUnauthorized:false,agent:false,
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}},res=>{
    let b='';res.on('data',p=>b+=p);res.on('end',()=>{try{assert.equal(res.statusCode,code,route+' HTTP '+res.statusCode);ok(JSON.parse(b))}catch(e){fail(e)}});
  });
  q.on('error',fail);
  q.on('socket',s=>s.once('secureConnect',()=>{
    if(createHash('sha256').update(s.getPeerCertificate().raw).digest('base64')!==keys.pin)return q.destroy(Error('Wrong lab certificate'));
    q.end(JSON.stringify(data));
  }));
 });
}
const open=async()=>{reader=client();app=await start({store,codex:reader,keys,openDesktop:async()=>{throw Error('No real desktop')}})};
const history=()=>post('/history',{thread});
const question=()=>toolNext('request_user_input_async',{questions:[{title:'选择颜色？',options:['A','B']},{title:'理由？'}]});
const until=async(fn,label,ms=13000)=>assert(await waitFor(fn,ms),label);
const completed=turn=>events.some(e=>e.method==='turn/completed'&&e.params.turn.id===turn);
const checkHistory=async mark=>{
 const items=(await pc.req('thread/items/list',{threadId:thread,limit:35,sortDirection:'desc'})).data;
 const rows=items.flatMap(v=>v.item.type==='userMessage'?answersIn(v.item.content[0].text)||[]:[]);
 assert.equal(rows.filter(x=>x.answer===mark&&x.question==='理由？').length,1);
 const h=await history();assert(!h.state.asyncQuestion&&!h.pending.length);
 assert(h.messages.some(x=>x.role==='user'&&x.text.includes('答 · '+mark)&&!x.text.includes('send_user_message_question_reply')));
};
const payload=(card,seat,mark)=>({thread,action:'replyAsync',choice:'accept',seat,key:card.key,turn:card.turn,
 answers:{[card.questions[0].id]:'B',[card.questions[1].id]:mark}});
try{
 pc=await server({home,cwd,env,notify:e=>events.push(e)});
 const t=await pc.req('thread/start',opts);assert.equal(t.modelProvider,'garden_mock');thread=t.thread.id;
 keys=identity();writeFileSync(store,JSON.stringify({ids:[thread],receipts:[],client:createHash('sha256').update(secret).digest('hex')}));
 await open();
 for(const running of [true,false]){
   const mark=running?'BLUE-816':'AMBER-417',k=calls.length;
   question();const turn=(await pc.req('turn/start',{threadId:thread,input:input('please ask')})).turn.id;
   await until(()=>calls.length>=k+2,'question tool');
   if(!running){finish('done');await until(()=>completed(turn),'idle')}
   await until(async()=>!!(await history()).state?.asyncQuestion,'card');
   const {state:s}=await history(),card=s.asyncQuestion;
   assert.equal(card.questions.length,2);assert.equal(card.questions[0].options[1].label,'B');assert.equal(card.turn,turn);
   const watch=await post('/watch',{ids:[thread]});assert.equal(watch.rows[0].asyncKey,card.key);assert(!watch.rows[0].asyncQuestion);
   const p=payload(card,s.seat,mark);
   await post('/control',p,401,'wrong');await post('/control',{...p,thread:randomUUID()},403);
   await post('/control',{...p,seat:'stale'},412);await post('/control',{...p,key:'stale'},409);
   await post('/control',{...p,answers:{}},400);await post('/control',{...p,action:'answer'},403);
   const n=calls.length;
   const receipt=await post('/control',p);assert.equal(receipt.delivery,'queued');
   await post('/control',p,409);
   if(running){
     const queued=await history();assert.equal(queued.pending.length,1);assert(queued.pending[0].answer&&!queued.pending[0].editable);
     assert(!queued.state.asyncQuestion);assert.equal(calls.length,n);
     app.close();await open();const after=await history();assert(!after.state.asyncQuestion);
     await post('/control',{...p,seat:after.state.seat},409);
     finish('finishing original turn');
   }
   await until(()=>calls.length>n,'queued delivery');
   assert(calls.at(-1)[running?'queue':'isolated']);finish('answer received');
   await until(async()=> (await history()).state?.state==='completed','settled');
   await checkHistory(mark);await post('/control',{...p,seat:(await history()).state.seat},409);
   console.log('PASS',running?'desktop busy + bridge restart':'desktop idle','one reply, no handover, stale/unauthorized/duplicate rejected');
 }
 // A real Pocket-owned thread. Both direct paths must preserve a single answer.
 owner=client();const owned=await owner.ops.create(thread,{name:'local only',fork:false});
 thread=owned.id;
 for(const running of [true,false]){
   const mark=running?'SILVER-515':'GREEN-219',k=calls.length;
   question();await owner.enqueue(thread,randomUUID(),'new question');
   await until(()=>calls.length>=k+2,'local question');
   if(!running){finish('done');await until(async()=> (await owner.ops.status(thread)).state==='completed','local idle')}
   const card=(await owner.ops.status(thread)).asyncQuestion;assert(card);
   const p=payload(card,'stand-in',mark);
   const result=await owner.ops.replyAsync(thread,p,()=>{},true);assert.equal(result.delivery,running?'steered':'started');
   if(running)finish('check input');
   await until(()=>calls.at(-1)[running?'queuedDuring':'steer'],'direct delivery');finish('done');
   await until(async()=> (await owner.ops.status(thread)).state==='completed','local done');
   await assert.rejects(owner.ops.replyAsync(thread,p,()=>{},true),e=>e.code===409);
   assert.equal((await owner.ops.queue(thread)).length,0);
   console.log('PASS Pocket-owned',result.delivery);
 }
}finally{
 app?.close();pc?.close();owner?.close();process.chdir(orig);await cleanup()
}
