// Test the boundary between a thread writer and a reader. Every profile below
// is a new test directory under build, no real desktop, network or credentials.
import {cwd,env,home,server,opts,calls,finish,waitFor,input,cleanup} from './async-fixture.mjs';
import {client} from '../../windows/codex.mjs';
import {copyFileSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const root=process.cwd(),other=join(dirname(home),'separate-profile');
const title='PocketViewLab'+randomUUID().replaceAll('-','').slice(0,9);
const marker='visible-to-owner-'+randomUUID();
let desktop,separate,pocket;
async function inspect(pc,threadId){
  const flags={};
  const test=async(k,op)=>{try{flags[k]=!!(await op())}catch(e){if(!Number.isInteger(e.code))throw e;flags[k]=e.code}};
  const list={includedThreadIds:[threadId],archived:false,limit:2};
  await test('listed',async()=> (await pc.req('thread/list',list)).data.some(t=>t.id===threadId));
  await test('searchBody',async()=>JSON.stringify(await pc.req('thread/search',{searchTerm:marker})).includes(threadId));
  await test('searchTitle',async()=>JSON.stringify(await pc.req('thread/search',{searchTerm:title})).includes(threadId));
  await test('readTitle',async()=> (await pc.req('thread/read',{threadId,includeTurns:false})).thread.name===title);
  await test('readHistory',async()=>JSON.stringify(await pc.req('thread/items/list',{threadId,limit:15})).includes(marker));
  await test('resume',async()=> (await pc.req('thread/resume',{threadId,excludeTurns:true})).thread.id===threadId);
  await test('queue',async()=>{
    const message=randomUUID();
    const {queuedSubmission:q}=await pc.req('thread/queue/add',{threadId,clientUserMessageId:message,input:input('test message only')});
    const visible=(await pocket.ops.queue(threadId)).some(i=>i.id===q.id);
    assert((await pc.req('thread/queue/delete',{threadId,queuedSubmissionId:q.id})).deleted);
    return visible;
  });
  return flags;
}
try{
  process.env={...env,LOCALAPPDATA:home};process.chdir(cwd);
  mkdirSync(other);copyFileSync(join(home,'config.toml'),join(other,'config.toml'));
  desktop=await server({env,home,cwd});
  separate=await server({env,home:other,cwd});
  const t=await desktop.req('thread/start',opts);assert.equal(t.modelProvider,'garden_mock');
  await desktop.req('thread/name/set',{threadId:t.thread.id,name:'privacy lab seed'});
  pocket=client();
  const {id,modelProvider}=await pocket.ops.create(t.thread.id,{name:title});
  assert.equal(modelProvider,'garden_mock');
  await pocket.enqueue(id,randomUUID(),marker);
  assert(await waitFor(()=>calls.length===1));finish('response for lab');
  assert(await waitFor(async()=> (await pocket.ops.status(id)).state==='completed'));
  await pocket.enqueue(id,randomUUID(),'keep this turn active');
  assert(await waitFor(()=>calls.length===2));
  const before=await pocket.ops.status(id);
  assert(before.owner&&before.control);
  const same=await inspect(desktop,id),different=await inspect(separate,id);
  console.log('Writer = Pocket. Same local profile:',same);
  console.log('Other fresh local profile:',different);
  assert.equal(same.readHistory,true);assert.equal(same.queue,true);assert.equal(typeof same.resume,'number');
  assert.notEqual(different.readHistory,true);assert.notEqual(different.queue,true);
  const after=await pocket.ops.status(id);
  assert(after.owner&&after.control&&after.turn===before.turn);
  assert.equal((await pocket.ops.queue(id)).length,0);
  finish('done');assert(await waitFor(async()=> (await pocket.ops.status(id)).state==='completed'));
  console.log('PASS exclusive writing does not imply exclusive viewing. Original turn intact.');
}finally{desktop?.close();separate?.close();pocket?.close();process.chdir(root);await cleanup()}
