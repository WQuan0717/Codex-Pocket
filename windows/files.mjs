import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,mkdirSync,writeFileSync,readdirSync,openSync,closeSync,fstatSync,readSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {hash,reject} from './operations.mjs';
import {randomUUID} from 'node:crypto';
const types=/\.(png|jpe?g|webp|pdf|md|txt|csv|json|xlsx|docx|pptx|zip|log|svg|ipynb|tsv|py)$/i;
const limit=8*1024*1024;
// A packaged Windows process can map LOCALAPPDATA to its package LocalCache.
// Anchor in the resolved application directory. Never follow a link below it,
// even during directory creation. This is separate from thread authorization.
function area(root,id,part){
 if(!root||!/^[a-f0-9-]{36}$/i.test(id))reject(403);
 const base=lstatSync(root);
 if(!base.isDirectory()||base.isSymbolicLink())reject(503);
 let dir=realpathSync.native(resolve(root));
 for(const segment of ['files',id,part]){
   dir=join(dir,segment);
   try{mkdirSync(dir)}catch(e){if(e.code!=='EEXIST')throw e}
   const entry=lstatSync(dir);
   if(!entry.isDirectory()||entry.isSymbolicLink()||realpathSync.native(dir).toLowerCase()!==dir.toLowerCase())reject(503);
 }
 return dir;
}
// Only the verified Pocket release is eligible, and only if already published
// inside this exact conversation's out directory. No general APK upload route.
const releases=new Map([
 ['Codex-Pocket-0.4.0.apk','aa63ea6e50122531896462bcdf16e5e78bf3fb97b7d9791d0567b5da93cecd3d'],
 ['Codex-Pocket-0.5.0.apk','905cf3b6da9036440cc0514eabea107e3a8276c4f6431a029fd5e814ca13570e'],
 ['Codex-Pocket-0.5.1.apk','5555bd588bad5f47c71e71943033723467f7b299ecdfb24999f41b2b366ad316'],
 ['Codex-Pocket-0.5.2.apk','0552e1160670515bca6318a905aef2c1e6442d6d039ef8bd8c43b5856a9891a4'],
 ['Codex-Pocket-0.5.3.apk','47b2417578b809935ecd05912e393ca08ce9f565f4174d3352d237a8dbf0d7a7'],
 ['Codex-Pocket-0.5.4.apk','eb0d6a6989429cd239bbc4da24279d45ff00d06520d6d77c8cccbc4afa40b23d'],
 ['Codex-Pocket-0.6.0.apk','df6d55c487a68251138b0fad321b74e54f1420fb74663870370412a561145315'],
 ['Codex-Pocket-1.0.0.apk','61f07f279ebe06107b06e0463c27fc30292e188dae1415f904c26e360146fe40'],
 ['Codex-Pocket-1.0.0-Parallel.apk','67a2d07bbb6c2f1e95bcdbfc5c8fe16463e0a9b98eea24d0b5784461e6381c0f'],
 ['Codex-Pocket-1.1.0.apk','abbebdc8872d12ea29cde9df12495763f3022a1ea7b63d409472ce9bc6636f69'],
 ['Codex-Pocket-1.1.0-Parallel.apk','4dc846aebf8b7214fbeeba2f0524ddc9a41668c4a98a7a8aec184233fd62c08f'],
 ['Codex-Pocket-1.1.1-Parallel.apk','58fe2abb814e3335085e9a3f54abf02e790e307f6df6e7950ef6bc77761e0b37'],
 ['Codex-Pocket-1.3.0.apk','ca283bef54b145d937d5a948f86a2818030c5a41133f933bf92dc2d5fca51070'],
 ['Codex-Pocket-1.2.0.apk','ccc15589da28fe3cab796c77710652bd321b8e0c03cb44db40bd8302a7ece69c'],
 ['Codex-Pocket-1.1.1.apk','a79b4cf59124029cb83c1658ba397aefcb6ac3a659519cc4b995d95d527de806'],
 ['Codex-Pocket-1.0.1-Parallel.apk','4b26e05171821198ceb5b27701a09085c340476fafe2d6615114276f649bed83']
]);
function valid(name){return typeof name==='string'&&name.length<=135&&!/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name)&&!/^(\.|con\.|prn\.|aux\.|nul\.|com\d\.|lpt\d\.)/i.test(name)}
export function saveFile(root,id,file,shared=false){
 if(!file||!valid(file.name)||!(shared?types:/\.(pdf|txt|md)$/i).test(file.name)||typeof file.bytes!=='string'||file.bytes.length>11200000||!/^[A-Za-z0-9+/]+={0,2}$/.test(file.bytes))reject();
 const buf=Buffer.from(file.bytes,'base64');
 if(!buf.length||buf.length>limit)reject(413);
 if(!shared&&(/\.pdf$/i.test(file.name)?!buf.subarray(0,5).equals(Buffer.from('%PDF-')):buf.includes(0)))reject();
 const dir=area(root,id,shared?'out':'in');
 const path=join(dir,randomUUID().slice(0,12)+'-'+file.name);
 writeFileSync(path,buf,{flag:'wx',mode:0o600});
 return path;
}
const signature=(name,s)=>hash([name,s.size,s.mtimeMs,String(s.ino)]);
const eligible=s=>s.isFile()&&s.nlink===1&&s.size>0&&s.size<=64*1024*1024;
export function shelf(root,id,b){
 const dir=area(root,id,'out'),rows=[];
 for(const name of readdirSync(dir)){
   if(!valid(name)||(!types.test(name)&&!releases.has(name)))continue;
   const path=join(dir,name);
   let stat;try{stat=lstatSync(path);if(!eligible(stat)||realpathSync.native(path).toLowerCase()!==path.toLowerCase())continue}catch{continue}
   const ref=signature(name,stat);
   const release=releases.get(name);
   if(release){
     if(stat.size>limit)continue;
     const fd=openSync(path,'r');
     try{
       const file=fstatSync(fd);
       if(!eligible(file)||signature(name,file)!==ref)continue;
       const bytes=Buffer.alloc(file.size);
       if(readSync(fd,bytes,0,bytes.length,0)!==bytes.length||createHash('sha256').update(bytes).digest('hex')!==release)continue;
       if(!b.ref)rows.push({ref,name,size:file.size,at:Math.round(file.mtimeMs)});
       else if(b.ref===ref){
         if(!Number.isSafeInteger(b.offset)||b.offset<0||b.offset>=bytes.length)reject();
         return {bytes:bytes.subarray(b.offset,b.offset+1024*1024).toString('base64'),size:file.size};
       }
     }finally{closeSync(fd)}
     continue;
   }
   if(!b.ref){rows.push({ref,name,size:stat.size,at:Math.round(stat.mtimeMs)});continue}
   if(ref!==b.ref)continue;
   if(!Number.isSafeInteger(b.offset)||b.offset<0||b.offset>=stat.size)reject();
   const fd=openSync(path,'r');
   try{
     const file=fstatSync(fd);
     if(!eligible(file)||signature(name,file)!==ref)reject(409);
     const buf=Buffer.alloc(Math.min(stat.size-b.offset,1024*1024));
     const n=readSync(fd,buf,0,buf.length,b.offset);if(n!==buf.length)reject(409);
     return {bytes:buf.toString('base64'),size:stat.size};
   }finally{closeSync(fd)}
 }
 if(b.ref)reject(404);
 return {dir,rows:rows.sort((a,b)=>b.at-a.at).slice(0,120)};
}
