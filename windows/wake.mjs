// Opening the native chat may cause Codex to drain the existing queue. Never
// send text a second time, take over the thread, or start a different item.
import {hash,reject} from './operations.mjs';
import {openNative} from './handover.mjs';

export function desktopWake({reader,seats,state,open=openNative,delay=6000,recheck=15000,now=Date.now}){
 const attempts=new Map(),last=new Map(),heads=new Map();
 const allowed=(id,slot)=>state.client&&state.client===slot.client&&state.ids.includes(id)&&
   seats.mode(id)==='desktop'&&seats.describe(id).seat===slot.seat;
 const visible=(id,slot)=>attempts.get(id)===slot&&allowed(id,slot);
 function clear(id){
   clearTimeout(attempts.get(id)?.timer);attempts.delete(id);
 }
 function reset(){for(const id of attempts.keys())clear(id);last.clear();heads.clear()}
 function describe(id,head){
   if(seats.mode(id)!=='desktop'){heads.delete(id);return {}}
   if(!head)heads.delete(id);
   else if(heads.get(id)?.version!==head.version)heads.set(id,{version:head.version,since:now()});
   const item=attempts.get(id);
   let wake='ready';
   if(item&&head&&visible(id,item)&&head.id===item.entry&&(!item.version||head.version===item.version)){
     wake=item.phase;
     if(wake==='requested'&&now()-item.at>15000)wake='waiting';
   }
   const stalled=head&&now()-heads.get(id).since>=15000;
   return {wake,...(stalled?{stalled:head.version}:{})};
 }
 async function request(id,slot){
   if(!visible(id,slot))reject(412);
   const snap=await reader.ops.inspect(id,false);
   if(!visible(id,slot))reject(412);
   slot.retry=false;
   if(!snap.visible||snap.t.parentThreadId||snap.t.attachedToThreadId||snap.t.ephemeral||snap.goal||
      snap.s.control||snap.s.request||!['idle','notLoaded'].includes(snap.t.status?.type))return {wake:slot.phase='busy'};
   if(!['completed','idle'].includes(snap.s.state)){
     slot.retry=['desktop','thinking','executing'].includes(snap.s.state);
     return {wake:slot.phase='busy'};
   }
   const [head]=await reader.ops.queue(id);
   if(!visible(id,slot))reject(412);
   if(!head||head.id!==slot.entry||(slot.version&&slot.version!==hash(head))||
       (slot.message&&slot.message!==head.clientUserMessageId)){
     clear(id);return {wake:'changed'};
   }
   if(last.has(id)&&now()-last.get(id)<12000)return {wake:slot.phase='cooldown'};
   slot.version=hash(head);last.set(id,now());slot.phase='opening';
   let opened=false;
   try{opened=await open(id)}catch{}
   slot.at=now();slot.phase=opened?'requested':'failed';
   return {wake:slot.phase};
 }
 async function manual(id,b){
   if(!b.entry||typeof b.entry!=='string'||typeof b.version!=='string'||!b.version||!b.seat)reject();
   const slot={client:state.client,seat:b.seat,phase:'checking',entry:b.entry,version:b.version};
   if(!allowed(id,slot))reject(412);
   clear(id);attempts.set(id,slot);
   try{return await request(id,slot)}catch(e){slot.phase='failed';throw e}
 }
 function schedule(id,seat,entry,message){
   const slot={client:state.client,seat,entry,message,phase:'scheduled',since:now()};
   if(!entry||!message||!seat||!allowed(id,slot))return false;
   const prev=attempts.get(id);
   if(prev&&visible(id,prev)&&prev.phase==='scheduled')return false;
   // Only a new, explicitly opted-in submission may schedule the foreground action.
   clear(id);attempts.set(id,slot);
   async function check(){
     if(!visible(id,slot)||now()-slot.since>15*60000)return;
     try{
       await seats.exclusive(id,seat,async()=>{
         const [head]=await reader.ops.queue(id);
         if(!visible(id,slot))return;
         if(!head||head.id!==entry||head.clientUserMessageId!==message){clear(id);return}
         if(!slot.version)slot.version=hash(head);
         const result=await request(id,slot);
         if(result.wake==='busy'&&slot.retry&&visible(id,slot)&&now()-slot.since<15*60000){
           slot.timer=setTimeout(check,recheck);slot.timer.unref();
         }
       });
     }
     catch{slot.phase='failed'}
   }
   slot.timer=setTimeout(check,delay);
   slot.timer.unref();return true;
 }
 return {manual,schedule,describe,reset,clear};
}
