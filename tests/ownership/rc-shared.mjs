// Isolated interoperability test, not a Remote Control device registration client.
// A disposable Windows app-server speaks stdio AND the native RemoteControl transport.
// Both UI peers, the cloud decision, and the model are local fixtures.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {env,cwd,opts,waitFor,toolNext,calls,finish,input,cleanup,sleep,server,home} from './fixture.mjs';
import {operations} from '../../windows/operations.mjs';
import {localBackend} from './rc-local-backend.mjs';

const expect=async (fn,what)=>assert(await waitFor(fn,5500),'No '+what);
const pass=msg=>console.log('PASS',msg);
function peer(send,name) {
  const messages=[],pending=new Map();
  let serial=0;
  const client={send,messages,receive(m){
    if(m.method){messages.push(m);client.onEvent?.(m);return}
    const settle=pending.get(m.id);
    if(settle){pending.delete(m.id);settle(m)}
  },req(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=++serial;
      const t=setTimeout(()=>{pending.delete(id);reject(Error(name+' timeout '+method))},5500);
      pending.set(id,m=>{
        clearTimeout(t);
        if(m.error)reject(Error(name+' '+method+': '+m.error.code+' '+m.error.message.slice(0,180)));
        else resolve(m.result)
      });
      send({id,method,params});
    })
  },async init(){
    await client.req('initialize',{clientInfo:{name:'pocket_lab_'+name,version:'0.0.1'},capabilities:{experimentalApi:true}});
    send({method:'initialized'});
  }};
  return client;
}
const cloud=await localBackend();
const cp=spawn('codex.exe',['app-server','--stdio'],{env,cwd,windowsHide:true,stdio:'pipe'});
cp.stderr.resume();cp.stdin.on('error',()=>{});
const pc=peer(m=>cp.stdin.write(JSON.stringify(m)+'\n'),'pc');
createInterface({input:cp.stdout}).on('line',l=>pc.receive(JSON.parse(l)));

