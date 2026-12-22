import {createServer} from 'node:tls';
import {createHash,randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {reject} from './operations.mjs';

const nonce=()=>randomBytes(24).toString('hex');
const digest=b=>createHash('sha256').update(b).digest('hex');
const valid=(x,n)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=n&&!x.includes('\0');
const directory=base=>join(base,'pocket-ask-v1');
export function installed(base){
  try{
    const folder=directory(base);
    const script=readFileSync(new URL('./ask-hook.mjs',import.meta.url));
    const entry=JSON.parse(readFileSync(join(folder,'enabled.json'),'utf8'));
    if(entry.active&&entry.sha===digest(script)&&entry.sha===digest(readFileSync(join(folder,'ask-hook.mjs'))))return folder;
  }catch{}
}

function form(data,expires){
  const {call,turn,questions}=data;
  if(!valid(turn,128)||!valid(call,512)||!Array.isArray(questions)||questions.length<1||questions.length>4)return;
  const result=[];
  for(const q of questions){
    if(!valid(q?.title,2000)||!Array.isArray(q.options)||q.options.length<2||q.options.length>8||
       q.options.some(o=>!valid(o?.label,500)||(o.description&&!valid(o.description,1000)))||
       new Set(q.options.map(o=>o.label)).size!==q.options.length)return;
    result.push({id:nonce(),question:q.title,options:q.options});
  }
  return {key:'assist-'+nonce(),kind:'question',turn,questions:result,canAccept:true,async:true,assistant:true,expires};
}

export async function questionAssistant({folder,keys,allowed,status,phoneTurn,wait=120000,lease=65000}){
  const scoped=new Set();
  const pipe=nonce(),token=nonce(),live=new Map(),pending=new Map(),sockets=new Set();
  let closed=false;
  function end(row,accepted=false){
    if(!row||pending.get(row.id)!==row)return;
    pending.delete(row.id);clearTimeout(row.timer);
    row.done?.(accepted);
    if(!row.socket.destroyed)row.socket.end();
  }
  function switchOff(id){
    live.delete(id);scoped.delete(id);
    const row=pending.get(id);
    if(!row?.done)end(row);
  }
  function change(id,value,phoneOnly=false){
    if(value&&allowed(id)){
      if(phoneOnly)scoped.add(id);else scoped.delete(id);
    }
    if(value&&allowed(id))live.set(id,Date.now()+lease);
    else switchOff(id);
  }
  function restrict(){
    for(const id of live.keys())if(!allowed(id))switchOff(id);
  }
  function attach(socket){
    let row,started=false,size=0;
    sockets.add(socket);
    socket.setTimeout(2500,()=>socket.destroy());
    socket.on('error',()=>socket.destroy());
    socket.on('close',()=>{sockets.delete(socket);end(row)});
    socket.on('data',chunk=>{if((size+=chunk.length)>33000)socket.destroy()});
    const lines=createInterface({input:socket});
    lines.on('error',()=>socket.destroy());
    lines.on('line',async line=>{
      if(started){
        if(row?.done&&line==='received')end(row,true);
        else socket.destroy();
        return;
      }
      started=true;
      try{
        const o=JSON.parse(line),data=o.card,id=data?.id;
        if(closed||o.token!==token||!id||!(live.get(id)>Date.now())||pending.has(id)||!allowed(id))return socket.end();
        const expires=Date.now()+wait,card=form(data,expires);
        if(!card)return socket.end();
        if(scoped.has(id)){
          // The hook already bounds the handshake. No match, no delay for a desktop question.
          if(!phoneTurn||!await phoneTurn(id,card.turn)||closed||socket.destroyed||pending.has(id)||
            !scoped.has(id)||!(live.get(id)>Date.now())||!allowed(id)||Date.now()>=expires)return socket.end();
        }
        row={id,card,call:data.call,socket};
        pending.set(id,row);
        row.timer=setTimeout(()=>end(row),wait);
        socket.setTimeout(0);
        socket.write('{"ready":true}\n');
      }catch{socket.destroy()}
    });
  }
  const server=createServer({pfx:Buffer.from(keys.pfx,'base64'),passphrase:keys.passphrase,
    minVersion:'TLSv1.2',handshakeTimeout:2000},attach);
  server.maxConnections=32;
  await new Promise((ok,fail)=>server.once('error',fail).listen('\\\\.\\pipe\\PocketAsk-'+pipe,ok));
  const file=join(folder,'live.json');
  try{
    const temp=file+'.'+pipe;
    writeFileSync(temp,JSON.stringify({pipe,token,pin:keys.pin}),{flag:'wx',mode:0o600});
    renameSync(temp,file);
  }catch(e){server.close();throw e}
  function matches(id,s){
    const r=pending.get(id);
    if(!s||!r||r.done||!allowed(id)||r.card.turn!==s.turn||s.owner||s.request||s.ended||
       ['interrupted','failed','completed','approval','question'].includes(s.state)||
       Date.now()>=r.card.expires||r.socket.destroyed)return;
    return r;
  }
  function decorate(id,s,compact,capable){
    if(!s||!capable||!allowed(id))return;
    s.assistAvailable=true;s.phoneQuestions=!!phoneTurn;
    s.assistOn=live.get(id)>Date.now();
    const r=matches(id,s);
    if(!r)return;
    s.asyncKey=r.card.key;
    s.assistPending=true;
    if(!compact)s.asyncQuestion={...r.card,remaining:Math.ceil((r.card.expires-Date.now())/1000)};
  }
  async function answer(id,b,guard){
    const r=matches(id,await status(id));
    guard();
    if(!r||b.turn!==r.card.turn||b.key!==r.card.key)reject(409);
    if(b.choice==='desktop'){end(r);return {delivery:'desktop'}}
    if(b.choice!=='accept'||!b.answers||typeof b.answers!=='object'||Array.isArray(b.answers)||
       Object.keys(b.answers).length!==r.card.questions.length)reject();
    const choices=r.card.questions.map(q=>{
      const n=q.options.findIndex(o=>o.label===b.answers[q.id]);
      if(n<0)reject();
      return n+1;
    });
    if(r.card.expires-Date.now()<400)reject(409);
    const ack=await new Promise(resolve=>{
      r.done=resolve;
      clearTimeout(r.timer);
      r.timer=setTimeout(()=>end(r),2500);
      r.socket.write(JSON.stringify({call:r.call,choices})+'\n');
    });
    if(!ack)reject(503);
    return {delivery:'assistant'};
  }
  function close(){
    closed=true;
    for(const row of pending.values())end(row);
    for(const socket of sockets)socket.destroy();
    server.close();
    live.clear();
  }
  return {change,restrict,decorate,answer,close,busy:id=>pending.has(id)};
}
