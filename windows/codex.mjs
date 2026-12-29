import {operations} from './operations.mjs';
import {readable} from './questions.mjs';
import {createHash} from 'node:crypto';
import {validImage} from './attachments.mjs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

export const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const limit=(value,n)=>String(value||'').trim().slice(0,n);

const project=t=>limit(t.cwd?.split(/[\\/]/).filter(Boolean).pop(),56)||'未分组';
function summary(t,metadataOnly=false){
  const name=limit(t.name,110);
  // The phone catalog includes unshared threads. Never use a message as a title.
  if(metadataOnly)return {id:t.id,title:name||'未命名会话',project:project(t),updated:t.updatedAt};
  return {id:t.id,title:name||limit(t.preview,70).split('\n')[0]||'未命名会话',project:project(t),model:t.model||'',effort:t.reasoningEffort||'',updated:t.updatedAt};
}

export async function listThreads(req,{metadataOnly=false}={}){
  // A thread can appear at several update times, even across pages. Authorization
  // uses the ID, so both editors must use that same identity, never a title.
  const latest=new Map(),seen=new Set();
  const time=value=>Number.isFinite(value)?value:-Infinity;
  let cursor;
  for(let i=0;i<5;i++){
    const result=await req('thread/list',{limit:60,cursor,archived:false,currentAccountOnly:true});
    for(const t of result.data){
      if(!uuid.test(t.id)||t.parentThreadId||t.attachedToThreadId||typeof t.source!=='string')continue;
      const prior=latest.get(t.id);
      if(!prior||time(t.updatedAt)>time(prior.updated))latest.set(t.id,summary(t,metadataOnly));
    }
    cursor=result.nextCursor;
    if(!cursor||seen.has(cursor))break;
    seen.add(cursor);
  }
  return [...latest.values()].sort((a,b)=>time(b.updated)-time(a.updated));
}

