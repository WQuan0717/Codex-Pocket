import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {readFileSync,mkdtempSync} from 'node:fs';
const image=process.argv[2];
const root=resolve(image||readFileSync('build/last-unpack','utf8').trim());
if(image){
 assert(root.startsWith(resolve('build')+'\\setup-'));
 assert(root.endsWith('\\extracted-image\\Programs\\Codex Pocket'));
}else assert(root.startsWith(resolve('build')+'\\delivery-'));
const profile=mkdtempSync(join(resolve('build'),'testprofile-'));
const cp=spawn(process.execPath,['windows/start.mjs','--tray'],{cwd:root,env:{...process.env,LOCALAPPDATA:profile,CODEX_HOME:profile},windowsHide:true,stdio:['pipe','pipe','inherit']});
const waiting=once(cp,'exit');
let checked=false;
const timer=setTimeout(()=>cp.kill(),20000);
try{
 for await(const line of createInterface({input:cp.stdout})){
   const m=JSON.parse(line);
   assert.equal(m.type,'ready');assert.equal(m.phase,'new');assert(!m.paired&&!m.count);
   const u=new URL(m.url);assert.equal(u.hostname,'127.0.0.1');
   const admin=async(route,p={})=>fetch(u.origin+'/'+route,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+u.hash.slice(1)},body:JSON.stringify(p)});
   const status=await (await admin('status')).json();
   assert.equal(status.phoneSync,false);assert.equal(status.pairing,'');
   assert.equal((await admin('phone-sync',{enabled:true,pairing:''})).status,409);
   assert.equal(status.network.phase,'new');assert.equal(status.network.selected,null);assert.equal(status.relay,undefined);
   assert.equal(status.host,'127.0.0.1');assert.notEqual(status.port,47861);
   assert.equal((await admin('invite')).status,409);
   const page=await (await fetch(u.origin)).text();assert(page.includes('登记这台电脑'));
   console.log('PASS packaged worker starts with two loopback listeners, empty scope, no Tailscale dependency, no default relay, QR disabled until configured');
   checked=true;break;
 }
}finally{cp.stdin.end('stop\n');await waiting;clearTimeout(timer)}
assert(checked);
