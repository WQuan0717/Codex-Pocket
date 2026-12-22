import {connect} from 'node:net';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';

const LINK='/pocket/v1/link';
const UPGRADE='pocket-tls';
const hash=value=>createHash('sha256').update(value,'utf8').digest('hex');
export function checkTicket(proof,stored,invite,now=Date.now()){
  if(typeof proof!=='string'||!/^\d{8,10}\.[A-Za-z0-9_-]{43}$/.test(proof))return false;
  const [slot,mac]=proof.split('.');
  if(Math.abs(Math.floor(now/60000)-Number(slot))>3)return false;
  const key=stored||(invite&&hash(invite));
  if(!key)return false;
  const expected=createHmac('sha256',Buffer.from(key,'hex')).update('pocket-tls/1:'+slot).digest('base64url');
  return timingSafeEqual(Buffer.from(mac),Buffer.from(expected));
}

// The upgrade has exactly one destination: this process's pinned TLS listener.
// The management page listens separately on localhost and cannot be selected.
export function installTunnel(server,host,peer,check){
  const open=new Set();
  server.on('upgrade',(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    const reject=code=>socket.end('HTTP/1.1 '+code+' Rejected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    if(!peer||socket.remoteAddress!==peer||req.method!=='GET'||req.url!==LINK||req.headers.upgrade!==UPGRADE||
        head.length||req.headers.origin||req.headers['transfer-encoding']||Number(req.headers['content-length']||0)!==0)return reject(404);
    if(!check(req.headers['x-pocket-proof']))return reject(401);
    if(open.size>=4)return reject(429);
    open.add(socket);
    const inner=connect({host,port:server.address().port,localAddress:host});
    const close=()=>{open.delete(socket);inner.destroy();socket.destroy()};
    socket.once('close',close);inner.once('close',close);inner.on('error',close);
    socket.setTimeout(65000,close);inner.setTimeout(65000,close);
    inner.once('connect',()=>{
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: '+UPGRADE+'\r\n\r\n');
      socket.pipe(inner).pipe(socket);
    });
  });
  return ()=>{for(const socket of open)socket.destroy();open.clear()};
}
