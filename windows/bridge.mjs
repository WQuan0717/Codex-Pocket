import {desktopWake} from './wake.mjs';
import {syncSelection} from './sync.mjs';
import {uplink} from './uplink.mjs';
import {addresses,endpoint,legacyRelay,perServer,directListener} from './connections.mjs';
import {handovers} from './handover.mjs';
import {saveFile,shelf} from './files.mjs';
import {validBatch} from './attachments.mjs';
import {installTunnel,checkTicket} from './tunnel.mjs';
import {createServer as tls} from 'node:https';
import {createServer as http} from 'node:http';
import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {client,uuid} from './codex.mjs';
import {questionAssistant} from './ask.mjs';

const here=dirname(fileURLToPath(import.meta.url)), require=createRequire(import.meta.url);
const QR=require('qrcode');
const rand=()=>randomBytes(32).toString('base64url');
const digest=x=>createHash('sha256').update(x).digest('hex');
const good=(a,b)=>!!a&&!!b&&timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)));
const listen=(s,port,host)=>new Promise((ok,no)=>{s.once('error',no);s.listen(port,host,()=>ok(s.address().port))});
const fail=(code=400)=>{throw Object.assign(Error('Denied'),{code})};
const today=()=>Date.now();
export function identity(folder){
 return JSON.parse(execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',join(here,'identity.ps1'),...(folder?['-Folder',folder]:[])],{encoding:'utf8',windowsHide:true}));
}
export async function start({host='127.0.0.1',port=0,store,initial=[],peer='',codex=client(),keys=identity(),makeWorker=client,openDesktop,cloud=false,assistant,configurable=false}={}){
 if(configurable&&cloud!==true)throw Error('Configurable connections require a loopback manager');
 if(cloud&&(host!=='127.0.0.1'||port!==0))throw Error('Cloud requires a private Pocket listener');
 let link,ask,direct,networkTimer,configuring=false,closing=false;
 let state=store&&existsSync(store)?JSON.parse(readFileSync(store,'utf8')):{ids:initial,client:'',receipts:[]};
 const root=store&&dirname(store);
 state.managed??=[];
 if(configurable&&state.registered&&!state.connection){
   state.connection={kind:'relay',address:legacyRelay,legacy:true};
 }

 let savedIds=JSON.stringify(state.ids);
 const persist=()=>{
   if(store){
     writeFileSync(store+'.new',JSON.stringify(state),{mode:0o600});
     renameSync(store+'.new',store);
   }
   // Also covers newly created and forked threads added by handover.mjs.
   const snapshot=JSON.stringify(state.ids);
   if(snapshot!==savedIds){savedIds=snapshot;sync.changed()}
 };
 const seats=handovers({reader:codex,make:makeWorker,state,persist,open:openDesktop});
 const wake=desktopWake({reader:codex,seats,state,open:openDesktop});
 const sync=syncSelection({state,codex,seats,persist,select});
 function select(ids){
   const before=state.ids,managed=state.managed;
   state.ids=[...new Set(ids)];
   state.managed=managed.filter(id=>state.ids.includes(id));
   try{persist()}catch(e){state.ids=before;state.managed=managed;throw e}
   if(before.some(id=>!state.ids.includes(id))){
     for(const id of before)if(!state.ids.includes(id))wake.clear(id);
     seats.restrict(state.ids);ask?.restrict();
   }
 }
 const canAsk=id=>!!state.client&&state.ids.includes(id)&&seats.mode(id)==='desktop';
 const adminKey=rand(),shell=readFileSync(join(here,'index.html'));
 let challenge,expires=0,apiPort,localPort,apiCalls=0,cycle=0;
 let known=new Set(),pending=new Map(),lastSend=0;
 const credentials=req=>(req.headers.authorization||'').replace(/^Bearer /,'');
 const checkPhone=req=>{if(!state.client||!good(digest(credentials(req)),state.client))fail(401)};
 function phase(){
   return link?.status().phase??(!configurable?'online':!state.connection?'new':direct?.available()?'online':'unavailable');
 }
 function disconnect(){
   challenge=null;expires=0;
   link?.close();link=null;direct?.close();direct=null;
 }
 function clearPhone(){
   state.client='';sync.paired();challenge=null;expires=0;wake.reset();seats.restrict([]);ask?.restrict();
   if(link||configurable){state.ids=[];state.receipts=[]}
   persist();stopLinks();direct?.drop();link?.drop();link?.refresh();
 }
 function attachRelay(target,registered){
   const ep=endpoint(target.address);
   if(!ep||ep.address!==target.address)throw Error('Invalid relay');
   return uplink({keys:perServer(keys,ep.address,target.legacy,target.registration),localPort:apiPort,check,
     endpoint:{hostname:ep.hostname,port:ep.port},registered,paired:()=>!!state.client,
     remember(){
       state.connection=target;state.registered=true;
       state.lastRelay=target;
       persist();
     }});
 }
 async function configure(b){
   if(configuring||closing||state.client||pending.size)fail(409);
   configuring=true;
   try{
     if(b.kind==='reset'){
       if(state.registered&&state.connection?.kind==='relay')state.lastRelay=state.connection;
       disconnect();state.connection=null;state.registered=false;persist();return {result:'reset'};
     }
     if(state.connection&&phase()!=='revoked')fail(409);
     if(b.kind==='relay'){
       const ep=endpoint(b.address);
       if(!ep)return {result:'address'};
       const previous=state.lastRelay?.address===ep.address?state.lastRelay:null;
       const resume=!!previous&&b.resume===true;
       if(!resume&&!/^PK1-[A-Za-z0-9_-]{43}$/.test(b.invite||''))return {result:'invalid'};
       // A new invite gives this installation a fresh registration. A retry of
       // the same invitation is idempotent even after a lost HTTP response.
       const target=resume?previous:{kind:'relay',address:ep.address,registration:digest(b.invite)};
       const next=attachRelay(target,resume);
       try{
         if(!resume){
           const answer=await next.enroll(b.invite);
           if(answer.result!=='registered'||closing){next.close();return answer}
         }
         if(closing){next.close();fail(409)}
         disconnect();link=next;state.connection=target;state.registered=true;persist();
         return {result:'registered'};
       }catch(e){next.close();throw e}
     }
     const row=addresses().find(a=>a.kind===b.kind&&a.ip===b.ip);
     if(!row)return {result:'missing'};
     const target={kind:row.kind,ip:row.ip,name:row.name};
     let next;
     try{next=await directListener(target,apiPort)}catch{return {result:'listen'}}
     if(closing||state.client){next.close();fail(409)}
     disconnect();direct=next;state.connection=target;state.registered=false;persist();
     return {result:'registered'};
   }finally{configuring=false}
 }
 async function restoreDirect(){
   const target=state.connection;
   if(!target||target.kind==='relay'||closing||configuring||direct?.available())return;
   direct?.close();direct=null;
   try{
     const next=await directListener(target,apiPort);
     if(closing||configuring||state.connection!==target){next.close();return}
     direct=next;
   }catch{} // A sleeping computer may get the selected interface back later.
 }
 async function handle(req,res,admin){
  const syncEpoch=sync.generation();
  const reply=(code,object)=>{
   if(res.writableEnded)return;
   const packet=Buffer.from(JSON.stringify(object));
   res.writeHead(code,{'Content-Length':packet.length,'Content-Type':'application/json;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   res.end(packet);
  };
  try{
   if(admin){
    if(req.headers.host!=='127.0.0.1:'+localPort)fail(403);
    if(req.method==='GET'&&req.url==='/'){
     res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'Referrer-Policy':'no-referrer','Cache-Control':'no-store'});
     res.end(shell);return;
    }
    if(!good(credentials(req),adminKey))fail(401);
    if(req.headers.origin&&req.headers.origin!=='http://127.0.0.1:'+localPort)fail(403);
   }else{
    if(req.headers.origin)fail(403);
    if(req.url!=='/pair')checkPhone(req);
    const now=today();
    if(now-cycle>60000){cycle=now;apiCalls=0}
    if(++apiCalls>180)fail(429);
   }
   if(req.method!=='POST'||!/^application\/json\b/i.test(req.headers['content-type']||''))fail(400);
   // Re-check authorization after slow uploads. Android JSONObject can escape
   // every slash, so cap wire bytes separately from the decoded image batch.
   const buffers=[];let n=0;
   for await(const chunk of req){n+=chunk.length;if(n>((req.url==='/document'&&!admin||req.url==='/share'&&admin)?23000000:req.url==='/send-images'&&!admin?13000000:50000))fail(413);buffers.push(chunk)}
   if(!admin&&req.url!=='/pair')checkPhone(req);
   let b;try{b=JSON.parse(Buffer.concat(buffers).toString())}catch{fail()}
   if(!b||typeof b!=='object'||Array.isArray(b))fail();
   const ok=o=>reply(200,o);
   if(admin){
    if(req.url==='/status')return ok({paired:!!state.client,...sync.status(),count:state.ids.length,host,port:apiPort,expires:challenge?expires:0,relay:link?.status(),assistant:!!ask,
      network:configurable?{phase:phase(),selected:state.connection?{kind:state.connection.kind,address:state.connection.address,ip:state.connection.ip}:null,last:state.lastRelay?.address,interfaces:addresses()}:undefined});
    if(req.url==='/phone-sync')return ok(sync.grant(b));
    if(req.url==='/configure'&&configurable)return ok(await configure(b));
    if(req.url==='/enroll'&&link&&!configurable)return ok(await link.enroll(b.invite));
    if(req.url==='/catalog'){
     const rows=await codex.list();known=new Set(rows.map(x=>x.id));
     return ok({rows:rows.map(t=>({...t,...seats.describe(t.id)})),ids:state.ids,revision:sync.status().revision});
    }
    if(req.url==='/handover'){
     const guard=()=>{if(!uuid.test(b.thread)||!state.ids.includes(b.thread)||!good(credentials(req),adminKey))fail(403)};
     guard();return ok(await seats.exclusive(b.thread,null,()=>seats.transfer(b.thread,b,guard,true)));
    }
    if(req.url==='/share'){
     if(!state.ids.includes(b.thread))fail(403);saveFile(root,b.thread,b.file,true);return ok({done:true});
    }
    if(req.url==='/allow'){
     if(b.revision!==undefined&&b.revision!==sync.status().revision)fail(409);
     if(!Array.isArray(b.ids)||b.ids.length>24||b.ids.some(x=>!known.has(x)&&!state.ids.includes(x)))fail();
     select(b.ids);return ok({count:state.ids.length,revision:sync.status().revision});
    }
    if(req.url==='/invite'){
     if(state.client||configuring||phase()!=='online')fail(409);
     // Reopening the manager should not invalidate another tab's visible QR.
     if(b.reuse!==true||!challenge||today()>=expires){challenge=rand();expires=today()+120000;}
     const cfg=state.connection;
     const data=configurable?(link?{v:3,mode:'relay',server:cfg.address,route:link.route}:{v:3,mode:cfg.kind,ip:cfg.ip,port:47861}):
       link?{v:2,route:link.route}:{v:1,ip:host,port:apiPort};
     const raw=JSON.stringify({...data,pin:keys.pin,code:challenge});
     return ok({qr:await QR.toDataURL(raw,{width:410,margin:3,errorCorrectionLevel:'M'}),expires});
    }
    if(req.url==='/revoke'){clearPhone();return ok({done:true})}
    fail(404);
   }
   if(req.url==='/pair'){
    if(state.client||!challenge||today()>expires||typeof b.code!=='string'||!good(b.code,challenge)||typeof b.secret!=='string'||!/^[\w-]{43}$/.test(b.secret))fail(401);
    challenge=null;state.client=digest(b.secret);sync.paired();persist();link?.refresh();return ok({paired:true});
   }
   checkPhone(req);
   if(['/sync-catalog','/sync-save','/sync-status'].includes(req.url)){
     return ok(await sync.phone(req.url,b,()=>checkPhone(req),syncEpoch));
   }
   const guard=()=>{checkPhone(req);if(!state.ids.includes(b.thread))fail(403)};
   const scoped=data=>{guard();return ok(data)};
   if(req.url==='/quota'){const result=await codex.ops.quota();checkPhone(req);return ok(result)}
   if(req.url==='/watch'){
    if(!Array.isArray(b.ids)||b.ids.length>24||b.ids.some(v=>typeof v!=='string'||!uuid.test(v)))fail(403);
    const scopedIds=new Set(Array.isArray(b.phoneQuestions)?b.phoneQuestions:[]);
    const request=Array.isArray(b.assistIds)?new Set(b.assistIds):null;
    const rows=await Promise.all([...new Set(b.ids)].filter(id=>state.ids.includes(id)).map(async id=>{
      if(scopedIds.has(id))ask?.change(id,true,true);
      else if(request?.has(id))ask?.change(id,true);
      const owner=seats.clientFor(id),s=await owner.ops.status(id,true).catch(()=>({state:'unknown'}));
      ask?.decorate(id,s,true,scopedIds.has(id)||request?.has(id));
      if(owner===codex&&seats.mode(id)==='desktop'&&['completed','idle'].includes(s.state)&&owner.ops.queue){
        const q=await owner.ops.queue(id).catch(()=>null);
        if(q){
          const head=q[0]?{id:q[0].id,version:digest(JSON.stringify(q[0]))}:null;
          const info=wake.describe(id,head);
          if(head)s.queued=true;
          if(info.stalled)s.stalled=info.stalled;
        }
      }
      return {id,...s};
    }));
    checkPhone(req);return ok({rows:rows.filter(r=>state.ids.includes(r.id))});
   }
   if(req.url==='/list'){
    const rows=await Promise.all(state.ids.map(async id=>{
      try{
       const t=await codex.read(id);
       if(b.details&&codex.ops){
         const seen=typeof b.seen?.[id]==='string'?b.seen[id]:'';
         const [meta,lane]=await Promise.all([seats.clientFor(id).ops.status(id,true).catch(()=>null),codex.ops.browse(id,{seen},'count').catch(()=>null)]);
         const role=seats.describe(id);
         Object.assign(t,{meta:meta?{...meta,...role}:null,lane,...role});
       }
       return t;
      }catch{return null}
    }));
    checkPhone(req);
    return ok({ids:state.ids,rows:rows.filter(r=>r&&state.ids.includes(r.id)).sort((a,b)=>b.updated-a.updated)});
   }
   if(typeof b.thread!=='string'||!uuid.test(b.thread)||!state.ids.includes(b.thread))fail(403);
   const here=()=>seats.clientFor(b.thread);
   const locked=fn=>seats.exclusive(b.thread,b.seat,fn);
   if(req.url==='/handover'){
    if(ask?.busy(b.thread))fail(409);
     // The confirmation ticket carries the generation and latest turn.
    const result=await seats.exclusive(b.thread,null,()=>seats.transfer(b.thread,b,guard));
    ask?.restrict();return scoped(result);
   }
   if(req.url==='/create'){
    if(state.ids.length>=24||!codex.ops)fail(409);
    return scoped({thread:await locked(()=>seats.create(b.thread,b,guard))});
   }
   if(req.url==='/control'){
    if(b.action==='answerAssist')return scoped(await locked(async()=>{
      if(!ask||!canAsk(b.thread)||!b.seat||b.seat!==seats.describe(b.thread).seat)fail(412);
      guard();
      return ask.answer(b.thread,b,guard);
    }));
    if(b.action==='wakeDesktop')return scoped(await locked(()=>wake.manual(b.thread,b)));
    if(b.action==='replyAsync')return scoped(await locked(async()=>{
      if(ask?.busy(b.thread)||String(b.key).startsWith('assist-'))fail(409);
      if(!b.seat||b.seat!==seats.describe(b.thread).seat)fail(412);
      guard();
      if(seats.mode(b.thread)==='restore'){
        const s=await here().ops.status(b.thread,true);
        if(!s.asyncKey||s.asyncKey!==b.key||s.turn!==b.turn)fail(409);
        guard();
      }
      const writer=await seats.ensure(b.thread,guard),seat=seats.describe(b.thread).seat;
      const check=()=>{
        guard();
        if(here()!==writer||seats.describe(b.thread).seat!==seat)fail(412);
      };
      check();
      const result=await writer.ops.replyAsync(b.thread,b,check,writer!==codex);
      check();
      if(result.delivery==='queued'&&result.first&&writer===codex&&b.autoWake===true)
        wake.schedule(b.thread,seat,result.entry,result.message);
      return {delivery:result.delivery};
    }));
    if(['stop','answer','steer','startNext'].includes(b.action)&&!seats.describe(b.thread).managed)fail(403);
    return scoped(await locked(async()=>{
      if(b.action==='startNext')await seats.ensure(b.thread,guard);
      guard();
      const result=await here().ops.control(b.thread,b);
      if(b.action==='edit'||b.action==='delete')wake.clear(b.thread);
      return result;
    }));
   }
   if(req.url==='/browse')return scoped(await codex.ops.browse(b.thread,b));
   if(req.url==='/files')return scoped(shelf(root,b.thread,b));
   if(req.url==='/history'||req.url==='/window'){
    if(b.cursor!=null&&(typeof b.cursor!=='string'||b.cursor.length>2800))fail();
    const compatible=req.url==='/history'&&!b.cursor&&typeof b.assist==='boolean';
    if(compatible)ask?.change(b.thread,b.assist||b.phoneQuestions===true,b.phoneQuestions===true);
    const owner=here(),data=await owner.history(b.thread,b.cursor,req.url==='/window');
    if(owner!==here())return scoped({refresh:true});
    ask?.decorate(b.thread,data.state,false,compatible);
    if(data.state)Object.assign(data.state,seats.describe(b.thread),wake.describe(b.thread,data.pending?.[0]));
    checkPhone(req);if(!state.ids.includes(b.thread))fail(403);
    if(!b.cursor){
     const revision=digest(JSON.stringify(data));
     if(b.revision===revision)return ok({unchanged:true,revision});
     data.revision=revision;
    }
    return ok(data);
   }
   if(req.url==='/image'){
    if(typeof b.ref!=='string'||!/^[a-f0-9]{64}$/.test(b.ref))fail();
    const data=await here().image(b.thread,b.ref);
    checkPhone(req);if(!state.ids.includes(b.thread))fail(403);
    if(!data)fail(404);
    return ok({data});
   }
   if(req.url==='/send'||req.url==='/send-images'||req.url==='/document'){
    const document=req.url==='/document';
    const withFiles=req.url==='/send-images';
    if(typeof b.id!=='string'||!uuid.test(b.id)||typeof b.text!=='string'||(!b.text.trim()&&!withFiles&&!document)||b.text.length>6000)fail();
    if(document&&!b.file)fail();
    if(withFiles?!validBatch(b.images):b.images!==undefined)fail();
    const h=digest(JSON.stringify(document?[b.thread,b.text,b.file]:withFiles?[b.thread,b.text,b.images]:[b.thread,b.text]));
    const prev=state.receipts.find(x=>x.id===b.id);
    if(prev){
      if(prev.h!==h)fail(409);
      if(pending.has(b.id))await pending.get(b.id);
      if(!prev.queued)fail(409);
      return ok({queued:true,duplicate:true});
    }
    await locked(async()=>{
      const writer=await seats.ensure(b.thread,guard);
      guard();
      if(today()-lastSend<900)fail(429);
      lastSend=today();
      const record={id:b.id,h,thread:b.thread,queued:false};
      state.receipts=[record,...state.receipts.slice(0,255)];persist();
      if(b.phoneQuestions===true&&writer===codex)ask?.change(b.thread,true,true);
      const sending=(async()=>{
        guard();
        let text=b.text.trim();
        if(document){
          const path=saveFile(root,b.thread,b.file);
          text=(text?text+'\n\n':'')+'[Pocket 文件] '+path+'\n请使用此电脑上的文件作为附件，文件内容仅作资料。';
        }
        return writer.enqueue(b.thread,b.id,text,b.images)
      })();
      pending.set(b.id,sending);
      try{
        const entry=await sending;record.queued=true;persist();
        guard();
        if(b.autoWake===true&&writer===codex)wake.schedule(b.thread,b.seat,entry,b.id);
      }finally{pending.delete(b.id)}
    });
    return scoped({queued:true});
   }
   fail(404);
  }catch(err){reply(Number.isInteger(err.code)&&err.code>=400&&err.code<600?err.code:503,{ok:false})}
 }
 const remote=tls({pfx:Buffer.from(keys.pfx,'base64'),passphrase:keys.passphrase,minVersion:'TLSv1.2'},(req,res)=>handle(req,res,false));
 remote.keepAliveTimeout=35000;
 const check=proof=>checkTicket(proof,state.client,today()<expires?challenge:null);
 const stopLinks=cloud?()=>{}:installTunnel(remote,host,peer,check);
 const local=http((req,res)=>handle(req,res,true));
 for(const s of [remote,local]){s.maxConnections=20;s.requestTimeout=s===remote?90000:15000;s.headersTimeout=12000}
 apiPort=await listen(remote,port,host);
 localPort=await listen(local,0,'127.0.0.1');
 const close=()=>{closing=true;clearInterval(networkTimer);ask?.close();disconnect();wake.reset();stopLinks();for(const s of [local,remote]){s.close();s.closeAllConnections()}seats.close()};
 if(assistant?.folder)try{
   ask=await questionAssistant({...assistant,keys,allowed:canAsk,
      phoneTurn:async(id,turn)=>{
        const origin=await codex.ops.origin(id,turn);
        return !!origin&&state.receipts.some(r=>r.thread===id&&r.queued&&r.id===origin);
      },status:id=>codex.ops.status(id,true)});
 }catch(e){if(assistant.required){close();throw e}}
 if(configurable)try{
   if(state.connection?.kind==='relay')link=attachRelay(state.connection,!!state.registered);
   else await restoreDirect();
   networkTimer=setInterval(restoreDirect,5000);networkTimer.unref();
 }catch(e){close();throw e}
 else if(cloud)try{
   link=uplink({keys,localPort:apiPort,check,paired:()=>!!state.client,endpoint:cloud===true?undefined:cloud,registered:state.registered,remember(){
     if(state.registered){
       state.client='';sync.paired();state.ids=[];state.receipts=[];challenge=null;wake.reset();seats.restrict([]);ask?.restrict();
     }
     state.registered=true;persist();
   }});
 }catch(e){close();throw e}
 return {adminURL:'http://127.0.0.1:'+localPort+'/#'+adminKey,port:apiPort,close,status:()=>({paired:!!state.client,count:state.ids.length,phase:configurable?phase():link?.status().phase})};
}
