import {spawn} from 'node:child_process';
import {server,sleep} from './rpc-stdio.mjs';
import {randomBytes,createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import assert from 'node:assert/strict';
import {join,dirname,basename,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const tmpdir=()=>fileURLToPath(new URL('../../build/',import.meta.url));
import {createServer} from 'node:http';
const root=mkdtempSync(join(tmpdir(),'PocketOwnerLab-')),home=join(root,'state'),cwd=join(root,'workspace');
mkdirSync(home);mkdirSync(cwd);
const log=(...args)=>console.log(...args);
const listen=s=>new Promise((ok,fail)=>s.on('error',fail).listen(0,'127.0.0.1',()=>ok(s.address().port)));
const events=[],calls=[],scripts=[];
function toolNext(name,args){scripts.push({name,args})}let response;let itemId;
const push=(type,payload)=>{if(!response?.writableEnded)response.write('event: '+type+'\ndata: '+JSON.stringify({type,...payload})+'\n\n')};
const delta=text=>push('response.output_text.delta',{item_id:itemId,output_index:0,content_index:0,delta:text});
function finish(text){
 if(!response||response.writableEnded)return;
 const item={id:itemId,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]};
 push('response.output_item.done',{output_index:0,item});
 push('response.completed',{response:{id:'r'+calls.length,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:5,total_tokens:15}}});
 response.end();
}
const fake=createServer(async(req,res)=>{
 if(!req.url.endsWith('/responses')||req.method!=='POST'){res.writeHead(404);res.end();return}
 let raw='';for await(const chunk of req)raw+=chunk;
 const count=calls.length+1;calls.push({steer:raw.includes('GREEN-219'),queue:raw.includes('BLUE-816'),isolated:raw.includes('AMBER-417'),queuedDuring:raw.includes('SILVER-515')});
 const request=JSON.parse(raw);
 calls.at(-1).answer=raw.includes('SHARED_ANSWER');
 calls.at(-1).tools=request.tools?.flatMap(t=>t.tools?.map(k=>k.name)??[t.name])||[];
 calls.at(-1).lastOutput=request.input?.filter(t=>t.type==='function_call_output').at(-1)?.output;
 response=res;itemId='msg-'+count;
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 push('response.created',{response:{id:'r'+count,status:'in_progress',output:[]}});
 if(scripts.length){
   const {name,args}=scripts.shift();
   const item={id:'fc_'+count,type:'function_call',status:'completed',name,call_id:'spec'+count,arguments:JSON.stringify(args)};
   const namespace=request.tools?.find(group=>group.type==='namespace'&&group.tools?.some(t=>t.name===name));
   if(namespace)item.namespace=namespace.name;
   push('response.output_item.done',{output_index:0,item});
   push('response.completed',{response:{id:'r'+count,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:5,total_tokens:15}}});res.end();return;
 }
 push('response.output_item.added',{output_index:0,item:{type:'message',id:itemId,status:'in_progress',role:'assistant',content:[]}});
 delta('alpha'+count);
});
const base='http://127.0.0.1:'+(await listen(fake))+'/v1';
const env={...process.env};
for(const k of Object.keys(env))if(/^(CODEX_|OPENAI_|CHATGPT_|.*PROXY$)/i.test(k))delete env[k];
Object.assign(env,{CODEX_HOME:home,OPENAI_BASE_URL:base,NO_PROXY:'127.0.0.1,localhost'});
const cfg='model="local-test"\nmodel_provider="garden_mock"\ncheck_for_update_on_startup=false\n[model_providers.garden_mock]\nname="Garden local test"\nwire_api="responses"\nbase_url="'+base+'"\nrequest_max_retries=0\nstream_max_retries=0\n[analytics]\nenabled=false\n';
writeFileSync(join(home,'config.toml'),cfg+'\n[features]\ndefault_mode_request_user_input=true\n');
const input=text=>[{type:'text',text,text_elements:[]}];
const opts={cwd,model:'local-test',modelProvider:'garden_mock',sandbox:'read-only',approvalPolicy:'never',historyMode:'paginated',ephemeral:false};
async function waitFor(test,ms=11000){const until=Date.now()+ms;do{if(await test())return true;await sleep(70)}while(Date.now()<until);return false}
async function cleanup(){
  fake.close();fake.closeAllConnections();await sleep(4000);
  if(dirname(resolve(root))===resolve(tmpdir())&&/^PocketOwnerLab-[0-9a-zA-Z]+$/.test(basename(root)))try{rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:400})}catch{log('Temporary test directory still in use')}
}
export {toolNext,env,base,opts,cwd,home,server,sleep,log,events,calls,delta,finish,input,waitFor,cleanup};
