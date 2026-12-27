import {networkInterfaces} from 'node:os';
import {isIPv4,createServer,connect} from 'node:net';
import {createHmac} from 'node:crypto';

// Used only when an existing 1.1 registration has no endpoint in its state.
export const legacyRelay='monitor.wquan0717.top';
export function endpoint(value){
 if(typeof value!=='string'||value.length>265)return null;
 const raw=value.trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'');
 const parts=raw.split(':');
 if(parts.length>2||parts.length===2&&!/^[1-9]\d{0,4}$/.test(parts[1]))return null;
 const hostname=parts[0],port=Number(parts[1]||443);
 const labels=hostname.split('.');
 if(port>65535||hostname.length>253||labels.length<2||!/^[a-z]{2,63}$/.test(labels.at(-1))||
    !labels.every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)))return null;
 return {hostname,port,address:hostname+(port===443?'':':'+port)};
}
export function perServer(keys,address,legacy,registration){
 if(legacy&&address===legacyRelay)return keys;
 // Never send a device credential or route from one relay to another.
 const scope=(purpose,key)=>createHmac('sha256',key).update('Pocket 1.2/'+purpose+'/'+address+(registration?'/'+registration:'')).digest('base64url');
 return {device:scope('device',keys.device),route:scope('route',keys.route)};
}
function range(ip){
 if(!isIPv4(ip))return '';
 const [x,y]=ip.split('.').map(Number);
 if(x===100&&y>=64&&y<=127)return 'tailscale';
 return x===10||(x===172&&y>=16&&y<=31)||(x===192&&y===168)?'lan':'';
}
export function addresses(all=networkInterfaces()){
 const rows=[];
 for(const [name,items] of Object.entries(all))for(const a of items||[]){
   const kind=range(a.address);
   if(!kind||a.internal||!isIPv4(a.netmask)||a.netmask==='0.0.0.0')continue;
   if(kind==='tailscale'&&!/tailscale/i.test(name))continue;
   if(kind==='lan'&&/loopback|vethernet|virtualbox|vmware|docker|wsl|tailscale|wintun|mihomo|clash/i.test(name))continue;
   rows.push({name,ip:a.address,mask:a.netmask,kind});
 }
 return rows;
}
export function permitted(local,other){
 if(!local||range(other)!==local.kind||range(local.ip)!==local.kind)return false;
 if(local.kind==='tailscale')return true;
 const self=local.ip.split('.'),peer=other.split('.');
 return local.mask.split('.').every((m,i)=>(m&self[i])===(m&peer[i]));
}
// Forward only to this process's pinned HTTPS listener. The manager is never forwarded.
export async function directListener(choice,localPort){
 const match=()=>addresses().find(a=>a.kind===choice.kind&&a.ip===choice.ip&&a.name===choice.name);
 if(!match())throw Error('Network unavailable');
 const sockets=new Set();
 let closed=false;
 const server=createServer({pauseOnConnect:true},phone=>{
   if(closed||!permitted(match(),phone.remoteAddress))return phone.destroy();
   const inner=connect({host:'127.0.0.1',port:localPort});
   const end=()=>{sockets.delete(phone);phone.destroy();inner.destroy()};
   sockets.add(phone);
   for(const s of [phone,inner]){s.on('error',end);s.once('close',end);s.setTimeout(95000,end)}
   inner.once('connect',()=>{if(closed)return end();phone.pipe(inner).pipe(phone)});
 });
 server.maxConnections=12;
 await new Promise((ok,no)=>{
   server.once('error',no);
   server.listen({host:choice.ip,port:47861,exclusive:true},()=>{server.off('error',no);ok()});
 });
 const drop=()=>{for(const s of sockets)s.destroy()};
 const close=()=>{if(!closed){closed=true;drop();server.close()}};
 server.on('error',close);
 return {drop,close,available:()=>!closed&&!!match()};
}
