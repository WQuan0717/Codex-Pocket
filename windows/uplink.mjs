import {request} from 'node:https';
import {connect} from 'node:net';
import {createHash} from 'node:crypto';

const production=Object.freeze({hostname:'monitor.wquan0717.top',port:443});
const inviteFormat=/^PK1-[a-zA-Z0-9_-]{43}$/;
const base='/pocket/v2/';

// Always dial the configured HTTPS relay. The only possible destination for
// a verified phone is this process's ephemeral, loopback-only Pocket API.
export function uplink({keys,localPort,check,registered,remember,endpoint=production,paired=()=>false}){
 const {device,route}=keys;
 if(![device,route].every(x=>/^[\w-]{43}$/.test(x))||device===route)throw Error('Missing device identity');
 const auth={Authorization:'Bearer '+device,'X-Pocket-Route':route};
 const tag=createHash('sha256').update(route).digest('hex').slice(0,8).toUpperCase();
 const slots=new Set(),active=new Set();
 let stopped=false,blocked=false,registering=false,backoff=0,timer,enabled=!!registered;
 function status(){
   const online=Array.from(slots).some(s=>s.ready)||active.size>0;
   return {phase:blocked?'revoked':!enabled?'new':online?'online':'connecting',tag};
 }
 const drop=()=>{for(const s of active)s.destroy()};
 function fill(){
   clearTimeout(timer);
   if(stopped||!enabled||blocked)return;
   while(slots.size<3)open();
 }
 function schedule(){
   if(stopped||blocked||!enabled)return;
   clearTimeout(timer);
   timer=setTimeout(fill,Math.min(30000,750*2**Math.min(backoff++,5))+Math.random()*500);
   timer.unref();
 }
 function reset(){
   clearTimeout(timer);
   for(const slot of slots){slot.req?.destroy();slot.sock?.destroy()}
   slots.clear();drop();
 }
 function open(){
   const slot={ready:false};slots.add(slot);
   const done=()=>{if(slots.delete(slot))schedule()};
   const req=slot.req=request({...endpoint,path:base+'host',method:'GET',agent:false,headers:{...auth,'X-Pocket-Paired':paired()?'yes':'no',Connection:'Upgrade',Upgrade:'pocket-tls'}});
   req.setTimeout(12000,()=>req.destroy());
   req.on('error',done);
   req.on('response',r=>{
     r.resume();
     if(!slots.has(slot))return;
     if(r.statusCode===403){
       blocked=true;enabled=false;reset();
       return;
     }
     done();
   });
   req.on('upgrade',(r,s,head)=>{
     if(!slots.has(slot)||r.statusCode!==101||r.headers.upgrade!=='pocket-tls'){s.destroy();done();return}
     slot.sock=s;slot.ready=true;backoff=0;
     s.setNoDelay(true);s.setTimeout(45000,()=>s.destroy());
     s.on('error',()=>s.destroy());s.once('close',done);
     let data='';
     function read(chunk){
       data+=chunk.toString('ascii');
       if(data.length>96){s.destroy();return}
       if(!data.endsWith('\n'))return;
       if(data==='P\n'){s.write('p\n');data='';return}
       s.removeListener('data',read);s.pause();
       slots.delete(slot);fill();
       if(!/^C \d{8,10}\.[A-Za-z0-9_-]{43}\n$/.test(data)||!check(data.slice(2,-1))||active.size>=6){
          s.end('N\n');return;
       }
       active.add(s);
       const inner=connect({host:'127.0.0.1',port:localPort});
       s.once('close',()=>{active.delete(s);inner.destroy()});
       inner.on('error',()=>s.destroy());inner.on('close',()=>s.destroy());
       inner.once('connect',()=>{
         if(stopped||blocked||!check(data.slice(2,-1))){s.destroy();return}
         s.setTimeout(85000);s.write('Y\n');s.pipe(inner).pipe(s);
       });
     }
     s.on('data',read);
     if(head.length)read(head);
   });
   req.end();
 }
 async function enroll(invite){
   if(stopped||enabled||registering||typeof invite!=='string'||!inviteFormat.test(invite))return {result:'invalid'};
   registering=true;
   try{
     const code=await new Promise(resolve=>{
       const q=request({...endpoint,path:base+'enroll',method:'POST',agent:false,headers:{...auth,'X-Pocket-Invite':invite,'Content-Length':'0'}},r=>{r.resume();resolve(r.statusCode)});
       q.setTimeout(12000,()=>q.destroy());q.once('error',()=>resolve(0));q.end();
     });
     if(code!==204||stopped)return {result:code===403?'invalid':code===429?'slow':'offline'};
     remember();enabled=true;blocked=false;backoff=0;fill();
     return {result:'registered'};
   }finally{registering=false}
 }
 fill();
 // Renew the idle channels after pairing without interrupting the phone's reply.
 function refresh(){
   for(const slot of slots){slot.req?.destroy();slot.sock?.destroy()}
   slots.clear();fill();
 }
 return {status,enroll,route,drop,refresh,close(){stopped=true;reset()}};
}
