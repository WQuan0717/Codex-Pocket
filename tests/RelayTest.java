package top.wquan0717.codexpocket;
import java.io.*;
import org.json.*;
import java.util.*;
public class RelayTest {
 static void check(boolean ok){if(!ok)throw new AssertionError();}
 public static void main(String[]args)throws Exception{
   BufferedReader in=new BufferedReader(new InputStreamReader(System.in,"UTF-8"));
   JSONObject cfg=new JSONObject(in.readLine());
   String thread=cfg.getString("thread");
   JSONObject ok=new JSONObject(cfg.toString()).put("secret",Transport.generate());
   Transport t=new Transport(ok);
   int port=cfg.getInt("outer");
   try(Relay r=new Relay(t,"localhost",port)){
      JSONObject pair=new JSONObject().put("code",cfg.getString("code")).put("secret",t.token);
      check(r.post("/pair",pair).getBoolean("paired"));
      System.out.println("PASS pair");
      check(r.post("/list",new JSONObject()).getJSONArray("rows").length()==1);
      JSONObject b=new JSONObject().put("thread",thread);
      JSONObject h=r.post("/history",b);
      check(h.toString().contains("TEST-SECRET-POCKET"));
      check(r.post("/history",b.put("revision",h.getString("revision"))).getBoolean("unchanged"));
      JSONObject send=new JSONObject().put("id",UUID.randomUUID().toString()).put("thread",thread).put("text","TEST-SECRET-POCKET 手机移动网络");
      check(r.post("/send",send).getBoolean("queued"));
      check(r.post("/send",send).getBoolean("duplicate"));
      System.out.println("PASS private content, large response, deduplication, persistent HTTPS");
      java.awt.image.BufferedImage photo=new java.awt.image.BufferedImage(620,620,java.awt.image.BufferedImage.TYPE_INT_RGB);
      Random random=new Random(13);
      for(int y=0;y<620;y++)for(int x=0;x<620;x++)photo.setRGB(x,y,random.nextInt());
      ByteArrayOutputStream png=new ByteArrayOutputStream();
      javax.imageio.ImageIO.write(photo,"png",png);
      check(png.size()>1100000&&png.size()<1200000);
      String image="data:image/png;base64,"+Base64.getEncoder().encodeToString(png.toByteArray());
      JSONArray batch=new JSONArray().put(image).put(image).put(image).put(image);
      JSONObject upload=new JSONObject().put("id",UUID.randomUUID().toString()).put("thread",thread).put("text","").put("images",batch);
      Thread.sleep(950);
      check(r.post("/send-images",upload).getBoolean("queued"));
      check(r.post("/send-images",upload).getBoolean("duplicate"));
      String ref=String.join("",Collections.nCopies(64,"a"));
      check(r.post("/image",new JSONObject().put("thread",thread).put("ref",ref)).getString("data").equals(image));
      batch.put(image);
      try{r.post("/send-images",upload);throw new AssertionError("Five attachments");}catch(Transport.Failure ex){check(ex.status==400);}
      upload.put("images",new JSONArray().put("file:///C:/not-an-image"));
      try{r.post("/send-images",upload);throw new AssertionError("Local path");}catch(Transport.Failure ex){check(ex.status==400);}
      try{r.post("/image",new JSONObject().put("thread",UUID.randomUUID().toString()).put("ref",ref));throw new AssertionError("Unauthorized read");}catch(Transport.Failure ex){check(ex.status==403);}
      System.out.println("PASS 4 x "+png.size()+" bytes, image-only delivery, dedup, history, reject extra files, paths and unauthorized threads");
      JSONObject file=new JSONObject().put("name","文档.md").put("bytes",Base64.getEncoder().encodeToString("TEST-SECRET-POCKET".getBytes("UTF-8")));
      JSONObject doc=new JSONObject().put("id",UUID.randomUUID().toString()).put("text","read").put("thread",thread).put("file",file);
      Thread.sleep(950);
      check(r.post("/document",doc).getBoolean("queued"));
      check(r.post("/document",doc).getBoolean("duplicate"));
      check(r.post("/quota",new JSONObject()).getJSONArray("windows").getJSONObject(0).getInt("left")==47);
      JSONArray watched=r.post("/watch",new JSONObject().put("ids",new JSONArray().put(UUID.randomUUID().toString()).put(thread))).getJSONArray("rows");
      check(watched.length()==1&&watched.getJSONObject(0).getString("state").equals("completed"));
      check(r.post("/list",new JSONObject().put("details",true)).getJSONArray("rows").getJSONObject(0).getJSONObject("lane").getInt("count")==3);
      JSONObject out=r.post("/files",b).getJSONArray("rows").getJSONObject(0);
      int count=0;while(count<out.getInt("size")){
        JSONObject part=r.post("/files",new JSONObject().put("thread",thread).put("ref",out.getString("ref")).put("offset",count));
        byte[] chunk=Base64.getDecoder().decode(part.getString("bytes"));for(byte bt:chunk)check(bt==65);count+=chunk.length;
      }
      check(count==1200000);
      try{r.post("/files",new JSONObject().put("thread",thread).put("ref","../../files.txt").put("offset",0));throw new AssertionError();}catch(Transport.Failure ex){check(ex.status==404);}
      try{r.post("/control",new JSONObject().put("thread",thread).put("action","stop"));throw new AssertionError();}catch(Transport.Failure ex){check(ex.status==403);}
      System.out.println("PASS documents, manager share, multi-part download, quota, watch, unread, deny arbitrary paths and unowned control");
      JSONObject live=r.post("/history",new JSONObject().put("thread",thread));
      JSONObject form=live.getJSONObject("state").getJSONObject("asyncQuestion");
      JSONArray qs=form.getJSONArray("questions");
      check(qs.length()==2);
      JSONObject answers=new JSONObject().put(qs.getJSONObject(0).getString("id"),qs.getJSONObject(0).getJSONArray("options").getJSONObject(1).getString("label"))
           .put(qs.getJSONObject(1).getString("id"),"TEST-SECRET-POCKET 😀");
      JSONObject response=new JSONObject().put("action","replyAsync").put("choice","accept").put("thread",thread)
           .put("turn",form.getString("turn")).put("key",form.getString("key")).put("answers",answers).put("seat",live.getJSONObject("state").getString("seat"));
      check(r.post("/control",response).getString("delivery").equals("queued"));
      check(!r.post("/history",b).getJSONObject("state").has("asyncQuestion"));
      System.out.println("PASS Android transport with two async questions, structured identifiers and UTF-8 free text over encrypted relay");
      JSONObject row=live.getJSONArray("pending").getJSONObject(0);
      JSONObject wake=new JSONObject().put("thread",thread).put("seat",live.getJSONObject("state").getString("seat")).put("action","wakeDesktop")
          .put("entry",row.getString("id")).put("version",row.getString("version"));
      check(r.post("/control",wake).getString("wake").equals("requested"));
      check(r.post("/control",wake).getString("wake").equals("cooldown"));
      System.out.println("PASS encrypted manual desktop wake and double tap, no extra message");
      JSONObject hand=new JSONObject().put("thread",thread).put("action","check");
      for(int cycle=0;cycle<2;cycle++){
       JSONObject snapshot=r.post("/handover",hand);
       check(snapshot.getString("action").equals("take"));
       JSONObject take=new JSONObject(hand.toString()).put("token",snapshot.getString("token")).put("action","take").put("sandbox","read-only");
       if(cycle==1){
         take.put("sandbox","danger-full-access");
         check(r.post("/handover",take).getString("detail").equals("fullAccess"));
         take.put("fullToken",snapshot.getString("fullToken"));
       }
       JSONObject got=r.post("/handover",take);check(got.getString("status").equals("acquired"));
       check(got.getString("profile").equals(cycle==1?"dangerFullAccess":"readOnly"));
       check(!got.has("fullToken"));check(r.post("/handover",take).getString("reason").equals("changed"));
       check(r.post("/history",b).getJSONObject("state").getBoolean("managed"));
       if(cycle==0){
         JSONObject token=r.post("/handover",hand);check(token.getString("action").equals("release"));
         JSONObject back=r.post("/handover",new JSONObject(hand.toString()).put("action","release").put("token",token.getString("token")));
         check(back.getString("status").equals("released")&&!back.optBoolean("opened"));
       }else{System.out.println("PC_BACK");check(in.readLine().equals("BACK"));}
       try{r.post("/send",new JSONObject(send.toString()).put("id",UUID.randomUUID().toString()).put("seat",got.getString("seat")));throw new AssertionError("stale write");}catch(Transport.Failure ex){check(ex.status==412);}
      }
      System.out.println("PASS encrypted read-only and full access handover, server roles, phone/Windows release, no duplicate and stale actions");
      r.close();check(r.post("/list",new JSONObject()).getJSONArray("rows").length()==1);
      try(Relay bad=new Relay(new Transport(new JSONObject(ok.toString()).put("secret",Transport.generate())),"localhost",port)){
          try{bad.post("/list",new JSONObject());throw new AssertionError("Bad proof");}catch(Transport.Failure ex){check(ex.status==401);}
      }
      try(Relay bad=new Relay(new Transport(new JSONObject(ok.toString()).put("pin",Base64.getEncoder().encodeToString(new byte[32]))),"localhost",port)){
          try{bad.post("/list",new JSONObject());throw new AssertionError("Bad certificate");}catch(Relay.Unreachable expected){}
      }
      System.out.println("PASS reconnect, invalid access proof, invalid inner certificate");
      System.out.println("REVOKE");
      if(!"OK".equals(in.readLine()))throw new AssertionError();
      try{r.post("/list",new JSONObject());throw new AssertionError("Revoked");}catch(Transport.Failure ex){check(ex.status==401);}
      System.out.println("PASS revoke");
   }
 }
}
