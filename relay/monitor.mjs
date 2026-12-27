import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';

const html=readFileSync(new URL('./monitor.html',import.meta.url));
const run=promisify(execFile);
const validName=value=>typeof value==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,47}$/u.test(value);
// SSH joins arguments into a POSIX command on the remote host.
const quote=value=>"'"+String(value).replaceAll("'","'\\''")+"'";
export function ssh(alias){
 if(!/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,160}$/.test(alias||''))throw Error('请提供 SSH 别名或 user@host');
 return async (...args)=>{
   const {stdout}=await run('ssh',['-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8',alias,
     '/opt/pocket-relay-v2/admin',...args.map(quote)],{windowsHide:true,timeout:16000,maxBuffer:1024*1024});
   return JSON.parse(stdout);
 };
}
function domain(value){
 const parts=String(value||'').trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'').split(':');
 const host=parts[0],port=parts.length===1?443:Number(parts[1]);
 if(parts.length>2||parts.length===2&&!/^[1-9]\d{0,4}$/.test(parts[1])||port>65535||host.length>253||
   !/\.[a-z]{2,63}$/.test(host)||host.split('.').some(x=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)))
   throw Error('请输入中转的 HTTPS 域名，可含端口');
 return 'https://'+host+(port===443?'':':'+port);
}
export async function dashboard(execute,address){
 const base=domain(address),key=randomBytes(32).toString('base64url');
 let origin;
 const server=createServer({requestTimeout:8000,headersTimeout:6000},async(req,res)=>{
   const answer=(code,value={})=>{
     res.writeHead(code,{'Content-Type':value===html?'text/html; charset=utf-8':'application/json',
       'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
       'Content-Security-Policy':"default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
     res.end(value===html?html:JSON.stringify(value));
   };
   if('http://'+req.headers.host!==origin||req.socket.remoteAddress!=='127.0.0.1')return answer(403);
   if(req.method==='GET'&&req.url==='/')return answer(200,html);
   if(req.method!=='POST'||req.url!=='/api'||req.headers.origin!==origin||
      req.headers.authorization!=='Bearer '+key||req.headers['content-type']!=='application/json')return answer(403);
   let body='';
   try{
     req.setEncoding('utf8');
     for await(const chunk of req){body+=chunk;if(body.length>512)return answer(413)}
     const b=JSON.parse(body);
     if(b?.action==='status'){
       const {devices,invites,events,now}=await execute('status');
       return answer(200,{base,devices,invites,events,now});
     }
     const name=typeof b?.name==='string'?b.name.trim():'';
     if(b?.action==='rename'&&typeof b.id==='string'&&/^[a-f0-9]{16}$/.test(b.id)&&validName(name)){
       const result=await execute('rename',b.id,name);
       if(!result.renamed)return answer(404);
       if(result.id!==b.id||result.label!==name)throw Error();
       return answer(200,{renamed:true,id:b.id,label:name});
     }
     if(b?.action==='invite'&&validName(name)&&
        Number.isInteger(b.hours)&&b.hours>=1&&b.hours<=168){
       const {code,id,expires}=await execute('invite',name,'--hours',String(b.hours));
       if(!/^PK1-[\w-]{43}$/.test(code))throw Error();
       return answer(200,{id,expires,invite:base+' '+code});
     }
     if(b?.action==='revoke'&&typeof b.id==='string'&&/^[a-f0-9]{16}$/.test(b.id)){
       const {revoked}=await execute('revoke',b.id);
       return answer(200,{revoked});
     }
     return answer(400);
   }catch{answer(502)}
 });
 await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});
 origin='http://127.0.0.1:'+server.address().port;
 return {url:origin+'/#'+key,close:()=>{server.close();server.closeAllConnections()}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const alias=process.argv[2]||process.env.POCKET_RELAY_SSH;
 const {url}=await dashboard(ssh(alias),process.argv[3]||process.env.POCKET_RELAY_DOMAIN);
 console.log('仅在本机打开，勿转发此链接。按 Ctrl+C 关闭管理服务。\n'+url);
 if(process.platform==='win32')spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,stdio:'ignore'}).on('error',()=>{});
}