export function client(){
  let processRef, serial=0, ready, closing=false;
  const onExit=new Set(),onLost=new Set();
  const waiting=new Map(),ops=operations(req);
  function connect(){
    const env={...process.env,POCKET_OWN_WORKER:"1"};
    for(const k of Object.keys(env))if(k.startsWith('CODEX_')&&k!=='CODEX_HOME')delete env[k];
    const cp=processRef=spawn('codex.exe',['app-server','--stdio'],{env,windowsHide:true,stdio:'pipe'});
    cp.stderr.resume();cp.stdin.on('error',()=>{});
    const send=data=>cp.stdin.write(JSON.stringify(data)+'\n');
    const end=()=>{
      if(processRef!==cp)return;
      processRef=null;ready=null;ops.reset();
      for(const fn of onExit)fn();
      for(const finish of waiting.values())finish({});
      waiting.clear();
    };
    cp.once('error',end);cp.once('exit',end);
    createInterface({input:cp.stdout}).on('line',line=>{
      let m;try{m=JSON.parse(line)}catch{return}
      if(processRef!==cp)return;
      if(m.method){
        const id=m.params?.threadId,wasOwned=id&&ops.owns(id);
        ops.event(m,send);
        if(wasOwned&&!ops.owns(id))for(const notify of onLost)notify(id);
        return;
      }
      if(m.id!=null&&waiting.has(m.id))waiting.get(m.id)(m);
    });
    function call(method,params){
      return new Promise((ok,fail)=>{
        const id=++serial;
        const finish=m=>{
          clearTimeout(timer);waiting.delete(id);
          if(!m.result){
            const held=method==='thread/resume'&&/already has an active writer|another (?:active )?writer/i.test(m.error?.message||'');
            return fail(Object.assign(new Error('Codex request failed: '+method),{held,timeout:!!m.timeout}));
          }
          ok(m.result);
        };
        const timer=setTimeout(()=>{finish({timeout:true})},18000);
        waiting.set(id,finish);send({id,method,params});
      });
    }
    return call('initialize',{clientInfo:{name:'codex_pocket',title:'Codex Pocket',version:'1.3.1'},capabilities:{experimentalApi:true}}).then(()=>{
      send({method:'initialized'});return call;
    },e=>{cp.kill();throw e});
  }
  async function req(method,params={}){
    if(closing)throw Error('Worker closing');
    if(!ready)ready=connect();
    const call=await ready;
    return call(method,params);
  }
  async function read(id){
    const {thread:t}=await req('thread/read',{threadId:id,includeTurns:false});
    if(t.id!==id||t.parentThreadId||t.attachedToThreadId)throw Error('Not a main thread');
    return summary(t);
  }
  const list=options=>listThreads(req,options);
  const refs=new Map();
  const register=(threadId,entry,c,index)=>{
    if(c.type!=='image'&&c.type!=='imageGeneration')return null;
    const image=c.imageRef;
    if(!image&&!(c.url||'').startsWith('data:image/'))return null;
    const args={threadId,itemId:entry.item.id,turnId:entry.turnId,index:image?.index??index,sourceKey:image?.sourceKey||undefined};
    if(!args.itemId||!args.turnId||!Number.isInteger(args.index))return null;
    const ref=createHash('sha256').update(JSON.stringify(args)).digest('hex');
    refs.delete(ref);refs.set(ref,args);
    if(refs.size>1024)refs.delete(refs.keys().next().value);
    return ref;
  };
  async function image(threadId,ref){
    const args=refs.get(ref);
    if(!args||args.threadId!==threadId)return null;
    const result=await req('thread/images/read',args);
    return validImage(result.url,false)?result.url:null;
  }
  async function history(threadId,cursor,window=false){
    const pages=new Map(),readPage=ops.pageFor(threadId);
    const pageAt=key=>{
      if(!pages.has(key))pages.set(key,readPage(key));
      return pages.get(key);
    };
    const pending=cursor||window?null:ops.queue(threadId);
    const [queue,state]=!pending?[[],null]:await Promise.all([pending,ops.status(threadId,false,pending,pageAt).catch(()=>null)]);
    const messages=[];let bytes=0,at=cursor||undefined,activity=0;
    const latest=!cursor&&!window;
    for(let page=0;page<8;page++){
      const r=await pageAt(at);
      for(const v of r.data){
        const item=v.item;
        // Forward only the messages intended for a human reader.
        const user=item.type==='userMessage';
        if(!user&&item.type!=='agentMessage'&&item.type!=='imageGeneration')continue;
        if(!user&&item.phase&&!['commentary','final_answer'].includes(item.phase))continue;
        const images=[];
        if(item.type==='imageGeneration'){
          const ref=register(threadId,v,item,0);if(ref)images.push(ref)
        }
        const raw=user?readable((item.content||[]).map((c,index)=>{
          if(c.type==='text')return c.text;
          const ref=register(threadId,v,c,index);
          if(ref){images.push(ref);return '';}
          return c.type==='localImage'?'[电脑本地图片]':'[附件]';
        }).filter(Boolean).join('\n')):(item.text||'');
        let text=limit(raw,18000);
        if(!text&&!images.length)continue;
        if(raw.length>18000)text+='\n\n［长消息已节选，请在电脑查看全文］';
        const role=user?'user':item.phase==='commentary'?'progress':'assistant';
        const t=v.completedAtMs||v.startedAtMs||0;
        messages.push({id:item.id,role,text,images,time:t,turn:v.turnId,page:at||''});bytes+=text.length;
        if(!activity)activity=t;
      }
      at=r.nextCursor;
      if(!at||messages.length>=12||bytes>48000)break;
    }
    return {messages:messages.reverse(),cursor:at||'',activity,latest,
      state,pending:ops.pending(queue)};
  }
  function shutdown(){
    closing=true;
    const cp=processRef;
    if(!cp||cp.exitCode!==null)return Promise.resolve(true);
    return new Promise(resolve=>{
      const fired=()=>{clearTimeout(timeout);resolve(true)};
      const timeout=setTimeout(()=>{cp.removeListener('exit',fired);resolve(false)},6500);
      cp.once('exit',fired);
      cp.stdin.end();
    });
  }
  return {read,list,history,image,ops,summary,shutdown,onLost(fn){onLost.add(fn)},onExit(fn){onExit.add(fn)},async enqueue(threadId,id,text,images=[]){
    const input=images.map(url=>({type:'image',url}));
    if(text)input.push({type:'text',text,text_elements:[]});
    if(ops.owns(threadId)){
      const t=await ops.thread(threadId);
      if(t.status.type==='idle'&&!(await ops.queue(threadId)).length){
        const {turn}=await req('turn/start',{threadId,clientUserMessageId:id,input});
        if(!turn?.id)throw Error('Missing turn receipt');
        return turn.id;
      }
    }
    const {queuedSubmission:q}=await req('thread/queue/add',{threadId,clientUserMessageId:id,input});
    if(q?.clientUserMessageId!==id)throw Error('Missing receipt');
    return q.id;
  },close(){ops.reset();if(processRef){const p=processRef;p.stdin.end();setTimeout(()=>{if(p.exitCode===null)p.kill()},1000).unref()}}};
}
