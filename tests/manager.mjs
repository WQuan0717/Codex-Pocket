import {start,identity} from '../windows/bridge.mjs';
import {mkdtempSync} from 'node:fs';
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
const app=await start({cloud:true,keys:identity(mkdtempSync('build/manager-')),codex:{list:()=>fake,close(){}},initial:[fake[0].id]});
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.PROGRAMFILES+'\\Google\\Chrome\\Application\\chrome.exe',headless:true});
 const page=await browser.newPage({viewport:{width:1130,height:830}});
 let errors=0;page.on('pageerror',()=>errors++);
 const u=new URL(app.adminURL);
 const bad=await fetch(u.origin+'/catalog',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
 assert.equal(bad.status,401);
 await page.goto(app.adminURL);
 await page.waitForSelector('#join:not([hidden])');
 assert.equal(await page.isVisible('#qr'),false);
 await page.fill('#code','invalid');
 await page.click('#activate');
 await page.waitForSelector('#err:not(:empty)');
 await page.fill('#code','');
 await page.evaluate(()=>{document.querySelector('#err').textContent=''});
 await page.waitForSelector('#list label');
 assert.equal(await page.locator('#list label').count(),5);
 assert.equal(await page.locator('input:checked').count(),1);
 await page.locator('#search').fill('模型');
 assert.equal(await page.locator('#list label').count(),1);
 await page.locator('#list label').first().click();
 await page.locator('#refresh').click();
 await page.waitForFunction(()=>document.getElementById('msg').textContent.includes('已保留'));
 assert.equal(await page.locator('input:checked').count(),1);
 await page.locator('#save').click();await page.waitForFunction(()=>document.getElementById('msg').textContent.includes('已保存'));
 await page.locator('#search').fill('');
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.getElementById('msg').textContent==='');
 assert.equal(await page.locator('input:checked').count(),2);
 assert.equal(errors,0);
 await page.screenshot({path:'build/manager-sample.png'});
 await page.setViewportSize({width:390,height:820});
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 console.log('PASS private manager, enrollment form, no pre-activation QR, selection, search, save, refresh and narrow window.');
}finally{if(browser)await browser.close();app.close()}
