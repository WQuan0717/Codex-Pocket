// Verify the actual cloud path without a mobile access token or user message.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {connect} from 'node:tls';
import {createHmac,createHash} from 'node:crypto';
import {get} from 'node:https';
import assert from 'node:assert/strict';
import {identity} from '../windows/bridge.mjs';
import {dataFolder} from '../windows/storage.mjs';
if (process.env.POCKET_RUN_LEGACY_RELAY_CHECK !== '1') {
  console.log('Skipped live relay check. See docs/build.md.');
  process.exit(0);
}
const folder=dataFolder(process.env.LOCALAPPDATA);
const {client}=JSON.parse(readFileSync(join(folder,'devices.json'),'utf8'));
assert(/^[a-f0-9]{64}$/.test(client));
const pin=identity(folder).pin;
const slot=Math.floor(Date.now()/60000);
function test(proof,mustUpgrade){
 return new Promise((ok,no)=>{
  const req=get('https://monitor.wquan0717.top/pocket/v1/link',{agent:false,headers:{Connection:'Upgrade',Upgrade:'pocket-tls','X-Pocket-Proof':proof}});
  req.setTimeout(15000,()=>req.destroy(Error('timeout')));req.on('error',no);
  req.on('response',r=>{r.resume();if(!mustUpgrade&&r.statusCode===401)ok();else no(Error('Unexpected HTTP '+r.statusCode))});
  req.on('upgrade',(r,socket,head)=>{
   if(!mustUpgrade||r.statusCode!==101||head.length){socket.destroy();no(Error('wrong upgrade'));return}
   const s=connect({socket,rejectUnauthorized:false,minVersion:'TLSv1.2'},()=>{
     const cert=s.getPeerCertificate();
     if(!cert.raw||createHash('sha256').update(cert.raw).digest('base64')!==pin){s.destroy();no(Error('wrong computer certificate'));return}
     s.write('POST /list HTTP/1.1\r\nHost: pocket\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{}');
   });
   s.setTimeout(9000,()=>s.destroy(Error('timeout')));
   s.on('error',no);
   let data='';
   s.on('data',c=>{data+=c.toString('ascii');if(data.includes('\r\n')){
      if(data.startsWith('HTTP/1.1 401 '))ok();else no(Error('Mobile credentials should be required'));
      s.destroy();socket.destroy();
   }});
  });
 })
}
await test(slot+'.'+'Z'.repeat(43),false);
console.log('PASS unauthenticated request denied');
await test(slot+'.'+createHmac('sha256',Buffer.from(client,'hex')).update('pocket-tls/1:'+slot).digest('base64url'),true);
console.log('PASS public HTTPS upgrade, inner certificate fingerprint, second authentication requirement');
