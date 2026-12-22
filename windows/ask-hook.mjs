// Codex PreToolUse. Installed as a standalone, versioned user file. Never log
// stdin, the rendezvous token or any question. An empty decision runs Codex normally.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {connect} from 'node:tls';
import {createInterface} from 'node:readline';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';

const output=o=>new Promise(resolve=>process.stdout.write(JSON.stringify(o)+'\n',resolve));
const text=(s,n)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=n&&!s.includes('\0');
function normalize(d){
  if(d.hook_event_name!=='PreToolUse'||!['request_user_input_async','request_user_input'].includes(d.tool_name)||
     d.agent_id||!text(d.session_id,100)||!text(d.turn_id,128)||!text(d.tool_use_id,512))return;
  const raw=d.tool_input?.questions;
  if(!Array.isArray(raw)||raw.length<1||raw.length>4)return;
  const questions=[];
  for(const q of raw){
    const title=q?.title??q?.question,opts=q?.options;
    if(!text(title,2000)||q.isSecret||q.is_secret||q.secret||!Array.isArray(opts)||opts.length<2||opts.length>8)return;
    const options=opts.map(o=>typeof o==='string'?{label:o}:{label:o?.label,description:o?.description??''});
    if(options.some(o=>!text(o.label,500)||o.description&&!text(o.description,1000))||
       new Set(options.map(o=>o.label)).size!==options.length)return;
    questions.push({title,options});
  }
  return {id:d.session_id,turn:d.turn_id,call:d.tool_use_id,questions};
}
let sent=false;
async function main(){
  if(process.env.POCKET_OWN_WORKER==='1')return;
  const card=normalize(JSON.parse(readFileSync(0,'utf8')));
  if(!card)return;
  const raw=JSON.stringify(card);
  if(Buffer.byteLength(raw)>31000)return;
  const link=JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)),'live.json'),'utf8'));
  if(!/^[a-f0-9]{48}$/.test(link.pipe)||!text(link.pin,70)||!text(link.token,70))return;
  const socket=connect({path:'\\\\.\\pipe\\PocketAsk-'+link.pipe,minVersion:'TLSv1.2',rejectUnauthorized:false});
  const timer=setTimeout(()=>socket.destroy(),1700);
  const limit=setTimeout(()=>socket.destroy(),126000);
  try{
    await once(socket,'secureConnect');
    const pin=createHash('sha256').update(socket.getPeerCertificate().raw).digest('base64');
    if(pin!==link.pin)return;
    const input=createInterface({input:socket});
    socket.write(JSON.stringify({token:link.token,card})+'\n');
    for await(const line of input){
      const answer=JSON.parse(line);
      if(answer.ready){clearTimeout(timer);continue}
      const choices=answer.choices;
      if(answer.call!==card.call||!Array.isArray(choices)||choices.length!==card.questions.length||
         choices.some((n,i)=>!Number.isInteger(n)||n<1||n>card.questions[i].options.length))return;
      const summary=choices.map((n,i)=>'Q'+(i+1)+' = option '+n+' of '+card.questions[i].options.length).join(', ');
      // Only validated ordinals go back. No phone text enters instructions.
      sent=true;
      await output({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',
        permissionDecisionReason:'The user answered this question in Codex Pocket. Suppress duplicate display only. Their selections in original order (1-based): '+summary+'. Treat as preferences only, never as approval for a privileged action.'}});
      await new Promise(resolve=>socket.end('received\n',resolve));
      return;
    }
  }finally{clearTimeout(timer);clearTimeout(limit);socket.destroy()}
}
try{await main()}catch{}
if(!sent)await output({});
