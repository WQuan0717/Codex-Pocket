// Run on Windows from the Pocket checkout. Only local fixture threads and
// temporary keys. No user settings, desktop, model service or relay required.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:https';
import {home,cwd,env,opts,base,server,events,calls,toolNext,finish,input,waitFor,sleep,cleanup} from './async-fixture.mjs';
import {start,identity} from '../../windows/bridge.mjs';
import {client} from '../../windows/codex.mjs';
import {setup as register} from '../../windows/ask-setup.mjs';
import {installed} from '../../windows/ask.mjs';

const root=process.cwd();
const secret=randomBytes(32).toString('base64url');
const allowed=new Set();
let pc,app,reader,keys,original;
const until=async(fn,msg,ms=4800)=>assert(await waitFor(fn,ms),msg);
const hash=x=>createHash('sha256').update(x).digest('hex');
const launch=()=>server({home,cwd,env,notify:e=>events.push(e)});
async function setup(){
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  assert.equal(home,env.CODEX_HOME);
  assert.equal(dirname(dirname(home)),resolve('build'));
  original=readFileSync(join(home,'config.toml'));
  const configured=await register('--enable',home);
  assert(configured.verified);assert.equal(installed(home),configured.folder);
  assert((await register('--status',home)).verified);
  pc=await launch();
  process.env={...env,LOCALAPPDATA:home};process.chdir(cwd);
  for(let i=0;i<2;i++){
    const t=await pc.req('thread/start',opts);
    await pc.req('thread/name/set',{threadId:t.thread.id,name:'temporary assistant '+i});
    assert.equal(t.modelProvider,'garden_mock');allowed.add(t.thread.id);
  }
  const store=join(home,'lab-phone.json');
  writeFileSync(store,JSON.stringify({ids:[...allowed],receipts:[],client:hash(secret)}));
  keys=identity(join(home,'test-only'));
  reader=client();
  app=await start({store,assistant:{folder:installed(home),required:true,wait:5000,lease:16000},codex:reader,keys,openDesktop:async()=>{throw Error('No desktop in this lab')}});
}
function phone(route,data,expected=200,token=secret){
  return new Promise((ok,fail)=>{
    const req=request({hostname:'127.0.0.1',port:app.port,path:route,method:'POST',agent:false,
      rejectUnauthorized:false,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}},res=>{
      let body='';res.on('data',x=>body+=x);
      res.on('end',()=>{try{assert.equal(res.statusCode,expected,route+' HTTP '+res.statusCode);ok(JSON.parse(body))}catch(e){fail(e)}});
    });
    req.on('error',fail);req.setTimeout(5500,()=>req.destroy(Error('phone timeout')));
    req.on('socket',s=>s.once('secureConnect',()=>{
      if(createHash('sha256').update(s.getPeerCertificate().raw).digest('base64')!==keys.pin)return req.destroy(Error('lab certificate mismatch'));
      req.end(JSON.stringify(data));
    }));
  });
}
const choice={title:'Pick a colour',options:['Sky','Lilac']};
const history=(thread,assist=true)=>phone('/history',{thread,assist});
async function ask(id,{type='request_user_input_async',questions=[choice]}={}){
  const n=calls.length;
  toolNext(type,{questions});
  const {turn}=await pc.req('turn/start',{threadId:id,input:input('Isolated lab only')});
  return {id,n,turn:turn.id};
}
async function cardFor({id,turn}){
  let s;
  if(!await waitFor(async()=>{s=(await history(id)).state;return !!s?.asyncQuestion?.assistant},3600)){
    console.log(events.filter(e=>e.method==='hook/completed').map(e=>e.params?.run?.status),s?.state,s?.assistOn,calls.length);
    throw Error('no assistant choice');
  }
  const card=s.asyncQuestion;
  assert.equal(s.role,'desktop');assert.equal(card.turn,turn);
  const watch=await phone('/watch',{ids:[id],assistIds:[id]});assert.equal(watch.rows[0].asyncKey,card.key);
  return {card,b:{thread:id,turn,action:'answerAssist',choice:'accept',seat:s.seat,key:card.key,
    answers:Object.fromEntries(card.questions.map(q=>[q.id,q.options[1].label]))}};
}
const completed=turn=>events.some(e=>e.method==='turn/completed'&&e.params.turn.id===turn);
async function settle({n,id,turn}){
  await until(()=>calls.length>=n+2,'next model request');
  assert(!completed(turn));assert.equal(calls.length,n+2);
  assert.equal(events.filter(e=>e.method==='turn/started'&&e.params.turn.id===turn).length,1);
  assert.equal((await reader.ops.queue(id)).length,0);
  finish('mock complete');await until(()=>completed(turn),'turn completion');
  return calls[n+1];
}
try{
  await setup();
  const [id,second]=allowed;
  assert((await history(id)).state.assistAvailable);
  const scoped=()=>phone('/history',{thread:id,assist:false,phoneQuestions:true});
  assert((await scoped()).state.phoneQuestions);
  const desktop=await ask(id);
  await until(()=>calls.length>=desktop.n+2,'desktop question not withheld',3700);
  await settle(desktop);
  assert(!(await scoped()).state.assistPending);
  console.log("PASS desktop question left on desktop in phone-only mode");
  const n=calls.length;
  toolNext('request_user_input_async',{questions:[choice]});
  const seat=(await scoped()).state.seat;
  await phone('/send',{thread:id,text:'BLUE-816',id:randomUUID(),seat});
  const queue=await reader.ops.queue(id);
  if(queue.length)await pc.req('thread/queue/start',{threadId:id,queuedSubmissionId:queue[0].id});
  let scopedCard;
  await until(async()=>!!(scopedCard=(await scoped()).state.asyncQuestion)?.assistant,'mobile-only prompt',3700);
  assert((await phone('/watch',{ids:[id],assistIds:[],phoneQuestions:[id]})).rows[0].assistPending);
  await phone('/control',{thread:id,action:'answerAssist',seat,turn:scopedCard.turn,key:scopedCard.key,
    choice:'accept',answers:{[scopedCard.questions[0].id]:'Sky'}});
  assert.match((await settle({n,id,turn:scopedCard.turn})).lastOutput,/Q1 = option 1/);
  console.log("PASS matched actual queued clientId to same mobile turn");
  await history(id);
  const test=await ask(id);
  const {b}=await cardFor(test);
  await phone('/control',b,401,'fake');
  await phone('/control',{...b,thread:randomUUID()},403);
  await phone('/control',{...b,action:'answer'},403);
  await phone('/control',{...b,seat:'old'},412);
  await phone('/control',{...b,key:'old'},409);
  await phone('/control',{...b,turn:'other'},409);
  await phone('/control',{...b,answers:{[Object.keys(b.answers)[0]]:'other text'}},400);
  assert.equal(calls.length,test.n+1);
  assert.equal((await phone('/control',b)).delivery,'assistant');
  await phone('/control',b,409);
  const result=await settle(test);
  assert.match(result.lastOutput,/blocked by PreToolUse.*Q1 = option 2 of 2/);
  assert(!result.lastOutput.includes('Lilac'));
  assert(!(await history(id)).state.asyncQuestion);
  console.log('PASS pre: phone option 2 in same turn. No queue or desktop card. Original tool reports blocked.');
  console.log('PASS invalid credentials, scope, approval, seat, key, turn, free text and duplicate refused.');


  const sync=await ask(id,{type:'request_user_input',questions:[{header:'A',id:'color',question:'Decision?',options:[{label:'One',description:'a'},{label:'Two',description:'b'}]}]});
  const syncCard=await cardFor(sync);
  assert.equal(syncCard.card.questions[0].options[1].description,'b');
  await phone('/control',syncCard.b);
  assert.match((await settle(sync)).lastOutput,/Pocket choice|Q1 = option 2/);
  console.log('PASS blocking question with choices');
  await history(id,false);
  await phone('/watch',{ids:[id],assistIds:[id]});
  const batch=await ask(id,{questions:[choice,{title:'Pick a time',options:['Today','Tomorrow']}]});
  let alert;
  await until(async()=>{alert=(await phone('/watch',{ids:[id],assistIds:[id]})).rows[0];return alert.assistPending},'watch-only enabled');
  assert(!alert.asyncQuestion);
  const multi=await cardFor(batch);
  assert.equal(multi.card.key,alert.asyncKey);
  multi.b.answers[multi.card.questions[0].id]='Sky';
  await phone('/control',multi.b);
  assert.match((await settle(batch)).lastOutput,/Q1 = option 1 of 2, Q2 = option 2 of 2/);
  console.log('PASS notification-only heartbeat, two choices in one turn.');
  for(const mode of ['timeout','return','offline','free text']){
    await history(id,mode!=='offline');
    const run=await ask(id,{questions:[mode==='free text'?{title:'Notes?'}:choice]});
    let stale;
    if(mode==='timeout'||mode==='return'){
      stale=(await cardFor(run)).b;
      if(mode==='return')await phone('/control',{...stale,choice:'desktop'});
    }
    await until(()=>calls.length>=run.n+2,'fallback after '+mode,7500);
    const next=await settle(run);
    assert(!JSON.stringify(next.lastOutput).includes('Duplicate display'));
    let native;
    await until(async()=>!!(native=(await history(id)).state?.asyncQuestion),'fallback');
    assert(!native.assistant);assert.equal(native.turn,run.turn);
    if(stale){
      assert.notEqual(stale.key,native.key);await phone('/control',stale,409);
      await phone('/control',{...stale,action:'replyAsync'},409);
    }
    console.log('PASS '+mode+': original question restored, zero queued answers.');
  }
  await history(id);
  const aborted=await ask(id);
  const old=(await cardFor(aborted)).b;
  await pc.req('turn/interrupt',{threadId:id,turnId:aborted.turn});
  await until(()=>completed(aborted.turn),'interrupted');
  await sleep(250);
  await phone('/control',old,409);
  assert.equal(calls.length,aborted.n+1);
  console.log('PASS interrupted turn rejects old answer.');
  const task=await ask(second);
  await settle(task);
  assert(!(await history(second,false)).state.assistOn);
  console.log('PASS no interaction with non-armed second thread.');
  await history(second);
  const last=await ask(second);
  const finalCard=await cardFor(last);
  const manager=new URL(app.adminURL);
  const resultScope=await fetch(manager.origin+'/allow',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+manager.hash.slice(1),'Content-Type':'application/json'},body:JSON.stringify({ids:[]})});
  assert(resultScope.ok);
  await phone('/control',finalCard.b,403);
  assert(!JSON.stringify((await settle(last)).lastOutput).includes('Duplicate display'));
  console.log('PASS revoking access during a question immediately releases the original tool.');
}finally{
  app?.close();if(!app)reader?.close();pc?.close();process.chdir(root);
  try{if(installed(home)){
    await register('--disable',home);
    assert.equal(installed(home),undefined);
    assert(readFileSync(join(home,'config.toml')).equals(original));
    console.log('PASS restored config byte-for-byte');
  }}finally{await cleanup()}
}
