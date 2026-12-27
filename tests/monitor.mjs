import {dashboard,ssh} from '../relay/monitor.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const now=Math.floor(Date.now()/1000);
const state={now,devices:[
 {id:'4a1d403e2f276f68',label:'书房电脑',online:true,created:now-220200,seen:now-2,used:now-20,links:53,active:1,paired:1},
 {id:'b84e5ea12a230a5f',label:'小林的笔记本',online:false,created:now-121100,seen:now-4210,used:now-5632,links:12,active:0,paired:1}
],invites:[{id:'ef56a001787bf425',label:'实验室',expires:now+3600}],events:[]};
for(const [i,d] of state.devices.entries())for(const [n,k] of ['registered','paired'].entries())
 state.events.unshift({label:d.label,kind:k,device:d.id,stamp:d.created+n*60});
let calls=0;
async function execute(cmd,a,b,c){
 calls++;
 if(cmd==='status')return state;
 if(cmd==='invite'){
   assert.equal(a,'小陈');assert.equal(c,'24');
   const d={id:'12af5678ee302120',label:a,expires:now+86400};
   state.invites.push(d);return {...d,code:'PK1-'+'A'.repeat(43)};
 }
 assert.equal(cmd,'revoke');
 for(const list of [state.invites,state.devices]){
   const i=list.findIndex(x=>x.id===a);
   if(i>=0){list.splice(i,1);return {revoked:1}}
 }
 throw Error('Invalid ID');
}
assert.throws(()=>ssh('-invalid'));
await assert.rejects(dashboard(execute,'http://bad.example'));
const app=await dashboard(execute,'https://relay.example.org/');
let browser;
try{
 const u=new URL(app.url);
 const send=(body,origin=u.origin,bearer=u.hash.slice(1))=>fetch(u.origin+'/api',{method:'POST',body:JSON.stringify(body),
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer,Origin:origin}});
 assert.equal((await send({action:'status'},'https://wrong.example')).status,403);
 assert.equal((await send({action:'status'},u.origin,'')).status,403);
 assert.equal((await send({action:'revoke',id:'bad'})).status,400);
 assert.equal((await send({action:'invite',name:'a b',hours:1})).status,400);
 assert.equal(calls,0);
 browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1120,height:950}});
 page.setDefaultTimeout(6500);
 page.on('pageerror',err=>{throw err});
 await page.goto(app.url);
 await page.waitForSelector('#devices .row');
 assert.equal(await page.locator('#paired').innerText(),'2');
 await page.screenshot({path:'build/relay-sample.png',fullPage:true});
 await page.fill('#name','小陈');await page.click('#issue button');
 await page.waitForSelector('#result[open]');
 assert.equal(await page.inputValue('#secret'),'https://relay.example.org PK1-'+'A'.repeat(43));
 await page.click('#hide');await page.waitForFunction(()=>document.querySelector('#secret').value==='');
 page.on('dialog',d=>d.accept());
 await page.locator('#invites button').last().click();
 await page.waitForFunction(()=>document.querySelectorAll('#invites button').length===1);
 await page.locator('#devices button').first().click();
 await page.waitForFunction(()=>document.querySelectorAll('#devices button').length===1);
 assert.equal(state.devices[0].label,'小林的笔记本');
 await page.setViewportSize({width:390,height:850});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('PASS local dashboard, access controls, invite, clear, cancel, remove, narrow layout');
}finally{await browser?.close();app.close()}
