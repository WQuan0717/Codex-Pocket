import {start} from '../windows/bridge.mjs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {networkInterfaces} from 'node:os';
const [thread,tag,expected,path,cp]=process.argv.slice(2);
assert(/^[a-f0-9-]{36}$/.test(thread)&&/^[A-Z]\d{6}$/.test(tag)&&expected.endsWith('-'+tag));
const host=Object.entries(networkInterfaces()).find(([name])=>/Tailscale/i.test(name))[1].find(x=>x.family==='IPv4').address;
const s=await start({host,port:47861,initial:[thread]});
try{
 const u=new URL(s.adminURL);
 async function admin(route){
  const r=await fetch(u.origin+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+u.hash.slice(1)},body:'{}'});
  assert.equal(r.status,200);return r.json()
 }
 const {qr}=await admin('invite');
 const p=spawn(path,['-Djava.awt.headless=true','-cp',cp,'top.wquan0717.codexpocket.PhoneTest'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const end=new Promise(resolve=>p.once('exit',resolve));
 p.stdin.write(JSON.stringify({thread,tag,expected,qr})+'\n');
 for await(const line of createInterface({input:p.stdout})){
  if(line==='REVOKE'){await admin('revoke');p.stdin.end('OK\n')}else console.log(line)
 }
 assert.equal(await end,0);
}finally{s.close()}
