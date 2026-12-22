import {createHash} from 'node:crypto';

const open='<send_user_message_question_reply>',close='</send_user_message_question_reply>';
const valid=(s,n)=>typeof s==='string'&&s.length<=n&&s.trim().length>0&&!s.includes('\0');
const kind='request_user_input_async';
const keyFor=(call,i)=>JSON.stringify([kind,call,i]);
const textOf=input=>Array.isArray(input)?input.filter(x=>x.type==='text').map(x=>x.text).join('\n'):'';

// Only interpret a complete, structurally valid user reply. Ignore examples in prose.
export function answersIn(text){
 if(typeof text!=='string'||text.length>120000)return;
 const s=text.trim();
 if(!s.startsWith(open)||!s.endsWith(close))return;
 try{
   const rows=JSON.parse(s.slice(open.length,-close.length));
   if(!Array.isArray(rows)||!rows.length||rows.length>24)return;
   for(const row of rows){
     if(!valid(row.question,8000)||!valid(row.answer,24000))return;
     const [type,call,i]=JSON.parse(row.questionItemId);
     if(type!==kind||!valid(call,512)||!Number.isSafeInteger(i)||i<0||row.questionItemId!==keyFor(call,i))return;
   }
   return rows;
 }catch{return}
}
export const readable=text=>answersIn(text)?.map(x=>'问 · '+x.question+'\n\n答 · '+x.answer).join('\n\n')||text;
export const queuedAnswer=q=>answersIn(textOf(q.input));

// Inspect only the latest turn. A later ordinary user message supersedes old cards.
// Bind all remaining questions in the current exchange to one versioned form.
export function questionCard(thread,turn,queue=[]){
 const items=turn?.items;
 if(!turn?.id||!Array.isArray(items)||turn.status==='failed'||(turn.status==='interrupted'&&(turn.completedAt||turn.durationMs)))return;
 const answered=new Set(),groups=[];
 for(const q of queue)for(const row of queuedAnswer(q)||[])answered.add(row.questionItemId);
 for(let j=items.length-1;j>=0;j--){
   const item=items[j];
   if(item.type==='userMessage'){
     const rows=answersIn(textOf(item.content));
     if(!rows)break;
     for(const row of rows)answered.add(row.questionItemId);
     continue;
   }
   if(item.type!=='agentMessage'||item.delivery!=='async'||!item.questions?.length)continue;
   if(!valid(item.id,512)||!Array.isArray(item.questions)||item.questions.length>12)return;
   const group=[];
   for(const [i,q] of item.questions.entries()){
     const id=keyFor(item.id,i);
     if(answered.has(id))continue;
     if(!q||q.isSecret||!valid(q.title,4000)||q.options!=null&&(!Array.isArray(q.options)||q.options.length>24||q.options.some(x=>!valid(x,2000))))return;
     group.push({id,question:q.title,options:(q.options||[]).map(label=>({label}))});
   }
   if(group.length)groups.unshift(group);
 }
 const questions=groups.flat();
 if(!questions.length||questions.length>12||new Set(questions.map(x=>x.id)).size!==questions.length||JSON.stringify(questions).length>32000)return;
 const key=createHash('sha256').update(JSON.stringify([thread,turn.id,questions])).digest('hex');
 return {key,kind:'question',turn:turn.id,questions,canAccept:true,async:true};
}

// Neither question text nor target call ids are accepted from the phone.
export function encodeReply(card,answers){
 if(!answers||typeof answers!=='object'||Array.isArray(answers)||Object.keys(answers).length!==card.questions.length)return;
 const rows=[];
 for(const {id,question} of card.questions){
   if(!Object.hasOwn(answers,id)||!valid(answers[id],4000))return;
   rows.push({questionItemId:id,question,answer:answers[id].trim()});
 }
 const json=JSON.stringify(rows).replaceAll('<','\\u003c').replaceAll('>','\\u003e');
 if(Buffer.byteLength(json)>44000)return;
 return open+'\n'+json+'\n'+close;
}
