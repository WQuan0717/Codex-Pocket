import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
export async function server({home,env:baseEnv,cwd,opts=[],args,notify=()=>{}}={}){
 const env={...(baseEnv||process.env)};
 for(const key of Object.keys(env)) if(key.startsWith('CODEX_')&&key!=='CODEX_HOME')delete env[key];
 if(home)env.CODEX_HOME=home;
 const cp=spawn('codex.exe',args||['app-server','--stdio',...opts],{env,cwd,windowsHide:true,stdio:'pipe'});
 let seq=0;const calls=new Map();
 const send=obj=>cp.stdin.write(JSON.stringify(obj)+'\n');
 function req(method,params={},timeout=14000){
  const id=++seq;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{calls.delete(id);reject(Error('Timeout '+method))},timeout);
   calls.set(id,msg=>{clearTimeout(timer);if(msg.error){const err=Error(method+' failed '+msg.error.code);err.details=msg.error.message;err.code=msg.error.code;reject(err)}else resolve(msg.result)});
   send({id,method,params});
  })
 }
 cp.stderr.resume();cp.stdin.on('error',()=>{});
 cp.on('exit',()=>{for(const f of calls.values())f({error:{code:'exited'}});calls.clear()});
 createInterface({input:cp.stdout}).on('line',line=>{
  let msg;try{msg=JSON.parse(line)}catch{return}
  if(msg.method){
   if(msg.id!=null)send({id:msg.id,error:{code:-32601,message:'Test client does not approve actions'}});
   else notify(msg);
  }else if(calls.has(msg.id)){calls.get(msg.id)(msg);calls.delete(msg.id)}
 });
 const close=()=>{cp.stdin.end();setTimeout(()=>{if(cp.exitCode===null)cp.kill()},1800).unref()};
 try{await req('initialize',{clientInfo:{name:'garden_codex_probe',title:'Garden Codex test',version:'0.0.1'},capabilities:{experimentalApi:true}});send({method:'initialized'})}catch(e){close();throw e}
 return {req,close,pid:cp.pid};
}
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
