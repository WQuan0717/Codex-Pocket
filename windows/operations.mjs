import {randomUUID,createHash} from 'node:crypto';
import {questionCard,encodeReply,readable,queuedAnswer,answersIn} from './questions.mjs';
export function reject(code=400){throw Object.assign(Error('Pocket operation unavailable'),{code})}
export const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const safe=(x,n)=>typeof x==='string'&&x.trim()&&x.length<=n&&!x.includes('\0');
const policy={config:{'features.default_mode_request_user_input':true},sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user'};
const callbacks=new Set(['item/commandExecution/requestApproval','item/fileChange/requestApproval','item/permissions/requestApproval','item/tool/requestUserInput']);
const runnable=new Set(['commandExecution','fileChange','mcpToolCall','dynamicToolCall','webSearch','imageGeneration','collabAgentToolCall']);
const live=(t,a)=>t?.status?.type==='active'||a?.status==='inProgress';
export const human=i=>i?.type==='userMessage'||(i?.type==='agentMessage'&&(!i.phase||['commentary','final_answer'].includes(i.phase)));
const deferOutput={commandExecution:true,mcpToolCall:true};
const listOptions={sortDirection:'desc',deferImages:true,deferOutput};
export function operations(req){
 const sendingAnswers=new Map(),settledQuestions=new Map();
 const owned=new Set(),runs=new Map(),prompts=new Map(),changes=new Map(),resuming=new Map();
 function forget(key){const q=prompts.get(key);if(q){clearTimeout(q.timer);prompts.delete(key)}}
 function cancel(key){
    const q=prompts.get(key);if(!q)return;forget(key);
    q.send(q.kind==='question'?{answers:{}}:q.kind==='permissions'?{permissions:{},scope:'turn'}:{decision:'decline'});
 }
 function restrict(ids){
    for(const id of settledQuestions.keys())if(!ids.includes(id))settledQuestions.delete(id);
    for(const id of sendingAnswers.keys())if(!ids.includes(id))sendingAnswers.delete(id);
    for(const [key,q] of prompts)if(!ids.includes(q.threadId))cancel(key);
    for(const id of owned)if(!ids.includes(id))owned.delete(id);
 }
 function reset(){
    for(const key of prompts.keys())forget(key);
    owned.clear();runs.clear();changes.clear();resuming.clear();sendingAnswers.clear();settledQuestions.clear()
 }
 function event(m,send){
   const {params:p={},method}=m,id=p.threadId;
   if(m.id!=null){
     if(!callbacks.has(method)||!owned.has(id))return send({id:m.id,error:{code:-32601,message:'Unavailable in Pocket'}});
     const kind=method.includes('requestUserInput')?'question':method.includes('commandExecution')?'command':method.includes('fileChange')?'file':'permissions';
     const respond=result=>send({id:m.id,result});
     const key=randomUUID(),detail=kind==='file'?changes.get(id+':'+p.itemId):undefined;
     const details=kind==='question'?'':JSON.stringify({command:p.command,cwd:p.cwd,reason:p.reason,root:p.grantRoot,changes:detail,permissions:p.permissions||p.additionalPermissions,network:p.networkApprovalContext,environment:p.environmentId},null,2);
     const questions=kind==='question'?p.questions:undefined;
     const canAccept=details.length<=36000&&(kind!=='command'||(!!p.command&&(!p.availableDecisions||p.availableDecisions.includes('accept'))))&&(kind!=='file'||!!detail?.length);
     const payload={key,kind,turn:p.turnId,questions,canAccept,details:details.length>36000?'内容过长，无法安全显示完整请求。请拒绝后缩小改动范围。':details};
     const timer=setTimeout(()=>cancel(key),15*60000);timer.unref();
     prompts.set(key,{payload,kind,threadId:id,p,request:m.id,send:respond,timer});
     if(kind==='question'&&(!Array.isArray(questions)||!questions.length||questions.some(x=>x.isSecret)||JSON.stringify(questions).length>40000))cancel(key);
     return;
   }
   if(method==='serverRequest/resolved'){for(const [k,v] of prompts)if(v.request===p.requestId&&v.threadId===id)forget(k)}
   if(!owned.has(id))return;
   if(method==='turn/started'||method==='turn/completed'){
     const {id:turnId,status,startedAt,completedAt,durationMs}=p.turn;
     runs.set(id,{turn:{id:turnId,status,startedAt,completedAt,durationMs},tools:new Set()});
     if(method==='turn/completed'){
       for(const [k,v] of prompts)if(v.threadId===id&&v.p.turnId===p.turn.id)forget(k);
       for(const k of changes.keys())if(k.startsWith(id+':'))changes.delete(k);
     }
   }
   if(method==='item/started'||method==='item/completed'){
     const item=p.item,run=runs.get(id);
     if(item?.type==='fileChange'&&item.changes)changes.set(id+':'+item.id,item.changes);
     if(run&&runnable.has(item?.type)){if(method==='item/started')run.tools.add(item.id);else run.tools.delete(item.id)}
   }
   if(method==='turn/permissionsChanged'||method==='thread/closed'){owned.delete(id);runs.delete(id)}
 }
 function answer(id,b){
   const q=prompts.get(b.key);
   if(!q||q.threadId!==id||b.turn!==q.payload.turn||!owned.has(id))reject(409);
   const liveTurn=runs.get(id)?.turn;
   if(liveTurn&&(liveTurn.id!==b.turn||liveTurn.status!=='inProgress'))reject(409);
   if(b.choice==='decline'){cancel(b.key);return {answered:true}}
   if(b.choice!=='accept'||!q.payload.canAccept)reject();
   let result;
   if(q.kind==='question'){
     const answers=Object.create(null);
     for(const item of q.p.questions){
       const v=b.answers?.[item.id];
       if(!safe(v,4000))reject();
       answers[item.id]={answers:[v]};
     }
     result={answers};
   }else if(q.kind==='permissions')result={permissions:q.p.permissions,scope:'turn'};
   else result={decision:'accept'};
   forget(b.key);q.send(result);return {answered:true};
 }
 async function thread(id){
   const {thread:t}=await req('thread/read',{threadId:id,includeTurns:false});
   if(t.id!==id||t.attachedToThreadId||t.parentThreadId)reject(403);return t;
 }
 async function create(id,b){
   const src=await thread(id);
   if(!src.cwd||!safe(b.name,80))reject();
   const result=b.fork===true?await req('thread/fork',{threadId:id,...policy,excludeTurns:true,attachToSource:false,deferGoalContinuation:true})
      :await req('thread/start',{cwd:src.cwd,...policy,...(src.projectId?{projectId:src.projectId}:{})});
   const child=result.thread;
   if(!child?.id||child.cwd!==src.cwd||child.parentThreadId||child.attachedToThreadId||child.id===id)reject(409);
   owned.add(child.id);
   try{await req('thread/name/set',{threadId:child.id,name:b.name.trim()});child.name=b.name.trim()}catch{}
   return child;
 }
 // Handover inspects the same account & saved thread without resuming it.
 async function identity(){
   const r=await req('account/read',{refreshToken:false});
   return hash([r.account?.type,r.userId||r.account?.email||'',r.account?.workspaceName||'']);
 }
 async function inspect(id,ownedHere=false){
   const [t,s,waiting,account,goal,terminal,match]=await Promise.all([
      thread(id),status(id,true),queue(id),identity(),req('thread/goal/get',{threadId:id}),
      ownedHere?req('thread/backgroundTerminals/list',{threadId:id,limit:1}):null,
      req('thread/list',{includedThreadIds:[id],archived:false,currentAccountOnly:true,limit:1})
   ]);
   const visible=match.data.some(row=>row.id===id);
   const latestItem=await req('thread/items/list',{threadId:id,...listOptions,limit:1});
   const last=latestItem.data[0];
   const tail=hash([s.turn,last?.turnId,last?.item?.id,last?.item?.type,last?.completedAtMs]);
   return {t,s,account,visible,tail,queued:waiting.length,goal:goal.goal?.status==='active',terminal:!!terminal?.data.length};
 }
 // Only offer full access when the local Codex installation is already set to it.
 // Do not infer permission from an editable transcript or modify the user config.
 async function permitsFull(){
   try{
     const {config}=await req('config/read',{includeLayers:false});
     return config?.sandbox_mode==='danger-full-access'&&
       (config.approval_policy==null||config.approval_policy==='never');
   }catch{return false}
 }
 async function take(id,saved,sandbox){
   const full=sandbox==='danger-full-access';
   if(full&&!(await permitsFull()))reject(403);
   const config={...policy.config};
   if(saved.reasoningEffort)config.model_reasoning_effort=saved.reasoningEffort;
   // The desktop can attach other runtime roots (e.g. a visualization folder).
   // Set the project context explicitly. Full access has no filesystem sandbox.
   const options={threadId:id,excludeTurns:true,...policy,sandbox,config,allowProviderModelFallback:false,
     runtimeWorkspaceRoots:[saved.cwd],approvalPolicy:full?'never':policy.approvalPolicy};
   if(saved.model)options.model=saved.model;
   if(saved.modelProvider)options.modelProvider=saved.modelProvider;
   const r=await req('thread/resume',options);
   if(r.thread?.id!==id)reject(409);
   owned.add(id);
   return r;
 }
 async function ensure(id){
   if(owned.has(id))return;
   if(!resuming.has(id))resuming.set(id,(async()=>{
     const {thread:t}=await req('thread/resume',{threadId:id,excludeTurns:true,...policy});
     if(t.id!==id)reject(409);
     owned.add(id);
   })().finally(()=>resuming.delete(id)));
   try{await resuming.get(id)}catch{reject(409)}
 }
 // Only the initiating user message can tie a queued submission to its new turn.
 async function origin(id,turnId){
   const turn=await latest(id);
   // A live desktop turn can appear as 'interrupted' to an independent reader.
   if(turn?.id!==turnId||turn.completedAt!=null||turn.error)return null;
   return turn.items?.find(item=>item.type==='userMessage')?.clientId||null;
 }
 async function latest(id){
   const r=await req('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'summary',deferImages:true});
   return r.data[0]
 }
 // A summary can omit both the async message and a subsequent user reply.
 // Scan actual messages back to the last ordinary user input, never an earlier
 // turn. Reuse history pages and cache only completed, immutable reads.
 async function questions(id,turn,updated,getPage,fresh){
   if(!turn?.id)return;
   const stamp=turn.status==='completed'?JSON.stringify([turn.id,turn.completedAt,updated]):null;
   const hit=settledQuestions.get(id);
   if(!fresh&&stamp&&hit?.stamp===stamp)return hit.card;
   let cursor,items=[];
   for(let n=0;n<8;n++){
     const page=await getPage(cursor);
     if(!Array.isArray(page?.data))return;
     let done=false;
     for(const v of page.data){
       if(v.turnId!==turn.id){if(!items.length)return;done=true;break}
       const i=v.item;
       if(i.type==='userMessage'){
         const text=i.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n');
         if(!answersIn(text)){done=true;break}
         items.push(i);
       }else if(i.type==='agentMessage'&&i.questions?.length)items.push(i);
     }
     cursor=page.nextCursor;
     if(done||!cursor)break;
   }
   const card=questionCard(id,{...turn,items:items.reverse()});
   if(stamp)settledQuestions.set(id,{stamp,card});
   return card;
 }
 const pageFor=id=>cursor=>req('thread/items/list',{threadId:id,...listOptions,limit:84,cursor});
 async function status(id,compact=false,queued,getPage=pageFor(id),fresh=false){
   const [t,a]=await Promise.all([thread(id),latest(id)]);
   let r=runs.get(id),turn=r?.turn;
   if(!turn||turn.id!==a?.id&&a?.startedAt>=(turn.startedAt||0)&&turn.status!=='inProgress')turn=a;
   const active=live(t,turn),p=[...prompts.values()].find(v=>v.threadId===id)?.payload;
   const tool=r?.tools.size||turn?.items?.some(i=>runnable.has(i.type)&&i.status==='inProgress');
   const flags=t.status?.activeFlags||[];
   const incomplete=turn?.status==='interrupted'&&!turn.completedAt&&!turn.durationMs;
   let state=p?(p.kind==='question'?'question':'approval'):flags.includes('waitingOnApproval')?'approval':flags.includes('waitingOnUserInput')?'question':
     active?(tool?'executing':'thinking'):t.status.type==='systemError'||turn?.status==='failed'?'failed':
     incomplete?'desktop':turn?.status==='interrupted'?'interrupted':turn?.status==='completed'?'completed':'idle';
   // Async questions coexist with a running OR completed turn. Never turn them
   // into RPC approvals or change the execution state used by handover/wake.
   let card;
   if(!p&&state!=='approval'&&state!=='question'&&state!=='failed'&&state!=='interrupted'&&turn?.id===a?.id){
     card=await questions(id,a,t.updatedAt,getPage,fresh);
     if(card){
       const waiting=queued===undefined?await queue(id):await queued;
       const sent=new Set(waiting.flatMap(q=>queuedAnswer(q)?.map(row=>row.questionItemId)||[]));
       if(waiting.length>=100||card.questions.some(q=>sent.has(q.id)))card=null;
     }
     const recent=sendingAnswers.get(id);
     if(recent&&recent.key===card?.key&&recent.until>Date.now())card=null;
   }
   return {state,turn:turn?.id||'',started:turn?.startedAt||0,ended:turn?.completedAt||0,duration:turn?.durationMs||0,control:owned.has(id)&&active,
     ...(card?{asyncKey:card.key,...(compact?{}:{asyncQuestion:card})}:{}),
     owner:owned.has(id),model:t.model||'',effort:t.reasoningEffort||'',request:p?.key||'',...(compact?{}:{prompt:p||null})};
 }
 async function replyAsync(id,b,guard,managed){
   if(!safe(b.key,64)||!safe(b.turn,512)||b.choice!=='accept')reject();
   const waiting=await queue(id);
   const current=await status(id,false,waiting,undefined,true),card=current.asyncQuestion;
   if(!card||card.key!==b.key||card.turn!==b.turn||current.owner!==managed)reject(409);
   const text=encodeReply(card,b.answers);
   if(!text)reject();
   const input=[{type:'text',text,text_elements:[]}],message=randomUUID();
   guard();
   // Cover the small window between queue consumption and history visibility.
   // A missing receipt is never retried via a second transport.
   const record={key:card.key,until:Date.now()+30000};
   sendingAnswers.set(id,record);
   try{
     if(managed&&current.control){
       await req('turn/steer',{threadId:id,expectedTurnId:card.turn,input});
       return {delivery:'steered'};
     }
     if(managed&&!waiting.length){
       const {turn}=await req('turn/start',{threadId:id,clientUserMessageId:message,input});
       if(!turn?.id)reject(503);
       return {delivery:'started'};
     }
     const {queuedSubmission:q}=await req('thread/queue/add',{threadId:id,clientUserMessageId:message,input});
     if(!q?.id||q.clientUserMessageId!==message)reject(503);
     record.entry=q.id;
     return {delivery:'queued',entry:q.id,message,first:!waiting.length};
   }catch(e){
     if(!e.timeout&&e.code!==503)sendingAnswers.delete(id);
     throw e;
   }
 }
 async function control(id,b){
   if(b.action==='answer')return answer(id,b);
   if(b.action==='rename'){
      if(!safe(b.name,80))reject();await req('thread/name/set',{threadId:id,name:b.name.trim()});return {done:true}
   }
   if(b.action==='startNext'){
      const item=(await queue(id))[0];
      if(!item||item.id!==b.entry||hash(item)!==b.version||!owned.has(id)||(await thread(id)).status.type!=='idle')reject(409);
      await req('thread/queue/start',{threadId:id,queuedSubmissionId:item.id});return {done:true};
   }
   if(b.action==='delete'||b.action==='edit'){
      const item=(await queue(id)).find(q=>q.id===b.entry);
      if(!item||hash(item)!==b.version)reject(409);
      const args={threadId:id,queuedSubmissionId:item.id};
      if(b.action==='delete'){
        if(!(await req('thread/queue/delete',args)).deleted)reject(409);
        if(sendingAnswers.get(id)?.entry===item.id)sendingAnswers.delete(id);
      }
      else{
        if(!editable(item)||!safe(b.text,6000))reject();
        const input=item.input.map(it=>it.type==='text'?{type:'text',text:b.text,text_elements:[]}:it);
        await req('thread/queue/update',{...args,input,responsesapiClientMetadata:item.responsesapiClientMetadata});
      }
      return {done:true};
   }
   if(!owned.has(id)||!['steer','stop'].includes(b.action))reject(409);
   const current=await status(id);
   if(!current.control||!current.turn||current.turn!==b.turn)reject(409);
   if(b.action==='stop')await req('turn/interrupt',{threadId:id,turnId:b.turn});
   else{
     if(!safe(b.text,6000)||current.prompt)reject();
     await req('turn/steer',{threadId:id,expectedTurnId:b.turn,input:[{type:'text',text:b.text,text_elements:[]}]});
   }
   return {done:true};
 }
 function queue(id){return req('thread/queue/list',{threadId:id,limit:100}).then(v=>v.data)}
 function editable(q){return !queuedAnswer(q)&&q.input.filter(x=>x.type==='text').length===1&&q.input.every(x=>x.type==='image'||x.type==='text'&&!x.text_elements?.length&&x.text.length<=6000&&!x.text.includes('[Pocket 文件]'))}
 function pending(data){return data.map(q=>({id:q.id,version:hash(q),editable:editable(q),...(queuedAnswer(q)?{answer:true}:{}),text:readable(q.input.map(i=>i.type==='text'?i.text:'').filter(Boolean).join('\n')).slice(0,6000),images:q.input.filter(i=>i.type==='image'||i.type==='localImage').length}))}

 async function browse(id,b,mode='search'){
   const key=String(b.term||'').trim().toLowerCase(),from=Number(b.from||0),to=Number(b.to||0);
   if(key.length>160||b.cursor&&(!safe(b.cursor,2800))||mode==='search'&&!key&&!from&&!b.favorites?.length)reject();
   const favorites=new Set(Array.isArray(b.favorites)?b.favorites.slice(0,300):[]);
   const rows=[];let cursor=b.cursor||undefined,count=0,first=null,top='',reached=false;
   for(let page=0;page<(mode==='count'?3:6);page++){
     const result=await req('thread/items/list',{threadId:id,...listOptions,limit:84,cursor});
     for(const v of result.data){
       const i=v.item;
       if(!human(i))continue;
       const time=v.completedAtMs||v.startedAtMs||0;
       if(!top)top=i.id;
       if(mode==='count'){
         if(i.id===b.seen){reached=true;break}
         if(i.type==='agentMessage'&&i.phase!=='commentary'){count++;first={id:i.id,page:cursor||''}}
         continue;
       }
       const text=i.type==='userMessage'?readable((i.content||[]).filter(u=>u.type==='text').map(u=>u.text).join('\n')):(i.text||'');
       const offset=key?text.toLowerCase().indexOf(key):0;
       if(offset<0||from&&(time<from||time>=to)||favorites.size&&!favorites.has(i.id))continue;
       rows.push({id:i.id,page:cursor||'',time,role:i.type==='userMessage'?'你':i.phase==='commentary'?'进度':'Codex',
          preview:(offset>40?'…':'')+text.slice(Math.max(0,offset-40),offset+120).trim()||'图片'});
     }
     cursor=result.nextCursor;
     if(!cursor||reached||rows.length>=12||mode==='count'&&!b.seen)break;
   }
   if(mode==='count')return {top,count:b.seen?count:0,first:b.seen?first:null,more:!!b.seen&&!reached&&!!cursor};
   return {rows,cursor:cursor||''};
 }
 async function quota(){
   const x=(await req('account/rateLimits/read')).rateLimits;
   return {windows:[x?.primary,x?.secondary].filter(Boolean).map(r=>({left:Math.max(0,100-r.usedPercent),minutes:r.windowDurationMins,reset:r.resetsAt}))}
 }
 return {origin,event,create,status,thread,identity,inspect,permitsFull,take,ensure,control,replyAsync,restrict,reset,queue,pending,browse,quota,pageFor,owns:id=>owned.has(id)};
}
