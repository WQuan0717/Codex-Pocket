import {randomUUID,createHash} from 'node:crypto';
import {uuid} from './codex.mjs';
import {reject} from './operations.mjs';

// Only the loopback manager can issue a grant. The binding is stored alongside
// the pairing, and is never included in either the manager or the phone response.
export function syncSelection({state,codex,seats,persist,select}){
 const binding=()=>createHash('sha256').update('phone-sync\0'+state.client).digest('hex');
 const enabled=()=>!!state.client&&state.phoneSyncFor===binding();
 let pairing=state.client?randomUUID():'', revision=randomUUID(), generation=0;
 const views=new Map();
 function changed(){
   revision=randomUUID();
   views.clear();
 }
 function paired(){
   pairing=state.client?randomUUID():'';
   delete state.phoneSyncFor;
   generation++;changed();
 }
 function grant(b){
   if(!state.client||b.pairing!==pairing)reject(409);
   if(typeof b.enabled!=='boolean')reject();
   if(enabled()!==b.enabled){
     const old=state.phoneSyncFor;
     if(b.enabled)state.phoneSyncFor=binding();else delete state.phoneSyncFor;
     try{persist()}catch(e){state.phoneSyncFor=old;throw e}
     generation++;views.clear();
   }
   return {phoneSync:enabled(),revision};
 }
 const locked=id=>seats.mode(id)!=='desktop'||seats.busy(id);
 const list=()=>codex.list({metadataOnly:true});
 async function phone(route,b,checkPhone,epoch){
   const guard=()=>{
     checkPhone();
     if(!enabled())reject(403);
     if(epoch!==generation)reject(409);
   };
   guard();
   if(route==='/sync-catalog'){
     const rows=await list();
     guard();
     const visible=new Map();
     for(const t of rows){
       if(!uuid.test(t.id))continue;
       visible.set(t.id,{id:t.id,project:t.project,title:t.title,updated:t.updated,
         ...(state.ids.includes(t.id)&&locked(t.id)?{locked:true}:{})});
     }
     // Pin the actual list seen by this editor. A stale selection can never
     // overwrite a change from another editor or silently add a guessed ID.
     const ticket=randomUUID();
     if(views.size>=4)views.delete(views.keys().next().value);
     views.set(ticket,{until:Date.now()+15*60000,ids:new Set(visible.keys())});
     return {rows:[...visible.values()],ids:state.ids,revision:ticket};
   }
   const validate=()=>{
     guard();
     const view=views.get(b.revision);
     if(!view||view.until<=Date.now())reject(409);
     return view;
   };
   const view=validate();
   if(route==='/sync-status')return {current:true};
   if(route!=='/sync-save')reject(404);
   const ids=b.ids;
   if(!Array.isArray(ids)||ids.length>24||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!uuid.test(id)))reject();
   const additions=ids.filter(id=>!state.ids.includes(id));
   if(additions.some(id=>!view.ids.has(id)))reject(403);
   // The account or archive status may have changed while choosing threads.
   // Existing selections outside the recent catalog may always be retained.
   const current=new Set((await list()).map(t=>t.id));
   validate();
   if(additions.some(id=>!current.has(id))||state.ids.some(id=>!ids.includes(id)&&locked(id)))reject(409);
   select(ids);
   views.delete(b.revision);
   return {ids:state.ids,count:state.ids.length};
 }
 return {status:()=>({phoneSync:enabled(),pairing,revision}),generation:()=>generation,
   grant,changed,paired,phone};
}