async function phoneFor(threadId){
  const stream_id=randomUUID();let seq=0;
  const phone=peer(message=>cloud.send({type:'client_message',stream_id,seq_id:seq++,message}),'phone');
  cloud.receive((m,id)=>{if(id===stream_id)phone.receive(m)});
  await phone.init();
  const ops=operations((method,p)=>{
    // This lab only subscribes. Never send ownership policy overrides to an existing thread.
    assert.equal(p.threadId,threadId);
    return phone.req(method,method==='thread/resume'?{threadId,excludeTurns:true}:p);
  });
  let ready=false;
  const inbox=[];
  phone.onEvent=m=>{
    if(m.params?.threadId!==threadId)return;
    if(!ready)inbox.push(m);else ops.event(m,phone.send);
  };
  await ops.ensure(threadId);
  ready=true;
  for(const m of inbox)ops.event(m,phone.send);
  return {...phone,ops,status:()=>ops.status(threadId),act:b=>ops.control(threadId,b),
    close(){ops.reset();cloud.receive(null);cloud.send({type:'client_closed',stream_id,seq_id:seq++})}};
}
const ask={questions:[{header:'Test',id:'color',question:'LAB_COLOR',options:[{label:'Green',description:'First'},{label:'Blue',description:'Second'}]}]};
const start=(id,text)=>pc.req('turn/start',{threadId:id,input:input(text)}).then(r=>r.turn.id);
const get=(client,method,test)=>client.messages.find(m=>m.method===method&&test(m.params));
const prompt=(client,turn,method='item/tool/requestUserInput')=>get(client,method,p=>p.turnId===turn);
const resolved=(client,id)=>get(client,'serverRequest/resolved',p=>p.requestId===id);
const complete=(client,id,status='completed')=>get(client,'turn/completed',p=>p.turn.id===id&&p.turn.status===status);
let phone;
try{
  await pc.init();
  const rc=(method,p)=>pc.req('remoteControl/'+method,p);
  const {environmentId,clientId}=cloud;
  assert.equal((await rc('status/read')).status,'disabled');
  await rc('enable',{ephemeral:true});
  await expect(cloud.connected,'RC websocket');
  await expect(async()=> (await rc('status/read')).status==='connected','connected status');
  const code=await rc('pairing/start',{manualCode:true});
  const claimed=async()=> (await rc('pairing/status',{pairingCode:code.pairingCode})).claimed;
  const clients=async()=> (await rc('client/list',{environmentId})).data;
  assert.equal(await claimed(),false);
  assert.equal((await clients()).length,0);
  cloud.fixturePair(code);
  assert.equal(await claimed(),true);
  assert.equal((await clients())[0].clientId,clientId);
  pass('Windows RemoteControl connected to loopback; simulated device listed');

  const {thread,modelProvider}=await pc.req('thread/start',{...opts,config:{'features.default_mode_request_user_input':true}});
  assert.equal(modelProvider,'garden_mock');
  const threadId=thread.id;
  toolNext('request_user_input',ask);
  const first=await start(threadId,'question before subscription');
  await expect(()=>prompt(pc,first),'original question');
  const q=prompt(pc,first);
  assert.equal(q.params.isBlocking,false);
  phone=await phoneFor(threadId);
  await expect(()=>prompt(phone,first),'RC question');
  assert.equal(prompt(phone,first).id,q.id);
  assert.equal((await phone.status()).prompt.questions[0].question,'LAB_COLOR');
  pass('late RC subscription replayed the same default-mode question through Pocket');

  phone.close();
  await sleep(280);
  assert(!resolved(pc,q.id));
  phone=await phoneFor(threadId);
  await expect(()=>prompt(phone,first),'reconnected question');
  assert.equal(prompt(phone,first).id,q.id);
  const card=(await phone.status()).prompt;
  const reply={action:'answer',key:card.key,turn:first,choice:'accept',answers:{color:'SHARED_ANSWER'}};
  await phone.act(reply);
  await expect(()=>calls.at(-1)?.answer&&resolved(pc,q.id),'reply on original turn');
  await assert.rejects(phone.act(reply),e=>e.code===409);
  finish('answered');
  await expect(()=>complete(pc,first)&&complete(phone,first),'completion after answer');
  pass('reconnected Pocket answered; PC resolved; duplicate rejected; same turn completed');

  toolNext('request_user_input',ask);
  const second=await start(threadId,'pc answers first');
  await expect(()=>prompt(pc,second)&&prompt(phone,second),'second question');
  const q2=prompt(pc,second),secondCard=(await phone.status()).prompt;
  assert(secondCard);
  pc.send({id:q2.id,result:{answers:{color:{answers:['DESKTOP_ANSWER']}}}});
  await expect(()=>resolved(phone,q2.id)&&JSON.stringify(calls.at(-1).lastOutput)?.includes('DESKTOP_ANSWER'),'PC answer');
  assert.equal((await phone.status()).prompt,null);
  await assert.rejects(phone.act({...reply,key:secondCard.key,turn:second}),e=>e.code===409);
  finish('desktop answered');
  await expect(()=>complete(pc,second)&&complete(phone,second),'second completion');
  pass('PC answered first, Pocket dismissed stale question before turn completion');

  const third=await start(threadId,'running');
  await expect(()=>get(phone,'item/agentMessage/delta',p=>p.turnId===third),'streamed delta');
  await phone.act({action:'steer',turn:third,text:'GREEN-219'});
  finish('first part');
  await expect(()=>calls.at(-1).steer,'steering input');
  finish('steered');
  await expect(()=>complete(pc,third)&&complete(phone,third),'steered completion');
  const fourth=(await phone.req('turn/start',{threadId,input:input('from phone')})).turn.id;
  await expect(()=>get(pc,'item/agentMessage/delta',p=>p.turnId===fourth),'PC stream');
  await phone.act({action:'stop',turn:fourth});
  await expect(()=>complete(pc,fourth,'interrupted')&&complete(phone,fourth,'interrupted'),'interrupt');
  pass('live output in both directions, steering, follow-up in original thread and stop');
  // A truly blocking question (Plan mode).
  toolNext('request_user_input',ask);
  const plan=(await pc.req('turn/start',{threadId,input:input('in Plan mode'),
    collaborationMode:{mode:'plan',settings:{model:opts.model}}})).turn.id;
  await expect(()=>prompt(phone,plan)&&prompt(pc,plan),'blocking question in Plan mode');
  assert.equal(prompt(phone,plan).params.isBlocking,true);
  const planCard=(await phone.status()).prompt;
  await phone.act({...reply,key:planCard.key,turn:plan,answers:{color:'PLAN_ANSWER'}});
  await expect(()=>resolved(pc,prompt(pc,plan).id)&&JSON.stringify(calls.at(-1).lastOutput)?.includes('PLAN_ANSWER'),'Plan resolution');
  finish('plan answered');
  await expect(()=>complete(pc,plan)&&complete(phone,plan),'Plan completion');
  pass('blocking Plan question resolved on the original turn');
  phone.close();phone=null;

  // Desktop asynchronous prompts are agent messages. No JSON-RPC question callback.
  const active=(await pc.req('thread/start',{...opts,config:{'features.send_message_to_user_async':true}})).thread.id;
  const lookup=async (req)=> (await req('thread/items/list',{threadId:active,limit:25,sortDirection:'desc'})).data.map(x=>x.item);
  const askAsync=async text=>{
    toolNext('request_user_input_async',{questions:[{title:text,options:['A','B']},{title:'Reason?'}]});
    const id=await start(active,'ask without waiting');
    const event=()=>get(pc,'item/completed',p=>p.turnId===id&&p.item.delivery==='async'&&p.item.questions);
    await expect(()=>event()&&get(pc,'item/agentMessage/delta',p=>p.turnId===id),'nonblocking message');
    assert(!prompt(pc,id));
    return {id,item:event().params.item};
  };
  const wrap=(item,answers)=>{
    const body=item.questions.map((q,i)=>({questionItemId:JSON.stringify(['request_user_input_async',item.id,i]),question:q.title,answer:answers[i]}));
    return '<send_user_message_question_reply>'+'\n'+JSON.stringify(body)+'\n'+'</send_user_message_question_reply>';
  };
  const oneReply=(items,text)=>items.filter(i=>i.type==='userMessage'&&i.content?.some(c=>c.text===text)).length===1;
  const live=await askAsync('Test live choice');
  // Control: the existing Pocket design uses a separate app-server.
  const reader=await server({home,env,cwd});
  try{
    const separate=await lookup(reader.req);
    console.log('OBSERVE independent reader sees live async question:',separate.some(i=>i.id===live.item.id&&i.questions?.length===2));
  }finally{reader.close()}
  phone=await phoneFor(active);
  const question=(await lookup(phone.req)).find(i=>i.id===live.item.id);
  assert.deepEqual(question.questions,live.item.questions);
  const liveReply=wrap(question,['B','SILVER-515']);
  await phone.act({action:'steer',turn:live.id,text:liveReply});
  finish('now checking input');
  await expect(()=>calls.at(-1).queuedDuring,'live async answer reached model');
  finish('live reply received');
  await expect(()=>complete(pc,live.id)&&complete(phone,live.id),'async completion');
  assert(oneReply(await lookup(pc.req),liveReply));
  pass('two async questions recovered after late join; answer steered into same turn and persisted once');
  const idle=await askAsync('Test idle choice');
  finish('no longer running');
  await expect(()=>complete(pc,idle.id)&&complete(phone,idle.id),'async idle');
  phone.close();phone=await phoneFor(active);
  const original=(await lookup(phone.req)).find(i=>i.id===idle.item.id);
  const idleReply=wrap(original,['A','AMBER-417']);
  const next=(await phone.req('turn/start',{threadId:active,input:input(idleReply)})).turn.id;
  assert.notEqual(next,idle.id);
  await expect(()=>calls.at(-1).isolated,'idle reply reached model');
  finish('idle reply received');
  await expect(()=>complete(pc,next)&&complete(phone,next),'idle follow-up');
  const history=await lookup(pc.req);
  assert(oneReply(history,idleReply)&&oneReply(history,liveReply));
  pass('idle async reply started one new turn in original thread; both answers retained');
  phone.close();phone=null;

  const check=await pc.req('thread/start',{...opts,approvalPolicy:'on-request',config:{'features.request_permissions_tool':true}});
  const other=check.thread.id,perm='item/permissions/requestApproval';
  toolNext('request_permissions',{reason:'Test denial only',permissions:{file_system:{write:[cwd]}}});
  const approval=await start(other,'deny a simulated permission request');
  await expect(()=>prompt(pc,approval,perm),'permission request');
  phone=await phoneFor(other);
  await expect(()=>prompt(phone,approval,perm),'RC permission replay');
  assert.equal(prompt(pc,approval,perm).id,prompt(phone,approval,perm).id);
  const a=(await phone.status()).prompt;
  assert.equal(a.kind,'permissions');
  const count=calls.length;
  await phone.act({action:'answer',key:a.key,turn:approval,choice:'decline'});
  await expect(()=>resolved(pc,prompt(pc,approval,perm).id)&&calls.length>count,'denial resolved');
  assert(!JSON.stringify(calls.at(-1).lastOutput).includes('write'));
  finish('permission denied');
  await expect(()=>complete(pc,approval),'approval turn complete');
  pass('late approval delivered to Pocket and denied without executing an action');
  phone.close();phone=null;
  // Control experiment on separate isolated threads: can an independent reader submit directly?
  // Only lab-generated replies and queue entries, never a real user thread.
  const independent=await server({home,env,cwd});
  try{
    for(const running of [true,false]){
      const t=(await pc.req('thread/start',{...opts,config:{'features.send_message_to_user_async':true}})).thread.id;
      toolNext('request_user_input_async',{questions:[{title:'Comparison question',options:['A','B']}]});
      const turn=await start(t,'compare async delivery');
      await expect(()=>get(pc,'item/agentMessage/delta',p=>p.turnId===turn),'continuing turn');
      if(!running){finish('turn ended');await expect(()=>complete(pc,turn),'idle state')}
      const read=async()=> (await independent.req('thread/items/list',{threadId:t,limit:10,sortDirection:'desc'})).data.map(v=>v.item);
      const question=async()=> (await read()).find(i=>i.delivery==='async'&&i.questions?.[0]?.title==='Comparison question');
      await expect(question,'persisted question in other process');
      const text=wrap(await question(),['BLUE-816']);
      const k=calls.length;
      const delivered=()=>calls.slice(k).some(c=>c.queue);
      const phase=running?'running':'idle';
      let direct;
      try{
        const method=running?'turn/steer':'turn/start';
        await independent.req(method,{threadId:t,input:input(text),...(running?{expectedTurnId:turn}:{})});
        direct=true;
      }catch(e){direct=false;console.log('OBSERVE',phase,'separate direct reply rejected:',e.code,e.details?.replace(/[a-f0-9-]{20,}/gi,'ID').slice(0,100))}
      let entry;const since=Date.now();
      if(!direct){
        entry=(await independent.req('thread/queue/add',{threadId:t,clientUserMessageId:randomUUID(),input:input(text)})).queuedSubmission;
        assert(entry.id);
      }
      const queued=async()=> (await independent.req('thread/queue/list',{threadId:t,limit:20})).data.some(q=>q.id===entry?.id);
      if(running){
        await sleep(500);
        console.log('OBSERVE live turn: queued before completion',await queued(),'model already received',delivered());
        finish('previous reply');
      }
      let picked=await waitFor(delivered,12500);
      console.log('OBSERVE',phase,'model received:',picked,'elapsed (ms):',Date.now()-since,'still queued:',await queued());
      if(!picked&&entry&&await queued()){
        try{
          await independent.req('thread/queue/start',{threadId:t,queuedSubmissionId:entry.id});
          picked=await waitFor(delivered,2500);
          console.log('OBSERVE separate explicit queue/start delivered:',picked);
        }catch(e){
          console.log('OBSERVE separate explicit queue/start refused:',e.code,e.details?.replace(/[a-f0-9-]{20,}/gi,'ID').slice(0,100));
        }
      }
      if(picked){
        finish('reply received');
        await expect(async()=>oneReply(await read(),text),'one persisted reply');
        await sleep(300);
      }else if(entry&&await queued()){
        // Positive control. The owner can pick up that exact entry when idle.
        await pc.req('thread/queue/start',{threadId:t,queuedSubmissionId:entry.id});
        await expect(delivered,'owner picking up previously queued reply');
        finish('owner received queued answer');
        await expect(async()=>oneReply(await read(),text),'single delivery via owner');
        assert(!await queued());
        pass('owner started stalled submission exactly once');
      }
    }
  }finally{independent.close()}
  await rc('client/revoke',{environmentId,clientId});
  assert.equal((await clients()).length,0);
  await rc('disable');
  assert.equal((await rc('status/read')).status,'disabled');
  pass('simulated device removed, disposable host disabled');
}finally{
  phone?.ops.reset();
  cp.stdin.end();cloud.close();
  if(!await waitFor(()=>cp.exitCode!==null,1200))cp.kill();
  await cleanup();
}
