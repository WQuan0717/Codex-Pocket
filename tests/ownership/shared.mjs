import {env,base,opts,cwd,home,server,sleep,log,events,calls,delta,finish,input,waitFor,toolNext,cleanup} from './fixture.mjs';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const requests=[],listen=s=>new Promise((ok,fail)=>s.on('error',fail).listen(0,'127.0.0.1',()=>ok(s.address().port)));
const portCheck=createServer();const port=await listen(portCheck);await new Promise(done=>portCheck.close(done));
const endpoint='ws://127.0.0.1:'+port,token=randomBytes(32).toString('hex');
const cp=spawn('codex.exe',['app-server','--listen',endpoint,'--ws-auth','capability-token','--ws-token-sha256',createHash('sha256').update(token).digest('hex')],{cwd,env,windowsHide:true,stdio:['ignore','ignore','pipe']});
let stderr='';cp.stderr.on('data',buf=>stderr=(stderr+buf.toString()).slice(-2600));
const clients=[];
async function connect(name){
 let sock;
 const end=Date.now()+5000;
 while(Date.now()<end && cp.exitCode==null){
  sock=new WebSocket(endpoint,{headers:{Authorization:'Bearer '+token}});
  let ok=await new Promise(resolve=>{sock.onopen=()=>resolve(true);sock.onerror=()=>resolve(false)});
  if(ok)break;await sleep(110)
 }
 if(!sock||sock.readyState!==1)throw Error('No WebSocket connection');
 clients.push(sock);let seq=0;const pending=new Map();
 const send=data=>sock.send(JSON.stringify(data));
 sock.onmessage=ev=>{
 const m=JSON.parse(ev.data);
 if(m.method){
 if(m.id!=null){requests.push({name,id:m.id,method:m.method,p:m.params,answer:r=>send({id:m.id,result:r})});return}
 events.push({name,method:m.method,t:Date.now(),p:m.params});
 }else if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}
 };
 const req=(method,params={})=>new Promise((resolve,reject)=>{
 let id=++seq;
 const timer=setTimeout(()=>reject(Error('timeout '+method)),8000);
 pending.set(id,m=>{clearTimeout(timer);m.error?reject(Error(method+': '+m.error.message.slice(0,230))):resolve(m.result)});
 send({id,method,params})
 });
 await req('initialize',{clientInfo:{name:'garden_local_'+name,title:'Local Probe '+name,version:'0.1.0'},capabilities:{experimentalApi:true}});send({method:'initialized'});
 return req
}

const starts=async (client,threadId,text)=>(await client('turn/start',{threadId,input:input(text)})).turn;
const dual=(method,test)=>['pc','pocket'].every(name=>events.some(e=>e.name===name&&e.method===method&&test(e.p)));
const done=id=>dual('turn/completed',p=>p.turn.id===id);
try{
  const pc=await connect('pc'),phone=await connect('pocket');
  const {thread,modelProvider}=await pc('thread/start',{...opts,approvalPolicy:'on-request',config:{'features.default_mode_request_user_input':true,'features.request_permissions_tool':true}});
  assert.equal(modelProvider,'garden_mock');const threadId=thread.id;
  const first=await starts(pc,threadId,'start from pc');
  assert(await waitFor(()=>calls.length===1));
  const other=await phone('thread/resume',{threadId,excludeTurns:true});assert.equal(other.thread.status.type,'active');
  delta('TEST-LIVE');assert(await waitFor(()=>dual('item/agentMessage/delta',p=>p.turnId===first.id&&p.delta.includes('TEST-LIVE'))));
  const v=await phone('turn/steer',{threadId,expectedTurnId:first.id,input:input('GREEN-219')});assert.equal(v.turnId,first.id);
  finish('first');assert(await waitFor(()=>calls.at(-1).steer));finish('steer accepted');
  assert(await waitFor(()=>done(first.id)));log('PASS shared active id / stream / peer steer / delivery');
  const second=await starts(phone,threadId,'start from pocket');
  assert(await waitFor(()=>calls.length===3));
  await pc('turn/interrupt',{threadId,turnId:second.id});
  assert(await waitFor(()=>dual('turn/completed',p=>p.turn.id===second.id&&p.turn.status==='interrupted')));log('PASS pocket starts / pc interrupts / both see interrupted');
  const ask={questions:[{header:'Color',id:'color',question:'Which color?',options:[{label:'Green',description:'Green option'},{label:'Blue',description:'Blue option'}]}]};
  toolNext('request_user_input',ask);
  const third=await starts(pc,threadId,'local question');
  assert(await waitFor(()=>requests.some(q=>q.p.turnId===third.id)||calls.length>=5));
  await sleep(200);
  let questions=requests.filter(q=>q.p.turnId===third.id);
  log('question delivered to',questions.map(q=>q.name+':'+q.method));
  let answer=questions.find(q=>q.name==='pocket')||questions[0];
  if(!answer)throw Error('No question');
  answer.answer({answers:{color:{answers:['SHARED_ANSWER']}}});
  assert(await waitFor(()=>calls.at(-1).answer));
  const cleared=await waitFor(()=>dual('serverRequest/resolved',p=>p.threadId===threadId),1400);
  log('PASS answer from',answer.name,'cleared on both',cleared);
  finish('answered');assert(await waitFor(()=>done(third.id)));
  log('permission tool advertised',calls[0].tools.includes('request_permissions'));
  toolNext('request_permissions',{reason:'Isolated workspace, deny in test',permissions:{file_system:{write:[cwd]}}});
  const fourth=await starts(phone,threadId,'ask permission only, no operation');
  assert(await waitFor(()=>requests.some(q=>q.p.turnId===fourth.id)||calls.length>=7));await sleep(250);
  const grants=requests.filter(q=>q.p.turnId===fourth.id);
  log('permission delivered to',grants.map(q=>q.name+':'+q.method));
  if(grants.length){
    const reply=grants.find(q=>q.name==='pc')||grants[0];
    reply.answer({permissions:{},scope:'turn'});log('denial sent from',reply.name);
    assert(await waitFor(()=>calls.length>=7));
  }
  log('model permission output',String(calls.at(-1).lastOutput).slice(0,180));finish('complete');assert(await waitFor(()=>done(fourth.id)));
  log('4 rounds completed, same thread, loopback only');
}finally{for(const s of clients)s.close();if(cp.exitCode==null)cp.kill();await cleanup()}
