// In-process synthetic model. Never opens a real user-owned thread.
import {env,opts,cwd,home,server,sleep,events,calls,finish,input,waitFor,cleanup} from './fixture.mjs';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
let pc,reader;
const launch=async label=>server({home,env,cwd,notify:e=>events.push({...e,label})});
const untilIdle=id=>waitFor(()=>events.some(e=>e.method==='turn/completed'&&e.params.turn.id===id));
const user=async(id,text)=>{const k=calls.length;const t=await pc.req('turn/start',{threadId:id,input:input(text)});assert(await waitFor(()=>calls.length===k+1));finish('ok');assert(await untilIdle(t.turn.id))};
const add=async id=>(await reader.req('thread/queue/add',{threadId:id,clientUserMessageId:randomUUID(),input:input('BLUE-816')})).queuedSubmission;
const list=async id=>(await reader.req('thread/queue/list',{threadId:id,limit:12})).data;
const wait=async(i,ms=3200)=>waitFor(()=>calls.length>i,ms);
try{
 pc=await launch('pc');reader=await launch('reader');
 const {thread,modelProvider}=await pc.req('thread/start',opts);assert.equal(modelProvider,'garden_mock');
 const id=thread.id;
 await user(id,'initial');await sleep(400);
 const k=calls.length;const one=await add(id);
 console.log('queue shape',Object.keys(one));
 const picked=await wait(k,4400);console.log('loaded but idle: picked automatically',picked,'remaining',(await list(id)).length);
 if(picked){assert(calls.at(-1).queue);finish('loaded done');await sleep(700)}else{
    const deleted=await reader.req('thread/queue/delete',{threadId:id,queuedSubmissionId:one.id});assert(deleted.deleted);
 }
 pc.close();pc=null;await sleep(1250);const j=calls.length,second=await add(id);
 assert(!(await wait(j,1400)));console.log('unloaded, add only', (await list(id)).length);
 try{const turn=await reader.req('thread/queue/start',{threadId:id,queuedSubmissionId:second.id});console.log('reader start accepted',!!turn.turn);}
 catch(e){console.log('reader start refused',e.code,e.details?.replace(/[a-f0-9-]{24,}/g,'ID').slice(0,120))}
 if(calls.length>j||await wait(j,500)){finish('reader done');await sleep(700)}
 else{
   pc=await launch('pc2');await pc.req('thread/resume',{threadId:id,excludeTurns:true});
   const auto=await wait(j,4000);console.log('resumed on pc: picked automatically',auto,'remaining',(await list(id)).length);
   if(!auto)await pc.req('thread/queue/start',{threadId:id,queuedSubmissionId:second.id});
   assert(await wait(j));assert(calls.at(-1).queue);finish('original queued delivered');await sleep(700);
 }
 assert.equal((await list(id)).length,0);console.log('PASS exactly one start for dormant thread',calls.length-j);
}finally{pc?.close();reader?.close();await cleanup()}
for(const h of process._getActiveHandles())if(h.constructor.name==='Socket'&&![process.stdin,process.stdout,process.stderr].includes(h))h.unref();
