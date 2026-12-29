package top.wquan0717.codexpocket;
import org.json.*;
import java.io.*;
import java.util.*;

public final class CloudPhone {
    static void check(boolean b){if(!b)throw new AssertionError();}
    static Relay relay(Transport t,int port){return port==443?new Relay(t):new Relay(t,"localhost",port);}
    public static void main(String[] args)throws Exception{
        BufferedReader in=new BufferedReader(new InputStreamReader(System.in,"UTF-8"));
        JSONObject setup=new JSONObject(in.readLine());
        int port=setup.getInt("port");
        String thread=setup.getString("thread"),peer=setup.getString("peer");
        JSONObject qr=Transport.scan(setup.getJSONObject("qr").toString());
        check(!qr.has("ip"));
        if(qr.getInt("v")==3)check("relay".equals(qr.getString("mode"))&&"relay.example.test:9443".equals(qr.getString("server")));
        else check(qr.getInt("v")==2);
        if(qr.getInt("v")==3){
            for(String mode:new String[]{"tailscale","lan"}){
                JSONObject q=new JSONObject(qr.toString());
                q.remove("server");q.remove("route");
                String ip=mode.equals("lan")?"192.168.20.5":"100.95.66.5";
                q.put("ip",ip).put("port",47861).put("mode",mode);
                Transport direct=new Transport(Transport.scan(q.toString()).put("secret",Transport.generate()));
                check(direct.fixedDirect&&direct.route.isEmpty()&&direct.server.isEmpty()&&ip.equals(direct.ip));
                for(String bad:new String[]{"127.0.0.1","203.0.113.5","169.254.34.2","0.0.0.0"}){
                    try{Transport.scan(q.put("ip",bad).toString());throw new AssertionError("non-private QR");}
                    catch(IOException expected){}
                }
                try{Transport.scan(q.put("ip",ip).put("server","unwanted.example").toString());throw new AssertionError("mixed QR");}
                catch(IOException expected){}
            }
        }
        String code=qr.getString("code");
        qr.put("secret",Transport.generate());
        Transport t=new Transport(qr);
        check(t.tag.equals(setup.getString("tag")));
        try(Relay r=relay(t,port)){
            check(r.post("/pair",new JSONObject().put("secret",t.token).put("code",code)).getBoolean("paired"));
            JSONArray rows=r.post("/list",new JSONObject()).getJSONArray("rows");
            check(rows.length()==1&&thread.equals(rows.getJSONObject(0).getString("id")));
            try{r.post("/history",new JSONObject().put("thread",peer));throw new AssertionError("peer thread");}
            catch(Transport.Failure e){check(e.status==403);}
            JSONObject b=new JSONObject().put("thread",thread);
            check(r.post("/history",b).getString("sample").length()==420000);
            JSONObject send=new JSONObject().put("id",UUID.randomUUID().toString()).put("thread",thread).put("text","PRIVATE-TEST-PAYLOAD ☁");
            check(r.post("/send",send).getBoolean("queued"));
            check(r.post("/send",send).getBoolean("duplicate"));
            JSONObject wrong=new JSONObject(qr.toString()).put("route",setup.getString("otherRoute"));
            try(Relay bad=relay(new Transport(wrong),port)){
                try{bad.post("/list",new JSONObject());throw new AssertionError("wrong route");}
                catch(Transport.Failure e){check(e.status==401);}
            }
            JSONObject wrongCert=new JSONObject(qr.toString()).put("pin",Base64.getEncoder().encodeToString(new byte[32]));
            try(Relay bad=relay(new Transport(wrongCert),port)){
                try{bad.post("/list",new JSONObject());throw new AssertionError("wrong certificate");}
                catch(Relay.Unreachable e){check(e.getCause() instanceof javax.net.ssl.SSLException);}
            }
            String extra=setup.optString("extra","");
            if(!extra.isEmpty()){
                try{r.post("/sync-catalog",new JSONObject());throw new AssertionError("grant required");}
                catch(Transport.Failure e){check(e.status==403);}
            }
            System.out.println("PAIRED");
            int expectedCount=1;
            if(!extra.isEmpty()){
                String action=in.readLine();
                if("SYNC".equals(action)){
                    SyncSelection selection=new SyncSelection(r.post("/sync-catalog",new JSONObject()));
                    check(selection.count()==1&&selection.rows.size()==2);
                    SyncSelection.Row row=selection.rows.get(1);
                    check(extra.equals(row.id)&&row.matches("pocket")&&selection.toggle(row));
                    check(r.post("/sync-status",new JSONObject().put("revision",selection.revision)).getBoolean("current"));
                    check(r.post("/sync-save",selection.payload()).getInt("count")==2);
                    check(r.post("/history",new JSONObject().put("thread",extra)).getString("sample").length()==420000);
                    expectedCount=2;
                }else{
                    check("DENIED".equals(action));
                    try{r.post("/sync-catalog",new JSONObject());throw new AssertionError("wrong grant");}
                    catch(Transport.Failure e){check(e.status==403);}
                }
                System.out.println("SYNCED");
            }
            check("CHECK".equals(in.readLine()));
            r.close();
            check(r.post("/list",new JSONObject()).getJSONArray("rows").length()==expectedCount);
            System.out.println("RESTORED");
            String end=in.readLine();
            if("REVOKED".equals(end)){
                try{r.post("/list",new JSONObject());throw new AssertionError("open after revocation");}
                catch(IOException expected){}
                r.close();
                try{r.post("/list",new JSONObject());throw new AssertionError("reconnected after revocation");}
                catch(Transport.Failure e){check(e.status==410);}
            }else{
                check("OK".equals(end));
                check(r.post("/list",new JSONObject()).getJSONArray("rows").length()==1);
            }
            System.out.println("PASS");
        }
    }
}
