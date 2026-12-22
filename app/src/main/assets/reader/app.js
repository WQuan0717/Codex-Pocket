'use strict';
(() => {
const $=sel=>document.querySelector(sel), main=$('main'), earlier=$('#earlier'), down=$('#down');
const node=(type,text)=>{const e=document.createElement(type);if(text!==undefined)e.textContent=text;return e};
const cmd=path=>{location.href='pocket://'+path};
function copy(text){window.pocketCopy=text;cmd('copy')}
let md;
try{
md=window.markdownit({html:false,linkify:true,breaks:true,maxNesting:30});
const escape=md.utils.escapeHtml;
md.renderer.rules.image=(t,i)=>{
  let path=t[i].attrGet('src')||'';
  try{path=decodeURIComponent(path)}catch(_){}
  const label=escape(t[i].content||'图片');
  if(/^(?:[a-z]:[\\/]|\/(?!\/)|\.{1,2}\/)/i.test(path)&&/\.(png|jpe?g|webp)$/i.test(path))
    return '<button class="path attachment" data-path="'+escape(path)+'">查看图片 · '+label+'</button>';
  return '<span>［'+label+'］</span>';
};
md.renderer.rules.link_open=(ts,i)=>{
  const token=ts[i],href=token.attrGet('href')||'';
  if(/^https?:\/\//i.test(href))return '<a href="'+escape(href)+'">';
  let path=href;
  try{path=decodeURIComponent(href)}catch(_){}
  return '<a href="#" role="button" class="path" data-path="'+escape(path)+'" title="打开文件">';
};
md.renderer.rules.link_close=()=>'</a>';
md.renderer.rules.table_open=()=>'<div class="table"><table>';
md.renderer.rules.table_close=()=>'</table></div>';
md.renderer.rules.fence=(ts,i)=>{
  const raw=ts[i].content, lang=ts[i].info.trim().split(/\s/)[0].slice(0,32);
  let body=escape(raw);
  try{
    if(raw.length<12000&&lang&&window.hljs&&hljs.getLanguage(lang))
       body=hljs.highlight(raw,{language:lang,ignoreIllegals:true}).value;
  }catch(_){}
  return '<figure><figcaption>'+escape(lang||'代码')+'<button data-code>复制代码</button></figcaption><pre><code>'+body+'</code></pre></figure>';
};
md.inline.ruler.before('escape','formula',(state,silent)=>{
  const s=state.src, start=state.pos;
  const first=s.slice(start,start+2);
  const open=first==='\\('||first==='\\['||first==='$$'?first:(s[start]==='$'?'$':'');
  if(!open)return false;
  const a=start+open.length,close=open==='\\('? '\\)':open==='\\['?'\\]':open;
  if(open==='$'&&/\s/.test(s[a]))return false;
  let b=s.indexOf(close,a);
  while(b>=a&&s[b-1]==='\\')b=s.indexOf(close,b+close.length);
  if(b<=a||b+close.length>state.posMax||b-a>2800)return false;
  const source=s.slice(a,b);
  if(open==='$'&&(/\s$/.test(source)||source.includes('\n')||/\d/.test(s[b+1])))return false;
  if(!silent){const token=state.push('formula','math',0);token.content=source;token.block=open==='$$'||open==='\\[';}
  state.pos=b+close.length;return true;
});
md.renderer.rules.formula=(ts,i)=>{
  const t=ts[i];
  try{
    const html=katex.renderToString(t.content,{displayMode:t.block,trust:false,output:'html',maxExpand:300,maxSize:12,throwOnError:true,strict:'ignore'});
    return t.block?html:'<span class="formula inline">'+html+'</span>';
  }catch(_){return '<code>'+escape(t.content)+'</code>'}
};
}catch(_){md=null;} // Older WebViews still have the plain text and image controls.
const cached=new Map();
const menu=m=>cmd('menu/'+encodeURIComponent(m.id));
let hold;
const pop=node('aside');pop.id='large';pop.hidden=true;document.body.append(pop);
function expand(box){
  const row=node('div'),exit=node('button','收起表格 ×');
  const scroll=node('div');scroll.className='sheet';scroll.append(box.querySelector('table').cloneNode(true));
  exit.onclick=()=>{pop.hidden=true;document.body.classList.remove('overlay');pop.textContent='';cmd('narrow')};
  row.append(exit);pop.textContent='';pop.append(row,scroll);pop.hidden=false;
  document.body.classList.add('overlay');window.closeSheet=exit.onclick;cmd('wide');
}
window.positionPocket=()=>{
  const els=[...main.children];
  const target=els.find(el=>el.getBoundingClientRect().bottom>18);
  return target&&target._message?{id:target._message.id,page:target._message.page||'',offset:Math.round(target.getBoundingClientRect().top),bottom:distance()<50,last:els[els.length-1]._message.id}:null;
};
window.focusPocket=(id,off=0)=>{
  const entry=cached.get(id);if(!entry)return false;
  const el=entry.el;
  scrollBy(0,el.getBoundingClientRect().top-off);update();return true;
};
function message(m){
  const key=JSON.stringify(m), previous=cached.get(m.id);
  if(previous&&previous.key===key)return previous.el;
  if(previous)previous.el.remove();
  const el=node('article'), hdr=node('header'), content=node('section');
  el.className=m.role==='user'?'user':m.role==='progress'?'progress':'assistant';
  const reply=el.className==='assistant', progress=el.className==='progress';
  if(reply)hdr.append(node('b','Codex'));
  const d=new Date(m.time);
  if(Number.isFinite(m.time)&&m.time>0&&Number.isFinite(d.getTime())){
    const today=new Date(),pad=n=>('0'+n).slice(-2);
    const date=today.toDateString()===d.toDateString()?'':(d.getMonth()+1)+'月'+d.getDate()+'日 ';
    const stamp=node('time',date+pad(d.getHours())+':'+pad(d.getMinutes()));
    stamp.dateTime=d.toISOString();
    if(progress)hdr.append(node('b','进度'));
    hdr.append(stamp);
  }
  if(m.text){

    try{if(!md)throw Error();content.innerHTML=md.render(m.text)}
    catch(_){content.textContent=m.text;content.style.whiteSpace='pre-wrap'}
  }
  if(m.images&&m.images.length){
    const photos=node('div');
    m.images.forEach((ref,i)=>{
      if(!/^[a-f0-9]{64}$/.test(ref))return;
      const b=node('button');b.className='photo';
      b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="2"/><path d="m4 18 5-5 3 3 4-5 5 6"/></svg>';
      b.append(m.images.length===1?'查看图片':'图片 '+(i+1));b.onclick=()=>cmd('image/'+ref);
      photos.append(b);
    });
    content.prepend(photos);
  }
  for(const a of content.querySelectorAll('a.path')){
    const path=a.dataset.path;
    if(/\.(png|jpe?g|webp|md|pdf|txt|csv|xlsx|docx|pptx|apk|zip|log)$/i.test(path)){
      a.classList.add('attachment');
      if(!a.textContent.trim())a.textContent=path.split(/[\\/]/).pop();
    }
  }
  el._message=m;
  for(const box of content.querySelectorAll('.table')){
    const big=node('button','展开表格');big.className='expand';big.onclick=()=>expand(box);box.after(big);
  }
  if(reply){
    const more=node('button','•••');more.className='more';more.setAttribute('aria-label','消息操作');more.onclick=()=>menu(m);hdr.append(more);
  }
  content.addEventListener('touchstart',e=>{
    clearTimeout(hold);
    if(e.touches.length===1&&!e.target.closest('a,button,pre,.table'))hold=setTimeout(()=>menu(m),520);
  },{passive:true});
  for(const ev of ['touchend','touchmove','touchcancel'])content.addEventListener(ev,()=>clearTimeout(hold),{passive:true});
  if(el.className==='user')el.append(content,hdr);else el.append(hdr,content);
  cached.set(m.id,{key,el});return el;
}
main.addEventListener('click',e=>{
  const code=e.target.closest('[data-code]'),path=e.target.closest('[data-path]');
  if(code)copy(code.closest('figure').querySelector('code').textContent);
  if(path){e.preventDefault();window.pocketPath=path.dataset.path;cmd('path')}
});
earlier.onclick=()=>cmd('earlier');
const height=()=>document.documentElement.scrollHeight;
const distance=()=>height()-innerHeight-scrollY;
let following=true;
function update(){following=distance()<85;down.hidden=distance()<230}
window.addEventListener('scroll',update,{passive:true});
window.scrollPocket=()=>{scrollTo(0,height());update()};
down.onclick=window.scrollPocket;
window.addEventListener('resize',()=>{if(following)window.scrollPocket();else update()});
// No external image requests. Only show a thumbnail supplied by the native reader
// for an exact link in the current shared outbox.
window.previewTargets=()=>Array.from(main.querySelectorAll('.assistant .attachment[data-path]'))
  .map(el=>el.dataset.path).filter(s=>s.length<1024&&/\.(png|jpe?g|webp)$/i.test(s)).slice(-3);
window.previewFile=(path,jpeg)=>{
  if(!/^[A-Za-z0-9+/]+=*$/.test(jpeg))return;
  for(const el of main.querySelectorAll('.assistant .attachment[data-path]')){
    if(el.dataset.path!==path||el.querySelector('img'))continue;
    const image=node('img');image.alt='';image.onload=()=>{if(following)window.scrollPocket();else update()};
    image.src='data:image/jpeg;base64,'+jpeg;
    el.classList.add('pictured');el.prepend(image);
  }
};
window.renderPocket=encoded=>{
  const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))));
  document.documentElement.classList.toggle('night',!!data.night);
  const y=scrollY, before=height(),stick=!cached.size||(!data.older&&following);
  earlier.hidden=!data.more;
  const ids=new Set(data.messages.map(m=>m.id));
  for(const [id,entry] of cached)if(!ids.has(id)){entry.el.remove();cached.delete(id)}
  const empty=main.querySelector('.empty');if(empty)empty.remove();
  if(!data.messages.length){const msg=node('div',data.notice||'会话还没有消息。');msg.className='empty';main.append(msg)}
  let prev=null;
  for(const m of data.messages){
    const article=message(m), current=prev?prev.nextElementSibling:main.firstElementChild;
    if(current!==article){
      main.insertBefore(article,prev?prev.nextElementSibling:main.firstElementChild)}
    prev=article;
  }
  const jumped=data.focus&&window.focusPocket(data.focus.id,data.focus.offset||0);
  if(jumped&&data.focus.flash){cached.get(data.focus.id).el.classList.add('flash')}
  if(jumped)update();
  else if(stick)window.scrollPocket();
  else scrollTo(0,y+(data.older?height()-before:0));
  update();
  if(!jumped&&stick&&document.fonts)document.fonts.ready.then(()=>{if(following)window.scrollPocket()});
};
})();
