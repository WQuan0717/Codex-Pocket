import {env,opts,cwd,home,server,sleep,log,events,calls,finish,input,waitFor,cleanup} from './fixture.mjs';
import assert from 'node:assert/strict';
const launch=name=>server({home,env,cwd,notify:m=>events.push({name,method:m.method,p:m.params})});
const done=(name,id)=>events.some(e=>e.name===name&&e.method==='turn/completed'&&e.p.turn.id===id);
let a,b,c;
try{
 [a,b]=await Promise.all([launch('first'),launch('second')]);
 const r=await a.req('thread/start',opts);assert.equal(r.modelProvider,'garden_mock');
 const threadId=r.thread.id,base={threadId},resume=async other=>other.req('thread/resume',{threadId,excludeTurns:true});
 const attempt=async(label,op)=>{try{const out=await op();log(label,'SUCCESS',out?.thread?.status?.type||'');return true}catch(e){log(label,'REFUSED',e.code,e.details?.replace(/[a-f0-9-]{24,}/g,'ID').slice(0,180));return false}};
 const task=(await a.req('turn/start',{threadId,input:input('round 1')})).turn;
 assert(await waitFor(()=>calls.length===1));
 const direct=await attempt('steer during active',()=>b.req('turn/steer',{threadId,expectedTurnId:task.id,input:input('AMBER-417')}));
 const active=await attempt('resume during active',()=>resume(b));
 const interrupt=await attempt('interrupt during active',()=>b.req('turn/interrupt',{threadId,turnId:task.id}));
 if(!interrupt)finish('FIRST-DONE');
 assert(await waitFor(()=>done('first',task.id)));
 await sleep(500);
 log('first status',(await a.req('thread/read',base)).thread.status.type);
 let joined=await attempt('resume when idle',()=>resume(b));
 if(!joined){
   const unsub=await a.req('thread/unsubscribe',base);
   const start=Date.now();
   log('first unsubscribe',unsub.status);
   for(const after of [0,500,2000,5000,10000,19000,32000,62000]){
      await sleep(Math.max(0,start+after-Date.now()));
      const loaded=(await a.req('thread/loaded/list',{})).data.includes(threadId);
      joined=await attempt('resume after '+(Date.now()-start)+'ms, owner loaded='+loaded,()=>resume(b));
      if(joined)break;
   }
 }
 if(!joined){a.close();await sleep(2400);joined=await attempt('resume after first exited',()=>resume(b))}
 assert(joined);
 const second=(await b.req('turn/start',{threadId,input:input('round 2')})).turn;
 assert(await waitFor(()=>calls.length===2));
 finish('SECOND-DONE');assert(await waitFor(()=>done('second',second.id)));
 const read=await b.req('thread/turns/list',{threadId,itemsView:'full'});
 assert(read.data.some(t=>t.id===task.id));assert(read.data.some(t=>t.id===second.id));
 log('PASS same id, 2 turns',read.data.map(v=>v.status),'active probes',{direct,active,interrupt});
 b.close();await sleep(2300);
 c=await launch('third');
 assert(await attempt('resume back after second exited',()=>resume(c)));
 const rr=await c.req('thread/turns/list',{threadId,itemsView:'full'});
 assert(rr.data.some(t=>t.id===task.id)&&rr.data.some(t=>t.id===second.id));
 log('PASS reverse handover preserves both turns');
}finally{a?.close();b?.close();c?.close();await cleanup()}
