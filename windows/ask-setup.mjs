// Explicit Windows user opt-in. Never start a turn or modify unrelated trust entries.
import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync,unlinkSync,lstatSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const digest=b=>createHash('sha256').update(b).digest('hex');
const hook=new URL('./ask-hook.mjs',import.meta.url);
const present=p=>existsSync(p)?readFileSync(p):null;
const same=(a,b)=>a===b||!!a&&!!b&&a.equals(b);
const matcher='^request_user_input(_async)?$';
function write(path,content,expected){
  if(!same(present(path),expected))throw Error('File changed during setup: '+path);
  if(content===null){if(expected)unlinkSync(path);return}
  const tmp=path+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,content,{flag:'wx',mode:0o600});
  renameSync(tmp,path);
}
function list(home,command,source){
  return new Promise((ok,fail)=>{
    const cp=spawn('codex.exe',['app-server','--stdio'],{cwd:home,windowsHide:true,
      env:{...process.env,CODEX_HOME:home},stdio:['pipe','pipe','ignore']});
    const send=m=>cp.stdin.write(JSON.stringify(m)+'\n');
    const deadline=setTimeout(()=>finish(null),15000);
    let done=false;
    function finish(r){
      if(done)return;
      done=true;clearTimeout(deadline);cp.stdin.end();
      setTimeout(()=>{if(cp.exitCode===null)cp.kill()},1800).unref();
      if(r)ok(r);else fail(Error('Cannot verify the exact Codex question hook'));
    }
    cp.on('error',()=>finish(null));cp.on('exit',()=>finish(null));cp.stdin.on('error',()=>finish(null));
    createInterface({input:cp.stdout}).on('line',raw=>{
      let r;try{r=JSON.parse(raw)}catch{return}
      if(r.id===1&&r.result){
        send({method:'initialized'});send({id:2,method:'hooks/list',params:{cwds:[home]}});
      }else if(r.id===2){
        const found=(r.result?.data?.[0]?.hooks||[]).filter(h=>h.source==='user'&&h.sourcePath===source&&
          h.command===command&&h.matcher===matcher&&h.eventName==='preToolUse'&&h.enabled&&!h.async);
        finish(found.length===1?found[0]:null);
      }
    });
    send({id:1,method:'initialize',params:{clientInfo:{name:'pocket_ask_setup',title:'Pocket questions',version:'1.2.0'},capabilities:{experimentalApi:true}}});
  });
}
export async function setup(mode,home=resolve(process.env.CODEX_HOME||join(homedir(),'.codex'))){
  if(!['--enable','--status','--disable'].includes(mode))throw Error('Select --enable, --disable or --status');
  const folder=join(home,'pocket-ask-v1'),script=join(folder,'ask-hook.mjs'),state=join(folder,'enabled.json');
  const hooks=join(home,'hooks.json'),config=join(home,'config.toml');
  const quoted=s=>"'"+s.replaceAll("'","''")+"'";
  const command='& '+quoted(process.execPath)+' '+quoted(script);
  const code=readFileSync(hook),sha=digest(code);
  if(!lstatSync(home).isDirectory())throw Error('No Codex user profile');
  for(const p of [folder,script,hooks,config,state])if(existsSync(p)&&lstatSync(p).isSymbolicLink())throw Error('Unexpected link: '+p);
  const record=present(state),info=record?JSON.parse(record):{};
  if(mode==='--status'||(info.active&&mode==='--enable')){
    if(!info.active)return {active:false};
    const h=await list(home,command,hooks);
    if(!same(code,present(script))||info.sha!==sha||h.currentHash!==info.hash||h.trustStatus!=='trusted')throw Error('Hook requires review');
    return {active:true,verified:true,folder};
  }
  if(mode==='--disable'){
    if(!info.active)return {active:false};
    if(!/^backup-[0-9a-f-]{36}$/.test(info.backup))throw Error('Invalid backup');
    const dir=join(folder,info.backup),files=[hooks,config],before=files.map(present);
    if(!before.every((v,i)=>v&&digest(v)===info.after[i]))throw Error('Settings changed since setup. Preserve new edits and disable the Pocket entry in /hooks.');
    const original=['hooks.json','config.toml'].map(n=>present(join(dir,n)));
    if(!original.every((v,i)=>(v?digest(v):null)===info.before[i]))throw Error('Check backup');
    write(hooks,original[0],before[0]);write(config,original[1],before[1]);
    write(state,Buffer.from('{"active":false}'),record);
    return {active:false};
  }
  if(present(script)&&!same(code,present(script)))throw Error('Local helper differs, review before updating');
  const oldHooks=present(hooks),oldConfig=present(config);
  const obj=oldHooks?JSON.parse(oldHooks.toString('utf8').replace(/^\uFEFF/,'')):{};
  obj.hooks??={};obj.hooks.PreToolUse??=[];
  if(!Array.isArray(obj.hooks.PreToolUse)||JSON.stringify(obj).includes('pocket-ask-v1'))throw Error('Review existing hook entries');
  obj.hooks.PreToolUse.push({matcher,hooks:[{type:'command',command,timeout:135}]});
  const updated=Buffer.from(JSON.stringify(obj,null,2)+'\n');
  const backup='backup-'+randomUUID(),dir=join(folder,backup);
  mkdirSync(dir,{recursive:true});
  if(oldConfig)writeFileSync(join(dir,'config.toml'),oldConfig,{flag:'wx',mode:0o600});
  if(oldHooks)writeFileSync(join(dir,'hooks.json'),oldHooks,{flag:'wx',mode:0o600});
  if(!present(script))write(script,code,null);
  let revised;
  write(hooks,updated,oldHooks);
  try{
    const h=await list(home,command,hooks);
    if(!/^sha256:[a-f0-9]{64}$/.test(h.currentHash)||h.trustStatus!=='untrusted'||!h.key.startsWith(hooks+':pre_tool_use:'))throw Error('Unexpected hook identity');
    const header='[hooks.state.'+JSON.stringify(h.key)+']';
    if(oldConfig?.includes(header))throw Error('Settings conflict');
    revised=Buffer.concat([oldConfig??Buffer.alloc(0),Buffer.from('\n'+header+'\ntrusted_hash = '+JSON.stringify(h.currentHash)+'\n')]);
    write(config,revised,oldConfig);
    const v=await list(home,command,hooks);
    if(v.currentHash!==h.currentHash||v.trustStatus!=='trusted'||!same(present(script),code))throw Error('Review failed');
    write(state,Buffer.from(JSON.stringify({active:true,sha,backup,hash:h.currentHash,
      before:[oldHooks,oldConfig].map(v=>v?digest(v):null),after:[digest(updated),digest(revised)]})),record);
    return {active:true,verified:true,folder,backup:dir};
  }catch(e){
    if(revised&&same(present(config),revised))write(config,oldConfig,revised);
    if(same(present(hooks),updated))write(hooks,oldHooks,updated);
    throw e;
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(await setup(process.argv[2]))}catch(e){console.error(e.message);process.exitCode=1}
}
