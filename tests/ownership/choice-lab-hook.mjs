// Synthetic lab only. No endpoint, configuration or device key is installed.
import {connect} from 'node:net';
import {basename,dirname} from 'node:path';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

const lab=process.env.POCKET_CHOICE_LAB, home=process.env.CODEX_HOME||'';
async function run(){
  if(!/^[a-f0-9]{48}$/.test(lab||'')||!/^PocketOwnerLab-\w+$/.test(basename(dirname(home))))return;
  const d=JSON.parse(readFileSync(0,'utf8')),questions=d.tool_input?.questions;
  if(d.tool_name!=='request_user_input_async'||!['PreToolUse','PostToolUse'].includes(d.hook_event_name))return;
  if(questions?.length!==1||questions[0].isSecret)return;
  const {title,options}=questions[0];
  if(typeof title!=='string'||!title.trim()||title.length>1024||!Array.isArray(options)||
     options.length<2||options.length>8||new Set(options).size!==options.length||
     !options.every(s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=256))return;
  const stream=connect('\\\\.\\pipe\\pocket-choice-'+lab);
  stream.on('error',()=>{});
  const timer=setTimeout(()=>stream.destroy(),6500);
  try{
    const lines=createInterface({input:stream});
    stream.write(JSON.stringify({event:d.hook_event_name,id:d.session_id,turn:d.turn_id,
      call:d.tool_use_id,questions:[{title,options}]})+'\n');
    for await(const row of lines){
      const r=JSON.parse(row);
      if(r.call!==d.tool_use_id||r.turn!==d.turn_id||r.id!==d.session_id||
         !Number.isInteger(r.index)||r.index<1||r.index>options.length)return;
      // Never elevate phone-provided text, labels or titles to hook instructions.
      const result='Pocket choice '+r.index+' of '+options.length+' for this question only. No action or permission is authorized.';
      if(d.hook_event_name==='PreToolUse'){
        return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',
          permissionDecisionReason:'Duplicate display suppressed. '+result}};
      }
      // Deliberately reproduce the double-answer race. Only the fixture checks this tag.
      return {hookSpecificOutput:{hookEventName:'PostToolUse',additionalContext:'SHARED_ANSWER (lab). '+result}};
    }
  }finally{clearTimeout(timer);stream.destroy()}
}
console.log(JSON.stringify(await run().catch(()=>null)??{}));
