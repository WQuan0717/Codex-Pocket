import {env,opts,cwd,home,server,sleep,log,events,calls,finish,input,waitFor,toolNext,cleanup} from './fixture.mjs';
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


const ask={questions:[{header:'Which',id:'color',question:'POCKET_Q_LATE',options:[{label:'Green',description:'First'},{label:'Blue',description:'Second'}]}]};
let other;
try{
 const pc=await connect('pc');
 const {thread,modelProvider}=await pc('thread/start',{...opts,config:{'features.default_mode_request_user_input':true}});
 assert.equal(modelProvider,'garden_mock');
 const threadId=thread.id;
 const otherNotifications=[];
 other=await server({home,cwd,env,notify:m=>otherNotifications.push(m.method)});
 const on=async(label,api)=>{
   const {thread:t}=await api('thread/read',{threadId,includeTurns:false});
   const page=await api('thread/items/list',{threadId,limit:8,sortDirection:'desc',deferImages:true});
   log(label,'status',t.status.type,t.status.activeFlags||[],'can read actual question from history',JSON.stringify(page).includes('POCKET_Q_LATE'));
 };
 toolNext('request_user_input',ask);
 const {turn}=await pc('turn/start',{threadId,input:input('test interactive question')});
 const q=name=>requests.find(x=>x.name===name&&x.method==='item/tool/requestUserInput'&&x.p.turnId===turn.id);
 assert(await waitFor(()=>q('pc')));log('PASS question already pending on owner');
 await on('owner',pc);await on('independent',other.req);
 let refused=false;
 try{await other.req('thread/resume',{threadId,excludeTurns:true})}catch(e){refused=/active writer|another.*writer/i.test(e.details||'')}
 log('independent reader: held',refused,'notifications',otherNotifications.length);
 assert(refused);
 const late=await connect('late');
 await sleep(260);
 log('connected, no subscription: question',!!q('late'));
 const resumed=await late('thread/resume',{threadId,excludeTurns:true});assert.equal(resumed.thread.id,threadId);
 await on('late after resume',late);
 await waitFor(()=>q('late'),2300);
 const delivery=q('late');log('late request replay',!!delivery,'same request id',delivery?.id===q('pc').id);
 assert(delivery);assert.equal(delivery.id,q('pc').id);
 const writer=delivery;
 writer.answer({answers:{color:{answers:['SHARED_ANSWER']}}});
 assert(await waitFor(()=>calls.at(-1)?.answer));log('PASS model received answer from',writer.name);
 assert(await waitFor(()=>events.some(e=>e.name==='pc'&&e.method==='serverRequest/resolved'&&e.p.requestId===q('pc').id)));
 log('PASS owner resolved existing request');
 finish('ok');assert(await waitFor(()=>events.some(e=>e.name==='pc'&&e.method==='turn/completed'&&e.p.turn.id===turn.id)));
 // Positive control: Pocket is already subscribed for the next question.
 toolNext('request_user_input',ask);
 const second=await pc('turn/start',{threadId,input:input('second question')});
 const secondQ=()=>requests.find(x=>x.name==='late'&&x.p.turnId===second.turn.id);
 assert(await waitFor(secondQ));secondQ().answer({answers:{color:{answers:['LATE_SECOND']}}});
 assert(await waitFor(()=>JSON.stringify(calls.at(-1).lastOutput)?.includes('LATE_SECOND')));
 finish('done');
 assert(await waitFor(()=>events.some(e=>e.name==='pc'&&e.method==='turn/completed'&&e.p.turn.id===second.turn.id)));
 log('PASS pre-connected client answered the next question; model and PC received the result');

 // A separate thread requests a permission without performing any operation.
 const check=await pc('thread/start',{...opts,approvalPolicy:'on-request',config:{'features.request_permissions_tool':true}});
 const aid=check.thread.id;
 toolNext('request_permissions',{reason:'Isolated test. Deny without any file operation.',permissions:{file_system:{write:[cwd]}}});
 const step=await pc('turn/start',{threadId:aid,input:input('fake permission only')});
 const prompt=name=>requests.find(e=>e.name===name&&e.p.threadId===aid&&e.p.turnId===step.turn.id&&e.method==='item/permissions/requestApproval');
 const count=calls.length;
 await waitFor(()=>prompt('pc')||calls.length>count+1,4000);
 if(prompt('pc')){
   const after=await connect('after');await after('thread/resume',{threadId:aid,excludeTurns:true});
   await waitFor(()=>prompt('after'),2000);
   log('permission replay to late subscriber',!!prompt('after'),'same id',prompt('after')?.id===prompt('pc').id);
   const deny=prompt('after')||prompt('pc');
   deny.answer({permissions:{},scope:'turn'});assert(await waitFor(()=>calls.length>count+1));
   log('PASS permission denied by',deny.name);
 }else log('permission prompt unavailable for this test');
 finish('done');await waitFor(()=>events.some(e=>e.method==='turn/completed'&&e.p.turn.id===step.turn.id),2000);
}finally{
 other?.close();for(const s of clients)s.close();if(cp.exitCode==null)cp.kill();await cleanup()
}
for(const h of process._getActiveHandles())if(h.constructor.name==='Socket'&&![process.stdin,process.stdout,process.stderr].includes(h))h.unref();
