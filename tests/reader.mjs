import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright-core');
const browser=await chromium.launch({executablePath:process.env.PROGRAMFILES+'\\Google\\Chrome\\Application\\chrome.exe',headless:true});
import assert from 'node:assert/strict';
import path from 'node:path';
const assets=path.resolve('app/src/main/assets/reader');
try{
const page=await browser.newPage({viewport:{width:382,height:910},isMobile:true,deviceScaleFactor:2});
const errors=[],external=[];
page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*',r=>{
 const u=new URL(r.request().url());
 if(u.origin!=='https://pocket.invalid'){external.push(u.host);return r.abort()}
 return r.fulfill({path:path.join(assets,u.pathname)});
});
await page.goto('https://pocket.invalid/index.html');
const render=async(messages,older=false,night=false)=>page.evaluate(data=>window.renderPocket(data),Buffer.from(JSON.stringify({messages,older,night,more:false})).toString('base64'));
const stamps=await page.evaluate(()=>{
 const d=new Date();d.setHours(18,31,0,0);
 return [0,1,2,3].map(n=>d.getTime()+n*60000);
});
const timed=[
 {id:'a',role:'user',time:stamps[0],text:'刚结束的两轮训练，哪一组值得继续？'},
 {id:'b',role:'progress',time:stamps[1],text:'我先检查两组实验的训练轮次和评分口径。'},
 {id:'c',role:'progress',time:stamps[2],text:'两组都完成了 150 轮，正在对照小目标的检测结果。'},
 {id:'d',role:'assistant',time:stamps[3],text:'建议保留 **实验 B**。它在小目标上的表现更好，推理耗时只增加了 0.2 ms。'}
];
for(const night of [false,true]){
 await page.setViewportSize({width:night?320:362,height:650});
 await render(timed,false,night);
 assert.deepEqual(await page.locator('article time:visible').allTextContents(),['18:31','18:32','18:33','18:34']);
 assert.equal(await page.locator('article button.more:visible').count(),1);
 assert(await page.locator('.user').evaluate(el=>el.querySelector('time').getBoundingClientRect().top>=el.querySelector('section').getBoundingClientRect().bottom));
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:'build/timestamps-'+(night?'night':'day')+'.png'});
}
await render([{...timed[0],time:0},{...timed[1],time:null},{...timed[2],time:-1},{...timed[3],time:'oops'}]);
assert.equal(await page.locator('article time').count(),0);
assert.equal(await page.locator('.progress header:visible,.user header:visible').count(),0);
await render([{...timed[0],time:await page.evaluate(()=>new Date(2001,1,3,7,5).getTime())}]);
assert.equal(await page.locator('.user time').textContent(),'2月3日 07:05');
await page.setViewportSize({width:382,height:910});
const sample=[
 {id:'1',role:'user',text:'对比这两次训练，哪个模型值得继续？',images:['a'.repeat(64)]},
 {id:'2',role:'assistant',text:[
 '## 小目标检测结果','优先保留 **实验 B**。它在小目标上的 AP 提升了 `1.8` 个点，推理时间只增加 0.2 ms。','',
 '| 实验 | AP | APₛ | 耗时 |','| --- | ---: | ---: | ---: |','| A 基线 | 42.1 | 25.6 | 6.2 ms |','| **B 改进** | **43.0** | **27.4** | 6.4 ms |','',
 '> 这只是示例数据。正式比较时，请固定验证集和输入尺寸。','',
 '### 下一步','1. 用相同的随机种子重新验证。','2. 记录每轮结果，比较 $F_1$ 分数。','',
 '$$F_1 = \\frac{2 P R}{P + R}$$','',
 '```python','from ultralytics import YOLO','','model = YOLO("best.pt")','print(model.val(imgsz=640).box.map)','```'].join('\n')}
];
await render([{id:'img',role:'assistant',text:'![曲线](D:/files/abc/out/curve.png) [文档](D:/files/abc/out/test.md)'}]);
assert.deepEqual(await page.evaluate(()=>window.previewTargets()),['D:/files/abc/out/curve.png']);
assert.equal(await page.locator('.attachment').count(),2);
await page.evaluate(()=>window.previewFile('D:/files/abc/out/curve.png','YQ=='));
assert.equal(await page.locator('.attachment img').count(),1);
await render(sample);
await page.evaluate(()=>document.fonts.ready);

await page.locator('.katex-display').screenshot({path:'build/formula.png'});await page.screenshot({path:'build/markdown-preview.png',fullPage:true});
for(const sel of ['.katex-display','.formula.inline','h2','blockquote','.hljs-keyword','table','.photo'])assert.equal(await page.locator(sel).count()>0,true,sel);
await render(sample,false,true);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'build/reader-night.png',fullPage:true});
await page.locator('.expand').click();assert(await page.locator('#large').isVisible());await page.locator('#large button').click();
assert(!(await page.locator('#large').isVisible()));assert(await page.evaluate(()=>window.focusPocket('1')));
assert.equal((await page.evaluate(()=>window.positionPocket())).id,'1');await render(sample);
await page.locator('[data-code]').click();assert.match(await page.evaluate(()=>window.pocketCopy),/model.val/);
const special={id:'3',role:'progress',text:'<img src="https://xyz.test/a.png" onerror=alert(1) /> ![demo](https://attacker.example/x) [a](javascript:alert(1)) [path](D:/work/doc.md) [a](https://example.org)\n\n\\(x^2\\) 价格 $12 和 $18。\n\n|A|B|\n|---|---|\n|'+('abcd'.repeat(200))+'|正常|'};
await render([...sample,special]);await page.setViewportSize({width:320,height:680});
assert.equal(await page.locator('img,iframe,a[href^=javascript]').count(),0);assert.equal(await page.locator('.progress .katex').count(),1);
assert.equal(await page.locator('.path').count(),1);
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await page.evaluate(()=>window.scrollTo(0,200));await page.waitForTimeout(70);
const position=()=>page.locator('.user').evaluate(t=>t.getBoundingClientRect().top);
const top=await position();
await render([{id:'0',role:'assistant',text:'更早的内容'},...sample,special],true);assert(Math.abs(await position()-top)<2);
await render([{...special,text:'更新'},...sample]);assert.equal(await page.locator('article').count(),3);
await page.route('**/markdown-it.umd.min.js',r=>r.abort());
await page.reload();
await render(sample);assert.equal(await page.locator('.photo').count(),1);assert.match(await page.locator('.assistant').textContent(),/## 小目标/);
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
console.log('Reader OK: math, code, links, table, copy, images, isolation, history anchor.');
}finally{await browser.close()}
