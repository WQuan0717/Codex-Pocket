// Use a real Pocket bridge client, different local workers, and a simulated UI.
// Model, history, workspace and account are isolated from the real user's data.
import {env,opts,cwd,home,server,sleep,events,calls,finish,input,waitFor,cleanup} from './fixture.mjs';
import {client} from '../../windows/codex.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const original=process.cwd();process.env=env;process.chdir(cwd);
const launch=()=>server({home,env,cwd,notify:event=>events.push(event)});
let pc,phone,neighbor,back;
const settled=async(c,id)=>assert(await waitFor(async()=>{const s=await c.ops.status(id);return s.state==='completed'&&!s.control}));
async function releasable(c,id){
 const state=await c.ops.status(id);
 return state.owner&&!state.control&&!state.prompt&&['completed','idle','interrupted'].includes(state.state)&&!(await c.ops.queue(id)).length;
}
async function acquire(action){
 const start=Date.now();let n=0;
 while(Date.now()-start<8000){
   try{await action();return {milliseconds:Date.now()-start,retries:n}}
   catch(e){if(e.code!==409&&!e.details?.includes('active writer'))throw e}
   n++;await sleep(230);
 }
 throw Error('worker still holds turn');
}
try{
 pc=await launch();
 const seed=await pc.req('thread/start',opts);assert.equal(seed.modelProvider,'garden_mock');
 await pc.req('thread/name/set',{threadId:seed.thread.id,name:'test seed'});
 phone=client();neighbor=client();
 const note=await phone.ops.create(seed.thread.id,{name:'transfer A'});
 const other=await neighbor.ops.create(seed.thread.id,{name:'unrelated B'});
 const threadId=note.id,base={threadId,excludeTurns:true};
 assert.equal(note.modelProvider,'garden_mock');assert.equal(other.modelProvider,'garden_mock');
 await phone.enqueue(threadId,randomUUID(),'phone first');
 assert(await waitFor(()=>calls.length===1));
 assert(!await releasable(phone,threadId));
 finish('pocket response');await settled(phone,threadId);
 await neighbor.enqueue(other.id,randomUUID(),'other task kept in progress');
 assert(await waitFor(()=>calls.length===2));assert(!await releasable(neighbor,other.id));
 await assert.rejects(pc.req('thread/resume',base),e=>e.details.includes('active writer'));
 const before=await neighbor.ops.status(other.id);
 assert(await releasable(phone,threadId));phone.close();
 const toPC=await acquire(async()=>assert.equal((await pc.req('thread/resume',base)).thread.id,threadId));
 const after=await neighbor.ops.status(other.id);assert(after.control&&after.turn===before.turn);
 finish('other task completed');await settled(neighbor,other.id);
 console.log('PASS phone releases only selected thread; peer resumes; unrelated active turn preserved',toPC);
 const round=await pc.req('turn/start',{threadId,input:input('pc second')});
 assert(await waitFor(()=>calls.length===3));
 finish('pc response');assert(await waitFor(()=>events.some(e=>e.method==='turn/completed'&&e.params.turn.id===round.turn.id)));
 back=client();assert.equal((await back.history(threadId)).messages.length,4);
 await assert.rejects(back.ops.ensure(threadId),e=>e.code===409);
 pc.close();const toPhone=await acquire(()=>back.ops.ensure(threadId));
 await back.enqueue(threadId,randomUUID(),'phone third');assert(await waitFor(()=>calls.length===4));
 finish('back on phone');await settled(back,threadId);
 const messages=(await back.history(threadId)).messages;
 assert.deepEqual(messages.map(m=>m.text),['phone first','pocket response','pc second','pc response','phone third','back on phone']);
 console.log('PASS peer releases, phone resumes; same id, 3 rounds 6 messages with no duplicates',toPhone);
}finally{process.chdir(original);pc?.close();phone?.close();neighbor?.close();back?.close();await cleanup()}
