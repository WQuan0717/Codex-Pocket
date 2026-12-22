// Run on Windows from the Pocket checkout. Only local fixture threads and
// temporary keys. No user settings, desktop, model service or relay required.
import assert from 'node:assert/strict';
import {appendFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {request} from 'node:https';
import {home,cwd,env,opts,base,server,events,calls,toolNext,finish,input,waitFor,sleep,cleanup} from './async-fixture.mjs';
import {start,identity} from '../../windows/bridge.mjs';
import {client} from '../../windows/codex.mjs';
import {encodeReply} from '../../windows/questions.mjs';
import {experiment} from './choice-lab-gate.mjs';

const root=process.cwd(),lab=randomBytes(24).toString('hex');
const secret=randomBytes(32).toString('base64url');
const allowed=new Set();
let pc,app,reader,gate,keys;
const until=async(fn,msg,ms=4800)=>assert(await waitFor(fn,ms),msg);
const hash=x=>createHash('sha256').update(x).digest('hex');
const launch=()=>server({home,cwd,env:{...env,POCKET_CHOICE_LAB:lab},notify:e=>events.push(e)});
async function setup(){
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  assert.equal(home,env.CODEX_HOME);
  assert.equal(dirname(dirname(home)),resolve('build'));
  const script=fileURLToPath(new URL('./choice-lab-hook.mjs',import.meta.url)).replaceAll('\\','/');
  const command='node "'+script+'"';
  const hooks={};
  for(const name of ['PreToolUse','PostToolUse'])
    hooks[name]=[{matcher:'^request_user_input_async$',hooks:[{type:'command',command,timeout:8}]}];
  const file=join(home,'hooks.json');
  writeFileSync(file,JSON.stringify({hooks}),{flag:'wx'});
  pc=await launch();
  const discover=async()=> (await pc.req('hooks/list',{cwds:[cwd]})).data[0].hooks;
  const found=await discover();
  assert.equal(found.length,2);
  for(const h of found){
    assert.equal(h.sourcePath,file);assert.equal(h.command,command);
    assert.match(h.currentHash,/^sha256:[0-9a-f]{64}$/);
    appendFileSync(join(home,'config.toml'),'\n[hooks.state.'+JSON.stringify(h.key)+']\ntrusted_hash = '+JSON.stringify(h.currentHash)+'\n');
  }
  pc.close();pc=await launch();
  assert.deepEqual((await discover()).map(h=>h.trustStatus),['trusted','trusted']);
  process.env={...env,LOCALAPPDATA:home};process.chdir(cwd);
  for(let i=0;i<2;i++){
    const t=await pc.req('thread/start',opts);
    assert.equal(t.modelProvider,'garden_mock');allowed.add(t.thread.id);
  }
  const store=join(home,'lab-phone.json');
  writeFileSync(store,JSON.stringify({ids:[...allowed],receipts:[],client:hash(secret)}));
  keys=identity(join(home,'test-only'));
  reader=client();
  gate=await experiment(reader,lab,allowed);
  app=await start({store,codex:reader,keys,openDesktop:async()=>{throw Error('No desktop in this lab')}});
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
const history=thread=>phone('/history',{thread});
async function ask(id,{event='PreToolUse',online=true,wait=3600,question=choice}={}){
  Object.assign(gate.options,{event,wait,until:online?Date.now()+9000:0});
  const n=calls.length;
  toolNext('request_user_input_async',{questions:[question]});
  const {turn}=await pc.req('turn/start',{threadId:id,input:input('Isolated lab only')});
  return {id,n,turn:turn.id};
}
async function cardFor({id,turn}){
  if(!await waitFor(()=>gate.pending.has(id),4200)){
    console.log(events.filter(x=>x.method==='hook/completed').map(x=>x.params.run?.status));
    throw Error('missing question in lab');
  }
  let s;
  await until(async()=>{s=(await history(id)).state;return !!s?.asyncQuestion?.lab},'phone sees live choice');
  const card=s.asyncQuestion;
  assert.equal(s.role,'desktop');assert.equal(card.turn,turn);assert.equal(card.questions[0].question,choice.title);
  const watch=await phone('/watch',{ids:[id]});assert.equal(watch.rows[0].asyncKey,card.key);
  return {card,b:{thread:id,turn,action:'replyAsync',choice:'accept',seat:s.seat,key:card.key,
    answers:{[card.questions[0].id]:'Lilac'}}};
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
  assert.equal((await phone('/control',b)).delivery,'labSubmitted');
  await phone('/control',b,409);
  const result=await settle(test);
  assert.match(result.lastOutput,/blocked by PreToolUse.*Pocket choice 2 of 2/);
  assert(!result.lastOutput.includes('Lilac'));
  assert(!(await history(id)).state.asyncQuestion);
  console.log('PASS pre: phone option 2 in same turn. No queue or desktop card. Original tool reports blocked.');
  console.log('PASS invalid credentials, scope, approval, seat, key, turn, free text and duplicate refused.');

  // The original question is still emitted when the pre-hook returns no decision.
  for(const mode of ['timeout','disconnect','offline','free text']){
    const run=await ask(id,{online:mode!=='offline',wait:mode==='timeout'?1700:3800,
      question:mode==='free text'?{title:'Notes?'}:choice});
    let stale;
    if(mode==='timeout'||mode==='disconnect'){
      stale=(await cardFor(run)).b;
      if(mode==='disconnect')gate.drop(id);
    }
    const next=await settle(run);
    assert(!next.answer);assert(!JSON.stringify(next.lastOutput).includes('Pocket choice'));
    let native;
    await until(async()=>!!(native=(await history(id)).state?.asyncQuestion),'fallback');
    assert(!native.lab);assert.equal(native.turn,run.turn);
    if(stale){
      assert.notEqual(stale.key,native.key);await phone('/control',stale,409);
    }
    console.log('PASS '+mode+': native question in history, zero queued answers.');
  }
  const aborted=await ask(id);
  const old=(await cardFor(aborted)).b;
  await pc.req('turn/interrupt',{threadId:id,turnId:aborted.turn});
  await until(()=>completed(aborted.turn),'interrupted');
  await until(async()=>['interrupted','failed','completed'].includes((await history(id)).state?.state)||!gate.pending.has(id),'expired');
  await phone('/control',old,409);
  assert.equal(calls.length,aborted.n+1);gate.drop(id);
  console.log('PASS interrupted turn does not accept phone answer.');

  // A true native steer during a post-hook wait is accepted by the owner,
  // but an independent Pocket reader cannot see it until the hook has returned.
  const race=await ask(second,{event:'PostToolUse'});
  const active=await cardFor(race);
  const q=active.card.questions[0];
  const text=encodeReply(active.card,{[q.id]:'GREEN-219'});
  await pc.req('turn/steer',{threadId:second,expectedTurnId:race.turn,input:input(text)});
  await sleep(350);
  const before=await history(second);
  assert(before.state.asyncQuestion?.lab&&!before.messages.some(m=>m.text.includes('GREEN-219')));
  await phone('/control',active.b);
  const both=await settle(race);
  assert(both.answer&&both.steer);
  console.log('REPRO post: native steer + hook choice present together in one request. No first-wins guarantee.');
  // Simulate the manager deselecting both threads, including while an
  // authenticated read is in flight. No private profile is opened by this lab.
  const manager=new URL(app.adminURL);
  assert.equal(manager.hostname,'127.0.0.1');
  const restrict=async()=>{
    const res=await fetch(manager.origin+'/allow',{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer '+manager.hash.slice(1),'Content-Type':'application/json'},
      body:JSON.stringify({ids:[]})});
    assert(res.ok);assert.equal((await res.json()).count,0);
  };
  const snapshot=await history(second);
  assert(snapshot.messages.length>0);
  const get=reader.history;
  const incoming=Promise.withResolvers(),release=Promise.withResolvers();
  reader.history=async(...args)=>{
    const data=await get(...args);
    incoming.resolve();await release.promise;return data;
  };
  const inflight=phone('/history',{thread:second},403);
  try{await incoming.promise;await restrict()}finally{release.resolve()}
  assert.deepEqual(await inflight,{ok:false});
  assert.deepEqual((await phone('/list',{details:true})).rows,[]);
  assert.deepEqual((await phone('/watch',{ids:[id,second]})).rows,[]);
  const routes=['history','window','browse','files','image','send','send-images','document','control','create','handover'];
  for(const route of routes)assert.deepEqual(await phone('/'+route,active.b,403),{ok:false});
  console.log('PASS desktop-side withdrawal: list/watch empty, in-flight history and '+routes.length+' routes refused. Previous snapshot still exists on client.');
}finally{
  gate?.close();app?.close();if(!app)reader?.close();pc?.close();process.chdir(root);await cleanup();
}
