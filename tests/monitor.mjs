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
 if(cmd==='rename'){
   const d=state.devices.find(x=>x.id===a);
   if(!d)return {renamed:false};
   d.label=b;
   state.events.unshift({label:b,kind:'renamed',device:d.id,stamp:now});
   return {renamed:true,id:a,label:b};
 }
 if(cmd==='invite'){
   assert.equal(a,'小陈 的电脑');assert.equal(c,'24');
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
 assert.equal((await send({action:'invite',name:'a b!',hours:1})).status,400);
 for(const name of ['   ','-','x!','a'.repeat(49),'a\nb']){
   assert.equal((await send({action:'rename',id:state.devices[0].id,name})).status,400);
 }
 assert.equal((await send({action:'rename',id:'bad',name:'书房'})).status,400);
 assert.equal(calls,0);
 assert.equal((await send({action:'rename',id:state.invites[0].id,name:'未登记'})).status,404);
 browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1120,height:950}});
 page.setDefaultTimeout(6500);
 page.on('pageerror',err=>{throw err});
 await page.goto(app.url);
 await page.waitForSelector('#devices .row');
 assert.equal(await page.locator('#paired').innerText(),'2');
 await page.screenshot({path:'build/relay-sample.png',fullPage:true});
 const edit=page.locator('#devices .edit').first();
 const target={...state.devices[0]},other={...state.devices[1]};
 await edit.click();
 assert.equal(await page.inputValue('#newName'),target.label);
 await page.fill('#newName','取消测试');await page.click('#cancelEdit');
 assert.deepEqual(state.devices[0],target);
 await edit.click();
 await page.fill('#newName','   ');await page.click('#saveEdit');
 assert.ok(await page.isVisible('#editError'));
 await page.fill('#newName','不合规!');await page.click('#saveEdit');
 await page.waitForFunction(()=>document.querySelector('#editError').textContent.includes('48'));
 assert.deepEqual(state.devices[0],target);
 await page.fill('#newName','  小林 的笔记本  ');await page.press('#newName','Enter');
 await page.waitForFunction(()=>document.querySelector('#devices b').textContent==='小林 的笔记本');
 assert.deepEqual(state.devices,[{...target,label:'小林 的笔记本'},other]);
 assert.match(await page.locator('#events').innerText(),/电脑已重命名/);
 await page.fill('#name','小陈 的电脑');await page.click('#issue button');
 await page.waitForSelector('#result[open]');
 assert.equal(await page.inputValue('#secret'),'https://relay.example.org PK1-'+'A'.repeat(43));
 await page.click('#hide');await page.waitForFunction(()=>document.querySelector('#secret').value==='');
 page.on('dialog',d=>d.accept());
 await page.locator('#invites button').last().click();
 await page.waitForFunction(()=>document.querySelectorAll('#invites button').length===1);
 await page.locator('#devices .danger').first().click();
 await page.waitForFunction(()=>document.querySelectorAll('#devices .row').length===1);
 assert.equal(state.devices[0].label,'小林的笔记本');
 await page.setViewportSize({width:390,height:850});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await edit.click();
 assert(await page.evaluate(()=>document.querySelector('#editor').scrollWidth<=document.querySelector('#editor').clientWidth));
 await page.keyboard.press('Escape');
 await page.waitForSelector('#editor',{state:'hidden'});
 console.log('PASS dashboard, access controls, rename, validation, cancel, invite, remove, narrow layout');
}finally{await browser?.close();app.close()}
