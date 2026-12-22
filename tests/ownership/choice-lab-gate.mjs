// Test-only adapter. The real phone HTTP handler still verifies pairing, scope
// and seat generation. Never enqueue an expired answer as a regular message.
import {createServer} from 'node:net';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {hash,reject} from '../../windows/operations.mjs';
import {questionCard} from '../../windows/questions.mjs';

export async function experiment(reader,lab,allowed){
  const pending=new Map(),sockets=new Set();
  const options={event:'PreToolUse',until:0,wait:3600};
  const enabled=id=>allowed.has(id)&&options.until>Date.now();
  function release(row,index){
    if(!row||pending.get(row.id)!==row)return;
    clearTimeout(row.timer);
    pending.delete(row.id);
    if(!row.socket.destroyed){
      const {id,turn,call}=row;
      row.socket.end(JSON.stringify({id,turn,call,index})+'\n');
    }
  }
  const listener=createServer(socket=>{
    sockets.add(socket);
    socket.on('close',()=>sockets.delete(socket));
    socket.on('error',()=>{});
    socket.setTimeout(6000,()=>socket.destroy());
    const lines=createInterface({input:socket});
    lines.once('line',line=>{
      try{
        const {event,id,turn,call,questions}=JSON.parse(line);
        if(event!==options.event||!enabled(id)||pending.has(id))return socket.end('{}\n');
        const item={id:call,type:'agentMessage',delivery:'async',questions};
        const card=questionCard(id,{id:turn,items:[item]});
        if(!card)return socket.end('{}\n');
        // Releasing a question back to the desktop must invalidate the *old*
        // mobile form even though the native card can have exactly the same text.
        card.key=hash([card.key,randomUUID()]);
        const row={id,call,turn,card,socket,until:Date.now()+options.wait};
        pending.set(id,row);
        row.timer=setTimeout(()=>release(row),options.wait);
        socket.once('close',()=>release(row));
      }catch{socket.destroy()}
    });
  });
  await new Promise((ok,fail)=>listener.once('error',fail).listen('\\\\.\\pipe\\pocket-choice-'+lab,ok));
  function current(id,s){
    const row=pending.get(id);
    if(!row||!s||row.turn!==s.turn||s.owner||s.request||s.ended||!enabled(id)||
       row.until<=Date.now()||row.socket.destroyed||['completed','failed','interrupted','approval','question'].includes(s.state))return;
    return row;
  }
  function decorate(id,s,compact){
    const row=current(id,s);
    if(row){
      s.asyncKey=row.card.key;
      if(!compact)s.asyncQuestion={...row.card,lab:true};
    }
    return s;
  }
  const status=reader.ops.status,history=reader.history;
  reader.ops.status=async(id,...args)=>decorate(id,await status(id,...args),args[0]);
  reader.history=async(id,...args)=>{
    const data=await history(id,...args);
    decorate(id,data.state,false);
    return data;
  };
  reader.ops.replyAsync=async(id,b,guard,managed)=>{
    const row=current(id,await status(id,true));
    guard();
    if(!row||managed||b.turn!==row.turn||b.key!==row.card.key||b.choice!=='accept')reject(409);
    const [question]=row.card.questions;
    if(!b.answers||Object.keys(b.answers).length!==1||!Object.hasOwn(b.answers,question.id))reject();
    const index=question.options.findIndex(o=>o.label===b.answers[question.id]);
    if(index<0)reject();
    release(row,index+1);
    // Receipt from the lab adapter only, never claim an official reply or queue entry.
    return {delivery:'labSubmitted'};
  };
  return {options,pending,drop(id){release(pending.get(id))},close(){
    for(const row of pending.values())release(row);
    listener.close();
    for(const s of sockets)s.destroy();
  }};
}
