// All writes for an id, including /send, go through the same exclusion guard.
// A reader never resumes a thread. Each active Pocket thread gets one writer.
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {resolve,toNamespacedPath} from 'node:path';
import {uuid} from './codex.mjs';
import {hash,reject} from './operations.mjs';

// Windows may return the same absolute directory with or without the extended-length prefix.
const canon=s=>typeof s==='string'&&s?toNamespacedPath(resolve(s)).toLowerCase():'';
const sameProject=(before,after)=>before.id===after.id&&before.sessionId===after.sessionId&&
  before.projectId===after.projectId&&canon(before.cwd)===canon(after.cwd)&&before.modelProvider===after.modelProvider;
const stamp=(x,mode,epoch)=>hash([mode,epoch,x.t.id,x.t.sessionId,x.t.projectId,canon(x.t.cwd),
    x.t.modelProvider,x.t.model,x.t.reasoningEffort,x.account,x.tail,x.s.turn]);
function barrier(x,fromPhone){
 if(x.queued)return 'queue';
 if(x.s.request||['approval','question'].includes(x.s.state))return 'approval';
 if(x.goal)return 'goal';
 if(x.terminal)return 'terminal';
 if(x.s.control||x.t.status.type==='active'||['executing','thinking'].includes(x.s.state))return 'running';
 if(!['idle','completed','interrupted','failed'].includes(x.s.state))return 'uncertain';
 if(fromPhone?x.t.status.type!=='idle':!['idle','notLoaded'].includes(x.t.status.type))return 'uncertain';
 if(!fromPhone){
   if(!x.visible)return 'notVisible';
   if(!x.t.cwd||x.t.ephemeral||x.t.parentThreadId||x.t.attachedToThreadId||x.t.environments?.some(e=>e.environmentId!=='local'))return 'environment';
 }
 return '';
}
// Send stable reason codes only. Do not expose raw RPC errors or local paths.
function profileIssue(r,before,requested){
 const t=before.t;
 if(!r.thread||!sameProject(t,r.thread)||canon(t.cwd)!==canon(r.cwd))return 'project';
 if(t.model&&t.model!==r.model)return 'model';
 if(t.reasoningEffort&&t.reasoningEffort!==r.reasoningEffort)return 'effort';
 const full=requested==='danger-full-access';
 if(r.approvalPolicy!==(full?'never':'on-request')||r.approvalsReviewer!=='user')return 'reviewer';
 const sandbox=r.sandbox?.type;
 if(full?sandbox!=='dangerFullAccess':sandbox!=='readOnly'&&!(requested==='workspace-write'&&sandbox==='workspaceWrite'))return 'sandbox';
 const extraRoots=[...(r.runtimeWorkspaceRoots||[]),...(r.sandbox.writableRoots||[])];
 if(extraRoots.some(s=>canon(s)!==canon(t.cwd)))return 'roots';
 return '';
}
export function openNative(id){
 if(process.platform!=='win32'||!uuid.test(id))return Promise.resolve(false);
 // The only argument is a validated UUID, never a command or user-supplied URL.
 return new Promise(ok=>{
   const cp=spawn('pwsh.exe',['-NoProfile','-NonInteractive','-Command',
     "Start-Process -ErrorAction Stop -FilePath 'codex://threads/"+id+"'"],{windowsHide:true,stdio:'ignore'});
   const timer=setTimeout(()=>ok(false),3500);timer.unref();
   cp.once('error',()=>{clearTimeout(timer);ok(false)});
   cp.once('exit',code=>{clearTimeout(timer);ok(code===0)});
 });
}
export function handovers({reader,make,state,persist,open=openNative}){
 const writers=new Map(),tickets=new Map(),generations=new Map(),busy=new Set();
 // A borrowed session is never reacquired implicitly at startup. Threads
 // created by Pocket keep their previous managed preference across restarts.
 state.managed??=[];
 const active=id=>writers.get(id);
 const clientFor=id=>active(id)?.client||reader;
 const preferred=id=>state.managed.includes(id);
 const mode=id=>active(id)?.closing?'releasing':active(id)?'phone':preferred(id)?'restore':'desktop';
 function epoch(id){if(!generations.has(id))generations.set(id,randomUUID());return generations.get(id)}
 function describe(id){
   const role=mode(id);
   return {role,managed:role==='phone'||role==='restore',seat:epoch(id),profile:active(id)?.sandbox||''};
 }
 function bump(id){tickets.delete(id);generations.set(id,randomUUID())}
 function remember(id,c,sandbox){
   const seat={client:c,sandbox,closing:false};writers.set(id,seat);bump(id);
   c.onLost?.(lost=>{if(lost===id&&active(id)===seat&&!seat.closing)drainWriter(id,seat)});
   c.onExit?.(()=>{if(active(id)===seat){writers.delete(id);bump(id)}});
 }
 function forgetPreference(id){
   if(preferred(id)){state.managed=state.managed.filter(x=>x!==id);persist()}
 }
 function begin(id,expected){
   if(busy.has(id)||active(id)?.closing)reject(409);
   if(expected&&epoch(id)!==expected)reject(412);
   busy.add(id);
 }
 async function exclusive(id,expected,operation){
   begin(id,expected);try{return await operation()}finally{busy.delete(id)}
 }
 const blocked=(id,reason,detail='')=>({status:'blocked',reason,...(detail?{detail}:{}),...describe(id)});
 async function create(id,b,guard){
   const c=make();let saved=false;
   try{
     const t=await c.ops.create(id,b);guard();
     if(!uuid.test(t.id)||state.ids.includes(t.id)||state.ids.length>=24)reject(409);
     state.ids.push(t.id);state.managed.push(t.id);
     try{persist()}catch(e){state.ids.pop();state.managed.pop();throw e}
     remember(t.id,c,'');saved=true;
     return {...reader.summary(t),...describe(t.id)};
   }finally{if(!saved)c.close()}
 }
 // Only legacy and Pocket-created threads are eligible for auto-restoration.
 async function ensure(id,guard){
   if(!preferred(id)||active(id))return clientFor(id);
   const c=make();let saved=false;
   try{
     await c.ops.ensure(id);guard();
     remember(id,c,'');saved=true;return c;
   }finally{if(!saved)c.close()}
 }
 async function transfer(id,b,guard,admin=false){
   guard();
   const role=mode(id),action=b.action,release=role==='phone'||role==='restore';
   if(role==='releasing')return blocked(id,'releasing');
   if(!['check','take','release'].includes(action))reject();
   if(admin&&!release)return blocked(id,'changed');
   if(action!=='check'&&(action==='release')!==release)return blocked(id,'changed');
   const current=clientFor(id);
   let before;
   try{before=await current.ops.inspect(id,role==='phone')}
   catch(e){guard();return blocked(id,e.timeout?'timeout':'inspect',e.code===403?'environment':'preflight')}
   guard();if(role!==mode(id)||current!==clientFor(id))return blocked(id,'changed');
   const reason=barrier(before,role==='phone');
   if(reason&&!(role==='restore'&&reason==='notVisible'))return blocked(id,reason,
     reason==='uncertain'&&before.s.state==='desktop'?'unfinished':reason==='approval'&&before.s.state==='question'?'question':'');
   const sig=stamp(before,role,epoch(id));
   if(action==='check'){
     const token=randomUUID();
     const fullToken=(!release&&!admin&&await current.ops.permitsFull?.())?randomUUID():null;
     guard();
     if(current!==clientFor(id)||role!==mode(id))return blocked(id,'changed');
     tickets.set(id,{token,fullToken,sig,expires:Date.now()+150000,admin});
     return {status:'confirm',token,...(fullToken?{fullToken}:{}),...describe(id),action:release?'release':'take',
       model:before.t.model||'',effort:before.t.reasoningEffort||'',title:before.t.name?.slice(0,100)||'',cwd:before.t.cwd};
   }
   const ticket=tickets.get(id);
   if(!ticket||ticket.token!==b.token||ticket.admin!==admin)return blocked(id,'changed','ticket');
   if(Date.now()>=ticket.expires)return blocked(id,'changed','expired');
   if(ticket.sig!==sig)return blocked(id,'changed','snapshot');
   if(release){
     tickets.delete(id);
     const slot=active(id);
     forgetPreference(id);
     if(slot){
       slot.closing=true;
       const ended=await slot.client.shutdown();
       if(!ended)return blocked(id,'releasing');
       if(active(id)===slot){writers.delete(id);bump(id)}
     }else bump(id);
     guard();
     const opened=b.open===true&&await open(id);
     return {status:'released',opened,...describe(id)};
   }
   const full=b.sandbox==='danger-full-access';
   if(full){
     if(!ticket.fullToken||ticket.fullToken!==b.fullToken||admin)return blocked(id,'profile','fullAccess');
   }else if(!['workspace-write','read-only'].includes(b.sandbox)||b.fullToken)reject();
   const c=make();let accepted=false;
   try{
     if(await c.ops.identity()!==before.account)return blocked(id,'account');
     guard();
     let actual;
     try{actual=await c.ops.take(id,before.t,b.sandbox)}
     catch(e){
       if(full&&e.code===403)return blocked(id,'profile','fullAccess');
       return blocked(id,e.held?'held':e.timeout?'timeout':'resume');
     }
     const issue=profileIssue(actual,before,b.sandbox);
     if(issue)return blocked(id,'profile',issue);
     let after;
     try{after=await c.ops.inspect(id,true)}
     catch(e){guard();return blocked(id,e.timeout?'timeout':'inspect','recheck')}
     guard();
     if(!sameProject(before.t,after.t))return blocked(id,'profile','project');
     if(after.account!==before.account)return blocked(id,'account');
     if(before.s.turn&&!after.visible)return blocked(id,'notVisible');
     if(before.tail!==after.tail||after.s.turn!==before.s.turn)return blocked(id,'changed','history');
     if(mode(id)!==role)return blocked(id,'changed','role');
     const problem=barrier(after,true);
     if(problem)return blocked(id,problem);
     if(!c.ops.owns(id))return blocked(id,'resume');
     remember(id,c,actual.sandbox.type);accepted=true;
     return {status:'acquired',...describe(id),model:actual.model||'',effort:actual.reasoningEffort||''};
   }finally{
     if(!accepted){if(c.ops.owns(id))await c.shutdown();else c.close()}
   }
 }
 function drainWriter(id,slot){
   slot.closing=true;bump(id);
   slot.client.ops.restrict([]);
   // Stop admitting writes but don't interrupt a live turn.
   const drain=async()=>{
     if(active(id)!==slot)return;
     try{
       const info=await slot.client.ops.inspect(id,true);
       if(!barrier(info,info.t.status.type!=='notLoaded')){await slot.client.shutdown();return}
     }catch{}
     const timer=setTimeout(drain,5000);timer.unref();
   };
   drain().catch(()=>{});
 }
 function restrict(ids){
   tickets.clear();reader.ops?.restrict(ids);
   state.managed=state.managed.filter(id=>ids.includes(id));
   for(const [id,slot] of writers)if(!ids.includes(id)&&!slot.closing)drainWriter(id,slot);
 }
 function close(){
   tickets.clear();for(const {client:c} of writers.values()){c.ops.restrict([]);c.close()}
   writers.clear();reader.close();
 }
 return {mode,describe,exclusive,create,ensure,transfer,clientFor,restrict,close,busy:id=>busy.has(id)};
}
