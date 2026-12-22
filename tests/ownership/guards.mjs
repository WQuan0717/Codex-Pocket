import {handovers} from '../../windows/handover.mjs';
import {toNamespacedPath,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const id=randomUUID(),t={id,sessionId:id,cwd:process.cwd(),model:'test',status:{type:'idle'}};
const ready={t,visible:true,account:'A',tail:'0',s:{state:'completed',turn:'0'}};
let roots=[toNamespacedPath(t.cwd)],probe=ready,account='A',type='readOnly',shut=0,launch=0,exit,unexpected,canClose=true;
const inspect=async()=>probe,reader={ops:{inspect,restrict(){}},close(){}};
const state={ids:[id],managed:[]};
const make=()=>{
 let owned=false;
 return {ops:{inspect,identity:async()=>account,owns:()=>owned,restrict(){owned=false},take:async()=>{
   owned=true;return {runtimeWorkspaceRoots:roots,thread:t,cwd:t.cwd,model:t.model,sandbox:{type},approvalPolicy:'on-request',approvalsReviewer:'user'};
 }},close(){},onExit(fn){exit=fn},onLost(fn){unexpected=fn},shutdown:async()=>{shut++;if(canClose)exit?.();return canClose}};
};
const seats=handovers({reader,make,state,persist(){},open:async()=>{launch++;return false}});
const action=(action='check',ticket={},admin=false)=>seats.exclusive(id,null,()=>seats.transfer(id,{action,token:ticket.token,sandbox:'read-only',open:true},()=>{},admin));
for(const [reason,update] of [['queue',{queued:1}],['approval',{s:{state:'question'}}],['terminal',{terminal:true}],['goal',{goal:true}],['running',{s:{state:'thinking'}}],['uncertain',{s:{state:'desktop'}}],['notVisible',{visible:false}],['environment',{t:{...t,parentThreadId:'other'}}]]){
 probe={...ready,...update};assert.equal((await action()).reason,reason);
}
probe={...ready,s:{state:'desktop'}};assert.equal((await action()).detail,'unfinished');
probe={...ready,s:{state:'question'}};assert.equal((await action()).detail,'question');
probe=ready;
const ticket=await action();assert.equal(ticket.action,'take');
account='B';assert.equal((await action('take',ticket)).reason,'account');
account='A';type='workspaceWrite';const mismatch=await action('take',ticket);assert.equal(mismatch.reason,'profile');assert.equal(mismatch.detail,'sandbox');
assert.equal(seats.mode(id),'desktop');assert.equal(shut,1);
type='readOnly';roots=[t.cwd,dirname(t.cwd)];assert.equal((await action('take',ticket)).detail,'roots');
roots=[toNamespacedPath(t.cwd)];probe={...ready,tail:'1'};const changed=await action('take',ticket);assert.equal(changed.reason,'changed');assert.equal(changed.detail,'snapshot');
probe=ready;const fresh=await action();assert.equal((await action('take',fresh)).status,'acquired');
assert.equal(state.managed.length,0);
const back=await action();assert.equal((await action('release',back,true)).reason,'changed');
probe={...ready,terminal:true};assert.equal((await action('release',back)).reason,'terminal');
assert.equal(launch,0);assert.equal(shut,2);
probe=ready;canClose=false;
assert.equal((await action('release',back)).reason,'releasing');assert.equal(launch,0);assert.equal(seats.mode(id),'releasing');
exit();assert.equal(seats.mode(id),'desktop');
canClose=true;await action('take',await action());unexpected(id);await new Promise(ok=>setImmediate(ok));assert.equal(seats.mode(id),'desktop');
await seats.exclusive(id,null,async()=>await assert.rejects(action(),e=>e.code===409));
state.managed.push(id);assert.equal(seats.mode(id),'restore');seats.restrict([]);assert.equal(seats.mode(id),'desktop');
seats.close();console.log('PASS queue, pending approvals, active goal, background terminal, ownership, profile, recheck, stale admin ticket, late exit, revoke');
