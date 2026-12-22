package top.wquan0717.codexpocket;
import org.json.JSONObject;
import java.io.*;
import java.util.Base64;
public class RouteCheck {
 public static void main(String[]args)throws Exception{
    JSONObject cfg=new JSONObject(new BufferedReader(new InputStreamReader(System.in)).readLine());
    cfg.put("secret",Transport.generate());
    Transport t=new Transport(cfg);
    try{
      t.relay.post("/list",new JSONObject());
      throw new AssertionError("unexpected access");
    }catch(Transport.Failure e){if(e.status!=401)throw e;System.out.println("PASS public tunnel, desktop TLS pin and inner authentication required");}
    finally{t.relay.close();}
 }
}
