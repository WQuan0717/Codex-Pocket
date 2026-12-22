// Reproducible, network-only build step. No package scripts are executed.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const packages=[
['markdown-it','15.2.0','VNZbudCJJe79woBxhGjMtsUuJ3tyh+G7hG0HQRv5QpXx0CgoprqUuGsgeFPF5SjDe1IREN5OchFqx9YWVLk3NQ=='],
['katex','0.19.1','jG8uKntjSEcm2EpQOh0XturpPuuC9r3Sq5HLHdsFdWZT27E672SF19QEi+of0/YeOy15lDgRhKvr5614uRrEfA=='],
['@highlightjs/cdn-assets','11.13.0','MLjGCvvXhQmBPuCFA0UWl7FGwL8mAsHASG6XJ2PdEq2ZGy/bVwEZRejnUIWzvfbtxUFR0ULNYU0jaw6pHjYJPg==']
];
const dest='app/src/main/assets/reader';
fs.mkdirSync(dest+'/fonts',{recursive:true});
for(const [name,version,sha] of packages){
 const stem=name.split('/').pop();
 const tgz='build/'+stem+'-'+version+'.tgz';
 if(!fs.existsSync(tgz)){
  const res=await fetch('https://registry.npmjs.org/'+name+'/-/'+stem+'-'+version+'.tgz',{redirect:'error',signal:AbortSignal.timeout(30000)});
  assert(res.ok);fs.writeFileSync(tgz,Buffer.from(await res.arrayBuffer()));
 }
 assert.equal(createHash('sha512').update(fs.readFileSync(tgz)).digest('base64'),sha);
 const entries=execFileSync('tar.exe',['-tf',tgz],{encoding:'utf8',windowsHide:true}).split(/\r?\n/);
 let count=0;
 for(const item of entries){
    const base=path.posix.basename(item);
    if(!/^package\/(dist\/(browser\/markdown-it\.umd\.min\.js|katex\.min\.(css|js)|fonts\/KaTeX_[A-Za-z0-9-]+\.woff2)|highlight\.min\.js|LICENSE(?:\.txt|\.md)?)$/i.test(item))continue;
    const filename=/^license/i.test(base)?stem+'-LICENSE.txt':item.includes('/fonts/')?'fonts/'+base:base;
    fs.writeFileSync(dest+'/'+filename,execFileSync('tar.exe',['-xOf',tgz,item],{windowsHide:true,maxBuffer:3000000}));
    count++;
 }
 console.log(name,version,'verified, copied',count,entries.filter(v=>/package\/(licen[^/]*|dist\/markdown-it.*min\.js)$/i.test(v)));
}
