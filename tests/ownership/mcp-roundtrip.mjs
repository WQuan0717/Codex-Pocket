// Exercise the supported Codex MCP path with a real local app-server and a fake
// model + phone. No edits to the desktop, live application or user's Codex home.
import {env,opts,cwd,home,toolNext,server,sleep,events,calls,finish,input,waitFor,cleanup} from './fixture.mjs';
import {writeFileSync,readFileSync,appendFileSync,renameSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const script=fileURLToPath(new URL('./question-mcp-fixture.mjs',import.meta.url));
const conf='\n[mcp_servers.pocket]\ncommand='+JSON.stringify(process.execPath)+'\nargs='+JSON.stringify([script,home])+'\nrequired=true\ntool_timeout_sec=25\n[mcp_servers.pocket.tools.ask_phone]\napproval_mode="approve"\n';
appendFileSync(join(home,'config.toml'),conf);
let pc;
try{
 pc=await server({home,env,cwd,notify:m=>events.push(m)});
 const ids=[],turns=[],pending=[];
 const completed=i=>events.some(e=>e.method==='turn/completed'&&e.params.threadId===ids[i]&&e.params.turn.id===turns[i]);
 for(const label of ['A','B']){
   const {thread,modelProvider}=await pc.req('thread/start',opts);
   assert.equal(modelProvider,'garden_mock');ids.push(thread.id);
 }
 assert.notEqual(ids[0],ids[1]);writeFileSync(join(home,'allowed-tests'),JSON.stringify(ids));
 for(const i of [0,1]){
   const question='POCKET_TEST_ONLY_'+['A','B'][i];
   toolNext('ask_phone',{question});
   const r=await pc.req('turn/start',{threadId:ids[i],input:input('test same project, independent threads')});
   turns[i]=r.turn.id;
   const file=join(home,'test-question-'+i);
   assert(await waitFor(()=>{try{return JSON.parse(readFileSync(file,'utf8')).callId}catch{return false}},6500),'missing question '+i);
   pending[i]=JSON.parse(readFileSync(file,'utf8'));
   assert.equal(pending[i].threadId,ids[i]);assert.equal(pending[i].question,question);assert(pending[i].callId);
 }
 assert(!completed(0)&&!completed(1));console.log('PASS two pending questions bound to their own MCP threadId + callId in the same project');
 for(const i of [1,0]){
   const item=pending[i],text='SHARED_ANSWER_'+i;
   const answer=join(home,'test-answer-'+i);
   writeFileSync(answer+'.tmp',JSON.stringify({threadId:item.threadId,callId:item.callId,text}),{flag:'wx'});
   renameSync(answer+'.tmp',answer);
   assert(await waitFor(()=>JSON.stringify(calls.at(-1)?.lastOutput||'').includes(text)));
   assert(!JSON.stringify(calls.at(-1).lastOutput).includes('SHARED_ANSWER_'+(1-i)));
   finish('phone replied '+i);assert(await waitFor(()=>completed(i)));
   assert.equal((await pc.req('thread/turns/list',{threadId:ids[i]})).data.length,1);
   if(i===1)assert(!completed(0));
   console.log('PASS answer',i,'returned in original turn with no resume, interruption or second turn');
 }
}finally{pc?.close();await cleanup()}
for(const stream of process._getActiveHandles())if(stream.constructor.name==='Socket'&&![process.stdin,process.stdout,process.stderr].includes(stream))stream.unref();
