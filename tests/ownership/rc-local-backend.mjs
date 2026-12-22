// Test double for OpenAI's ConnectedRemoteControlBackend and PairingRemoteControlBackend.
// https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/app-server/tests/suite/v2/remote_control.rs
// Only accepts traffic from a disposable test profile. No production endpoints or user credentials.
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {env,home,cwd,base} from './fixture.mjs';

// Single local WebSocket for the CLI test host. No extension negotiation or fragmentation.
function testSocket(socket, key, head, receive) {
  const accept=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  socket.on('error',()=>socket.destroy());
  let buf=Buffer.alloc(0);
  function write(data,op=1){
    assert(data.length<65536);
    const h=data.length<126?[128|op,data.length]:[128|op,126,data.length>>8,data.length&255];
    socket.write(Buffer.concat([Buffer.from(h),data]));
  }
  function read(data){
    buf=Buffer.concat([buf,data]);
    while(buf.length>=2){
      if(!(buf[0]&128)||!(buf[1]&128))return socket.destroy();
      const op=buf[0]&15,len=buf[1]&127,maskAt=len<126?2:len===126?4:10;
      if(buf.length<maskAt+4)return;
      const n=len<126?len:len===126?buf.readUInt16BE(2):Number(buf.readBigUInt64BE(2));
      if(n>2**21)return socket.destroy();
      if(buf.length<maskAt+4+n)return;
      const body=buf.subarray(maskAt+4,maskAt+4+n);
      for(let i=0;i<n;i++)body[i]^=buf[maskAt+i%4];
      buf=buf.subarray(maskAt+4+n);
      if(op===8){socket.end();return}
      if(op===9)write(body,10);
      if(op===1)receive(JSON.parse(body.toString()));
    }
  }
  socket.on('data',read);
  if(head.length)read(head);
  return frame=>write(Buffer.from(JSON.stringify(frame)));
}

export async function localBackend(){
  const access='loopback-'+randomUUID(),rcToken=randomUUID(),clientId='lab-phone',environmentId='lab-machine';
  const identity={server_id:'lab-server',environment_id:environmentId,expires_at:'2099-01-01T00:00:00Z'};
  const code='test-only-'+randomUUID(),manual='ABCD-EFGH';
  let wire,socket,receiver,paired=false,granted=false;
  const backend=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1').pathname;
    const reply=(data,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))};
    if(!url.startsWith('/backend-api/wham/remote/control/'))return reply({},404);
    if(!['Bearer '+access,'Bearer '+rcToken].includes(req.headers.authorization))return reply({},401);
    let raw='';for await(const part of req){raw+=part;if(raw.length>16384)return reply({},413)}
    if(url.endsWith('/server/enroll')){
      granted=true;return reply({...identity,remote_control_token:rcToken});
    }
    if(!granted)return reply({},403);
    if(url.endsWith('/server/pair'))return reply({...identity,pairing_code:code,manual_pairing_code:manual});
    if(url.endsWith('/server/pair/status')){
      const q=JSON.parse(raw);
      if(q.pairing_code!==code&&q.manual_pairing_code!==manual)return reply({},400);
      return reply({claimed:paired});
    }
    const clients='/environments/'+environmentId+'/clients';
    if(url.endsWith(clients))return reply({items:paired?[{client_id:clientId,account_user_id:'test-user',
      enrollment_status:'enrolled_device_key',display_name:'Pocket simulation',device_type:'phone',
      platform:'android',os_version:'test',device_model:'simulator',app_version:'0.0.1',last_seen_at:'2026-01-01T10:00:00Z'}]:[]});
    if(req.method==='DELETE'&&url.endsWith(clients+'/'+clientId)){paired=false;return reply({},204)}
    console.log('Unexpected fixture route',req.method,url);reply({},404);
  });
  backend.on('upgrade',(req,s,head)=>{
    if(!granted||req.headers.authorization!=='Bearer '+rcToken||!req.url.startsWith('/backend-api/wham/remote/control/server')||socket&&!socket.destroyed)return s.destroy();
    socket=s;
    wire=testSocket(s,req.headers['sec-websocket-key'],head,frame=>{
      const {client_id,stream_id,seq_id}=frame;
      if(frame.type==='server_message'){
        wire({type:'ack',client_id,stream_id,seq_id});
        if(paired&&client_id===clientId)receiver?.(frame.message,stream_id);
      }
    });
  });
  backend.listen(0,'127.0.0.1');await once(backend,'listening');
  const local='http://127.0.0.1:'+backend.address().port;
  // All three endpoints (model, remote, account) are loopback. Never open the user's profile.
  assert(/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(base));
  assert(home===env.CODEX_HOME&&home!==process.env.CODEX_HOME&&cwd!==process.cwd());
  const cfg=join(home,'config.toml');
  const catalog=join(home,'lab-models.json');
  const model={slug:'local-test',base_instructions:'This is an isolated test model.',display_name:'Local Test',description:null,supported_reasoning_levels:[],
    shell_type:'unified_exec',visibility:'list',supported_in_api:true,priority:1,default_reasoning_summary:'auto',
    support_verbosity:false,truncation_policy:{mode:'bytes',limit:10000},supports_image_detail_original:false,
    experimental_supported_tools:['send_user_message_async','request_user_input_async','send_message_to_user_async']};
  writeFileSync(catalog,JSON.stringify({models:[model]}));
  const original='model_catalog_json='+JSON.stringify(catalog)+'\n'+readFileSync(cfg,'utf8');
  writeFileSync(cfg,'chatgpt_base_url="'+local+'/backend-api/"\ncli_auth_credentials_store="file"\n'+original+'plugins=false\n');
  // Dummy identity in an isolated CODEX_HOME, following the upstream test fixture.
  const part=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');
  const info={email:'fixture@example.invalid','https://api.openai.com/auth':{chatgpt_user_id:'test-user',chatgpt_account_id:'local-test'}};
  const id=part({alg:'none',typ:'JWT'})+'.'+part(info)+'.fixture';
  writeFileSync(join(home,'auth.json'),JSON.stringify({auth_mode:'chatgpt',last_refresh:new Date().toISOString(),
    tokens:{id_token:id,access_token:access,refresh_token:'fixture-only',account_id:'local-test'}}),{flag:'wx'});
  const proxy='http://127.0.0.1:1';
  Object.assign(env,{HTTP_PROXY:proxy,HTTPS_PROXY:proxy,ALL_PROXY:proxy,NO_PROXY:'localhost,127.0.0.1'});
  return {
    environmentId,clientId,
    // Simulates a cloud decision, never sends a device claim.
    fixturePair(p){assert(p.pairingCode===code&&p.manualPairingCode===manual);paired=true},
    connected:()=>!!wire&&!socket.destroyed,
    receive(fn){receiver=fn},
    send(frame){assert(paired,'Test device is not paired');wire({...frame,client_id:clientId})},
    close(){socket?.destroy();backend.closeAllConnections();backend.close()}
  };
}
