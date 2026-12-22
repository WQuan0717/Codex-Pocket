import {existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';

// Windows packaged and unpackaged processes can see two distinct LocalAppData
// roots. Always keep the certificate and the device list in the same directory.
export function dataFolder(base){
 const primary=join(base,'CodexPocket');
 const cached=join(base,'Packages','OpenAI.Codex_2p2nqsd0c76g0','LocalCache','Local','CodexPocket');
 for(const folder of [primary,cached]){
   if(!existsSync(join(folder,'devices.json')))continue;
   for(const file of [folder,join(folder,'devices.json'),join(folder,'identity.dpapi')]){
     const s=lstatSync(file);
     if(s.isSymbolicLink()||(file===folder?!s.isDirectory():!s.isFile()))throw Error('Invalid Pocket data path');
   }
   return folder;
 }
 return primary;
}
