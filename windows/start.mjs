// Private child of Codex Pocket.exe. stdin/stdout are anonymous pipes.
import {start,identity} from './bridge.mjs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {installed} from './ask.mjs';
import {createInterface} from 'node:readline';
if(process.argv[2]!=='--tray'||process.stdin.isTTY||process.stdout.isTTY)process.exit(64);
const send=obj=>process.stdout.write(JSON.stringify(obj)+'\n');
let app,closing=false,busy=false,lastStatus='',timer;
function stop(){
  if(closing)return;
  closing=true;
  clearTimeout(timer);
  app?.close();
  setTimeout(()=>process.exit(0),1150);
}
async function tick(){
  if(closing||busy)return;
  busy=true;
  try{
    if(!app){
      const dir=join(process.env.LOCALAPPDATA,'CodexPocket1');
      const folder=installed(process.env.CODEX_HOME||join(homedir(),'.codex'));
      app=await start({cloud:true,configurable:true,store:join(dir,'devices.json'),keys:identity(dir),assistant:{folder}});
      if(closing){app.close();return}
    }
    const info=app.status();
    const status=JSON.stringify(info);
    if(status!==lastStatus){
      send({type:'ready',url:app.adminURL,...info});lastStatus=status;
    }else send({type:'alive'});
  }catch(e){
    send({type:e.code==='EADDRINUSE'?'occupied':'error'});
    stop();
  }finally{
    busy=false;
    if(!closing)timer=setTimeout(tick,ipInterval());
  }
}
function ipInterval(){return 3000}
const lines=createInterface({input:process.stdin});
lines.on('line',msg=>{
  if(msg==='stop')stop();
  if(msg==='check'&&!busy){clearTimeout(timer);tick()}
});
lines.on('close',stop);
process.on('SIGTERM',stop);
process.on('SIGINT',stop);
process.stdout.on('error',stop);
tick();
