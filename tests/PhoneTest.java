package top.wquan0717.codexpocket;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import org.json.*;
import javax.imageio.ImageIO;
import java.io.*;
import java.awt.image.BufferedImage;
import java.util.*;
public class PhoneTest {
 static void check(boolean b){if(!b)throw new AssertionError();}
 static void denied(int code,Relay t,String path,JSONObject b)throws Exception{
  try{t.post(path,b);throw new AssertionError();}catch(Transport.Failure e){check(e.status==code);}
 }
 public static void main(String[] args)throws Exception{
  BufferedReader console=new BufferedReader(new InputStreamReader(System.in,"UTF-8"));
  JSONObject f=new JSONObject(console.readLine());String thread=f.getString("thread");
  BufferedImage bitmap=ImageIO.read(new ByteArrayInputStream(Base64.getDecoder().decode(f.getString("qr").split(",",2)[1])));
  int w=bitmap.getWidth(),h=bitmap.getHeight();
  BinaryBitmap code=new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(w,h,bitmap.getRGB(0,0,w,h,null,0,w))));
  JSONObject q=Transport.scan(new MultiFormatReader().decode(code).getText());
  q.put("secret",Transport.generate());
  // Always call the app's public transport, without a possible Tailscale fallback.
  Relay t=new Transport(q).relay;
  denied(401,t,"/list",new JSONObject());
  JSONObject bad=new JSONObject(q.toString()).put("pin",Base64.getEncoder().encodeToString(new byte[32]));
  try{new Transport(bad).relay.post("/pair",q);throw new AssertionError();}
  catch(Relay.Unreachable expected){check(expected.getCause() instanceof javax.net.ssl.SSLException);}
  check(t.post("/pair",q).getBoolean("paired"));denied(401,t,"/pair",q);
  JSONArray rows=t.post("/list",new JSONObject()).getJSONArray("rows");
  check(rows.length()==1&&rows.getJSONObject(0).getString("id").equals(thread));
  denied(403,t,"/history",new JSONObject().put("thread",UUID.randomUUID().toString()));
  System.out.println("PASS public HTTPS, QR decode, TLS pin, one-time pairing, thread allowlist");
  JSONObject msg=new JSONObject().put("thread",thread).put("id",UUID.randomUUID().toString()).put("text","回执 "+f.getString("tag"));
  check(t.post("/send",msg).getBoolean("queued"));
  check(t.post("/send",msg).getBoolean("duplicate"));
  denied(409,t,"/send",msg.put("text","changed"));
  boolean ok=false;int count=0;
  for(int i=0;i<45&&!ok;i++){
    Thread.sleep(1100);
    JSONArray hst=t.post("/history",new JSONObject().put("thread",thread)).getJSONArray("messages");
    count=0;
    for(int n=0;n<hst.length();n++){
      JSONObject it=hst.getJSONObject(n);String s=it.optString("text");
      if(s.equals("回执 "+f.getString("tag")))count++;
      if(it.getString("role").equals("assistant")&&s.equals(f.getString("expected")))ok=true;
    }
  }
  JSONObject request=new JSONObject().put("thread",thread);
  JSONObject first=t.post("/history",request);
  check(t.post("/history",request.put("revision",first.getString("revision"))).getBoolean("unchanged"));
  System.out.println("PASS unchanged-history short response");
  check(ok&&count==1);System.out.println("PASS one delivery, actual desktop reply and same-thread context");
  System.out.println("REVOKE");
  if(!"OK".equals(console.readLine()))throw new IOException();
  denied(401,t,"/list",new JSONObject());
  System.out.println("PASS revoked phone denied");
 }
}
