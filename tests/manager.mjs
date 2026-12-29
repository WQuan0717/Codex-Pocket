import {start,identity} from '../windows/bridge.mjs';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const fake=[
{title:'Codex Pocket · 桌面联通测试',project:'Codex Pocket'},
{title:'训练记录与模型评估',project:'图像识别'},
{title:'整理新一轮实验方案',project:'实验笔记'},
{title:'整理文章封面与目录',project:'个人花园'},
{title:'校园自动恢复工具',project:'校园网络'}
].map((o,i)=>({...o,id:crypto.randomUUID(),updated:Math.floor(Date.now()/1000)-86400*i}));
mkdirSync('build',{recursive:true});
const app=await start({cloud:true,configurable:true,keys:identity(mkdtempSync('build/manager-')),codex:{list:()=>fake,close(){}},initial:[fake[0].id]});
let browser;
try{
 browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1130,height:830}});
 let errors=0;page.on('pageerror',()=>errors++);
 const u=new URL(app.adminURL);
 const bad=await fetch(u.origin+'/catalog',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
 assert.equal(bad.status,401);
 await page.goto(app.adminURL);
 page.setDefaultTimeout(6000);
 await page.waitForSelector('#network:not([hidden])');
 assert.equal(await page.isVisible('#qr'),false);
 assert.equal(await page.isVisible('#phoneSync'),false);
 assert.equal(await page.isDisabled('#phoneSync'),true);
 assert.equal(await page.inputValue('#domain'),'');
 await page.click('#proceed');await page.waitForSelector('#problem:not(:empty)');
 await page.evaluate(()=>{
   const data=new DataTransfer();
   data.setData('text/plain','https://relay.example.org:9443 PK1-'+'x'.repeat(43));
   document.getElementById('domain').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data}));
 });
 assert.equal(await page.inputValue('#domain'),'relay.example.org:9443');
 assert.equal(await page.inputValue('#invitation'),'PK1-'+'x'.repeat(43));
 for(const kind of ['tailscale','lan','relay']){
   await page.click('[data-kind='+kind+']');
   assert.equal(await page.isVisible('#adapter'),kind!=='relay');
 }
 await page.fill('#domain','');await page.fill('#invitation','');
 await page.waitForSelector('#list label');
 assert.equal(await page.locator('#list label').count(),5);
 assert.equal(await page.locator('input:checked').count(),1);
 await page.locator('#search').fill('模型');
 assert.equal(await page.locator('#list label').count(),1);
 await page.locator('#list label').first().click();
 await page.locator('#refresh').click();
 await page.waitForFunction(()=>document.getElementById('msg').textContent.includes('已保留'));
 assert.equal(await page.locator('input:checked').count(),1);
 const allow=page.waitForRequest('**/allow');
 await page.locator('#save').click();await page.waitForFunction(()=>document.getElementById('msg').textContent.includes('已保存'));
 assert.ok((await allow).postDataJSON().revision);
 await page.locator('#search').fill('');
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.getElementById('msg').textContent==='');
 assert.equal(await page.locator('input:checked').count(),2);
 assert.equal(errors,0);
 await page.screenshot({path:'build/manager-sample.png',fullPage:true});
 await page.setViewportSize({width:390,height:820});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('PASS private manager, enrollment form, no pre-activation QR, selection, search, save, refresh and narrow window.');
}finally{if(browser)await browser.close();app.close()}
