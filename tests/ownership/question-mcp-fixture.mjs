// Synthetic test tool only. Receives no live Pocket configuration or credentials.
import {createInterface} from 'node:readline';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
const root=process.argv[2];
const post=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n');
const definition={name:'ask_phone',description:'Ask a mock user to choose one option in a test.',inputSchema:{type:'object',properties:{question:{type:'string'}},required:['question'],additionalProperties:false}};
for await(const line of createInterface({input:process.stdin})){
 const {id,method,params}=JSON.parse(line);
 if(id==null)continue;
 if(method==='initialize')post(id,{protocolVersion:params.protocolVersion,serverInfo:{name:'pocket_local_mock',version:'1'},capabilities:{tools:{}}});
 else if(method==='tools/list')post(id,{tools:[definition]});
 else if(method==='tools/call'&&params.name==='ask_phone'&&/^POCKET_TEST_ONLY_[AB]$/.test(params.arguments?.question)){
   const meta=params._meta||{};
   const allowed=JSON.parse(readFileSync(join(root,'allowed-tests'),'utf8'));
   const index=allowed.indexOf(meta.threadId);
   if(index<0||!meta.callId){post(id,{isError:true,content:[{type:'text',text:'Not an authorized test thread'}]});continue;}
   const key=String(index);
   writeFileSync(join(root,'test-question-'+key),JSON.stringify({threadId:meta.threadId,callId:meta.callId,question:params.arguments.question}),{flag:'wx'});
   const response=join(root,'test-answer-'+key);
   for(let i=0;i<500&&!existsSync(response);i++)await sleep(40);
   const reply=existsSync(response)?JSON.parse(readFileSync(response,'utf8')):null;
   const valid=reply&&reply.threadId===meta.threadId&&reply.callId===meta.callId;
   post(id,{isError:!valid,content:[{type:'text',text:valid?reply.text:'No matching answer'}]});
 }else post(id,{});
}
