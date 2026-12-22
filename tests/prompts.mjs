import assert from 'node:assert/strict';
import {operations} from '../windows/operations.mjs';
const id='A',turn='T',received=[];
const ops=operations(async(method,params)=>method==='thread/read'?{thread:{id,status:{type:'active'}}}:method==='thread/turns/list'?{data:[{id:turn,status:'inProgress'}]}:{thread:{id}});
await ops.ensure(id);
let next=0;
async function fire(kind,extra){
 ops.event({method:'item/'+kind,id:++next,params:{threadId:id,turnId:turn,...extra}},r=>received.push(r));
 return (await ops.status(id)).prompt;
}
const answer=(p,args={},target=id)=>ops.control(target,{action:'answer',choice:'accept',key:p.key,turn,...args});
const a=await fire('commandExecution/requestApproval',{command:'echo hello',availableDecisions:['accept','decline']});
assert(a.canAccept&&a.details.includes('echo hello'));
await assert.rejects(answer(a,{},'B'));await assert.rejects(answer(a,{turn:'stale'}));assert.equal(received.length,0);
await answer(a);assert.deepEqual(received.pop().result,{decision:'accept'});await assert.rejects(answer(a));
const q=await fire('tool/requestUserInput',{questions:[{id:'which',header:'test',question:'which?',options:[{label:'yes'}]}]});
await assert.rejects(answer(q));await answer(q,{answers:{which:'yes'}});assert.deepEqual(received.pop().result.answers.which.answers,['yes']);
const f=await fire('fileChange/requestApproval',{itemId:'F'});
assert(!f.canAccept);await assert.rejects(answer(f));await answer(f,{choice:'decline'});assert.equal(received.pop().result.decision,'decline');
ops.event({method:'item/started',params:{threadId:id,item:{id:'F',type:'fileChange',changes:[{path:'x.md',diff:'new'}]}}});
const g=await fire('fileChange/requestApproval',{itemId:'F'});assert(g.canAccept&&g.details.includes('x.md'));await answer(g);
const p=await fire('permissions/requestApproval',{permissions:{network:{enabled:true}}});await answer(p);assert.equal(received.pop().result.scope,'turn');
const stale=await fire('commandExecution/requestApproval',{command:'echo revoked'});ops.restrict([]);await assert.rejects(answer(stale));assert.equal(received.pop().result.decision,'decline');
console.log('PASS simulated app-server approval, scope, questions, no incomplete approvals, replay, stale, revoked and wrong thread');
