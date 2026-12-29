import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {listThreads} from '../windows/codex.mjs';

const a=randomUUID(),b=randomUUID(),c=randomUUID(),d=randomUUID();
const thread=(id,updatedAt,name)=>({id,updatedAt,name,source:'cli',cwd:'D:\\work\\demo',preview:'private message'});
const first=[
  thread(a,30,'同名'),thread(a,12,'旧标题'),thread(b,5,'旧标题'),
  thread(c,20,'先出现'),thread(d,10),
  {...thread(randomUUID(),99),parentThreadId:a},
  {...thread(randomUUID(),99),attachedToThreadId:a},
  {...thread(randomUUID(),99),source:{subAgent:'review'}},
  thread('invalid',99)
];
const second=[thread(b,40,'同名'),thread(c,20,'后出现'),thread(a,9,'更早')];

async function catalog(metadataOnly){
  let calls=0;
  const rows=await listThreads(async(method,params)=>{
    assert.equal(method,'thread/list');
    assert.equal(params.archived,false);
    assert.equal(params.currentAccountOnly,true);
    assert.ok(calls<2,'a repeated cursor must stop pagination');
    assert.equal(params.cursor,calls===0?undefined:'next');
    if(++calls===1)return {data:first,nextCursor:'next'};
    return {data:second,nextCursor:metadataOnly?'next':null};
  },metadataOnly?{metadataOnly:true}:undefined);
  assert.equal(calls,2);
  return rows;
}

const rows=await catalog(false);
assert.deepEqual(rows.map(t=>[t.id,t.title,t.updated]),[
  [b,'同名',40],[a,'同名',30],[c,'先出现',20],[d,'private message',10]
]);
assert.deepEqual(await catalog(true),[
  {id:b,title:'同名',project:'demo',updated:40},
  {id:a,title:'同名',project:'demo',updated:30},
  {id:c,title:'先出现',project:'demo',updated:20},
  {id:d,title:'未命名会话',project:'demo',updated:10}
]);
console.log('PASS thread catalog deduplication, ordering, filtering, metadata privacy and cursor guard');
