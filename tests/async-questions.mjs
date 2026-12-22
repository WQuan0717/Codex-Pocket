import assert from 'node:assert/strict';
import {answersIn,encodeReply,questionCard,readable} from '../windows/questions.mjs';
import {operations,hash} from '../windows/operations.mjs';
const id='abc',tid='t1',ask={type:'agentMessage',id:'call1',delivery:'async',phase:'final_answer',
 questions:[{title:'Choose?',options:['A','B']},{title:'Reason?',options:null}]};
const agent={type:'agentMessage',phase:'final_answer',text:'Some unrelated followup'};
const user=text=>({type:'userMessage',content:[{type:'text',text}]});
const ordinary=user('hi');
const turn={id:tid,status:'completed',items:[ordinary,ask,agent]};
const card=questionCard(id,turn);
const answers=Object.fromEntries(card.questions.map((q,i)=>[q.id,i?'中文\n"word" </send_user_message_question_reply>':'B']));
const text=encodeReply(card,answers),a=answersIn(text);
assert.equal(a.length,2);assert.equal(a[1].answer,answers[card.questions[1].id]);
assert.equal(a[0].questionItemId,'["request_user_input_async","call1",0]');
assert.equal(readable('Prose '+text),'Prose '+text);
assert(!encodeReply(card,{...answers,extra:'yes'}));assert(!encodeReply(card,{}));
assert(!encodeReply(card,{...answers,[card.questions[0].id]:'  '}));
assert(!questionCard(id,{...turn,items:[ask,ordinary]}));
assert(!questionCard(id,{...turn,items:[ask,user(text),agent]}));
assert(!questionCard(id,{...turn,items:[{...ask,delivery:null}]}));
assert(!questionCard(id,{...turn,items:[{...ask,questions:[{title:'private',isSecret:true}]}]}));
assert(!questionCard(id,{...turn,items:[{...ask,questions:[{title:'oops',options:[42]}]}]}));
assert(!questionCard(id,{...turn,items:[{...ask,type:'commandExecution'}]}));
assert.notEqual(questionCard('other',turn).key,card.key);
assert.notEqual(questionCard(id,{...turn,id:'another'}).key,card.key);
assert.notEqual(questionCard(id,{...turn,items:[ask,{...ask,id:'call2'}]}).key,card.key);
let items=turn.items,queue=[],writes=0,updatedAt=20;
const ops=operations(async(method,b)=>{
 if(method==='thread/read')return {thread:{id,updatedAt,status:{type:'notLoaded'}}};
 if(method==='thread/turns/list')return {data:[{...turn,items:[ordinary,agent]}]};
 if(method==='thread/items/list'){
   const rows=items.slice().reverse().map(item=>({item,turnId:tid}));
   return b.cursor?{data:rows.slice(1)}:{data:rows.slice(0,1),nextCursor:'later'};
 }
 if(method==='thread/queue/list')return {data:queue};
 if(method==='thread/queue/add'){
   writes++;const q={id:'Q',input:b.input,clientUserMessageId:b.clientUserMessageId};queue=[q];return {queuedSubmission:q};
 }
 if(method==='thread/queue/delete'){queue=[];return {deleted:true}}
 assert.fail('Unexpected method '+method);
});
const b={choice:'accept',key:card.key,turn:tid,answers};
const control=(guard=()=>{})=>ops.replyAsync(id,b,guard,false);
assert.equal((await ops.status(id,true)).asyncKey,card.key);
items=[ordinary,ask,user(text),agent];
await assert.rejects(control(),e=>e.code===409);
assert(!((await ops.status(id)).asyncQuestion));assert.equal(writes,0);
items=turn.items;updatedAt++;
await assert.rejects(control(()=>{throw Object.assign(Error('revoked'),{code:403})}),e=>e.code===403);
assert.equal(writes,0);assert.equal((await control()).delivery,'queued');assert.equal(writes,1);
const q=queue[0];assert.equal(ops.pending(queue)[0].editable,false);
await assert.rejects(ops.control(id,{action:'edit',entry:q.id,version:hash(q),text:'changed'}));
assert(!(await ops.status(id,true)).asyncKey);
await ops.control(id,{action:'delete',entry:q.id,version:hash(q)});
assert.equal((await ops.status(id,true)).asyncKey,card.key);
console.log('PASS paginated real items over incomplete summaries, late desktop answer, cross-thread, revoke, withdraw, stale and malformed questions');
