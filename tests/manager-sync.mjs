// Browser, HTTPS phone and manager share one disposable loopback bridge.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempDisposableSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {identity,start} from '../windows/bridge.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright-core'),{PNG}=require('../windows/node_modules/pngjs'),jsQR=require('jsqr');
const temp=mkdtempDisposableSync(join(tmpdir(),'pocket-manager-'));
const rows=['训练记录与模型评估','整理新一轮实验方案','整理文章封面与目录'].map((title,i)=>({
 title,id:randomUUID(),project:['图像识别','实验笔记','个人花园'][i],updated:Math.floor(Date.now()/1000)-i*86400
}));
const [a,b,c]=rows.map(r=>r.id),old=randomUUID();
let browser,app,page,secret;
async function post(phone,route,data={}){
 const u=new URL(app.adminURL);
 const origin=phone?'https://127.0.0.1:'+app.port:u.origin;
 const response=await page.request.post(origin+'/'+route,{data,ignoreHTTPSErrors:phone,
   headers:{Authorization:'Bearer '+(phone?secret:u.hash.slice(1))}});
 assert.equal(response.status(),200,route);
 return response.json();
}
const admin=(route,data)=>post(false,route,data),phone=(route,data)=>post(true,route,data);
async function pair(){
 const png=PNG.sync.read(Buffer.from((await admin('invite')).qr.split(',')[1],'base64'));
 const {code}=JSON.parse(jsQR(png.data,png.width,png.height).data);
 secret=randomBytes(32).toString('base64url');
 await phone('pair',{code,secret});
}
async function select(ids){
 const {revision}=await phone('sync-catalog');
 await phone('sync-save',{revision,ids});
}
try{
 app=await start({keys:identity(temp.path),store:join(temp.path,'devices.json'),initial:[a,old],codex:{list:()=>rows,close(){}}});
 browser=await chromium.launch({channel:'msedge',headless:true});
 page=await browser.newPage({viewport:{width:1130,height:830}});
 page.setDefaultTimeout(7500);
 const errors=[];page.on('pageerror',e=>errors.push(e));
 const toggle=page.getByRole('switch',{name:'允许此手机管理会话同步'});
 const box=i=>page.locator('#list label').filter({hasText:rows[i].title}).locator('input');
 const refresh=async accept=>{
   page.once('dialog',dialog=>accept?dialog.accept():dialog.dismiss());
   await page.click('#refresh');
   await page.waitForSelector('#refresh:enabled');
 };
 await pair();await page.goto(app.adminURL);
 await page.waitForSelector('#phoneSync:enabled');
 assert.equal(await toggle.getAttribute('aria-checked'),'false');
 await page.waitForSelector('#list label:has-text("未列出的会话") input:checked');
 await toggle.click();await page.waitForSelector('#phoneSync[aria-checked=true]:enabled');
 assert.equal((await admin('status')).phoneSync,true);
 mkdirSync('build',{recursive:true});
 await page.setViewportSize({width:390,height:820});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.setViewportSize({width:1130,height:830});
 await toggle.click();await page.waitForSelector('#phoneSync[aria-checked=false]:enabled');
 assert.equal((await admin('status')).phoneSync,false);
 assert.deepEqual((await admin('catalog')).ids,[a,old]);
 await box(1).check();await page.click('#refresh');
 await page.waitForSelector('#msg:has-text("已保留")');
 await page.click('#save');await page.waitForSelector('#msg:has-text("已保存")');
 assert.deepEqual((await admin('catalog')).ids,[a,old,b]);
 await toggle.click();await page.waitForSelector('#phoneSync[aria-checked=true]:enabled');

 // Same count, different selection. Let a real polling interval pick it up.
 await select([a,old,c]);
 await page.waitForSelector('#list label:has-text("整理文章") input:checked');
 assert(!await box(1).isChecked());
 // Hold a background refresh while the user starts typing and editing.
 const hold=Promise.withResolvers();
 await page.route('**/catalog',async route=>{await hold.promise;await route.continue()},{times:1});
 const pending=page.waitForRequest('**/catalog');
 await select([a,b]);
 try{
   await pending;
   await page.fill('#search','实验方案');await box(1).check();
 }finally{hold.resolve()}
 await page.waitForSelector('#conflict:visible');
 assert.equal(await page.inputValue('#search'),'实验方案');
 assert(await page.isDisabled('#save'));
 await page.fill('#search','');assert(await box(2).isChecked());
 await refresh(false);assert(await box(2).isChecked());
 await refresh(true);assert(!await box(2).isChecked());
 assert.deepEqual((await admin('catalog')).ids,[a,b]);
 await page.waitForSelector('#tip:has-text("已授权 2 条会话")');
 await page.screenshot({path:'build/manager-sync.png',fullPage:true});

 // Catch a phone change after the last poll but before the desktop POST.
 await box(2).check();
 await page.route('**/allow',async route=>{await select([b]);await route.continue()},{times:1});
 await page.click('#save');await page.waitForSelector('#conflict:visible');
 assert(await box(2).isChecked());assert(await page.isDisabled('#save'));
 assert.deepEqual((await admin('catalog')).ids,[b]);
 await refresh(true);assert(!await box(0).isChecked());assert(!await box(2).isChecked());

 // Pairing can change between showing the control and processing the click.
 await toggle.click();await page.waitForSelector('#phoneSync[aria-checked=false]:enabled');
 await page.route('**/phone-sync',async route=>{await admin('revoke');await pair();await route.continue()},{times:1});
 const rejected=page.waitForResponse('**/phone-sync');
 await toggle.click();assert.equal((await rejected).status(),409);
 await page.waitForSelector('#syncError:visible:has-text("已更换")');
 assert(await toggle.isDisabled());assert.equal((await admin('status')).phoneSync,false);
 await page.reload();await page.waitForSelector('#phoneSync[aria-checked=false]:enabled');
 await toggle.click();await page.waitForSelector('#phoneSync[aria-checked=true]:enabled');
 page.once('dialog',dialog=>dialog.accept());await page.click('#revoke');
 await page.waitForSelector('#sync[hidden]',{state:'attached'});
 assert.equal((await admin('status')).phoneSync,false);
 assert.deepEqual(errors,[]);
 console.log('PASS phone-bound switch, unlisted selection, concurrent phone updates, refresh, save conflicts and re-pairing.');
}finally{await browser?.close();app?.close();temp.remove()}
