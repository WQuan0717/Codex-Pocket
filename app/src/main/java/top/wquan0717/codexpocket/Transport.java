package top.wquan0717.codexpocket;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.X509Certificate;
import java.security.cert.CertificateException;
import java.util.Base64;
import javax.net.ssl.*;
import org.json.JSONObject;

// The QR carries the SHA-256 fingerprint of the individual PC's TLS certificate.
final class Transport {
    static final class Failure extends IOException {
        final int status;
        final boolean fromRelay;
        Failure(int status){this(status,false);}
        Failure(int status,boolean fromRelay){super("HTTP "+status);this.status=status;this.fromRelay=fromRelay;}
    }
    final String ip,token,pin,route,tag,mode,server;
    final boolean fixedDirect;
    final int port;
    final SSLContext context;
    final SSLSocketFactory factory;
    final Relay relay;
    volatile boolean viaPublic=false,usedDirect=false;
    volatile boolean directOnly=false;
    private volatile long nextPublic;
    private boolean privateNetworkReady(){
        try{
            java.util.Enumeration<NetworkInterface> ns=NetworkInterface.getNetworkInterfaces();
            while(ns!=null&&ns.hasMoreElements()){
                java.util.Enumeration<InetAddress> addrs=ns.nextElement().getInetAddresses();
                while(addrs.hasMoreElements()){
                    byte[] a=addrs.nextElement().getAddress();
                    if(a.length==4&&a[0]==100&&(a[1]&0xc0)==0x40)return true;
                }
            }
        }catch(Exception ignored){}
        return false;
    }
    private final byte[] expected;
    static boolean validServer(String server){
        if(server.length()>259)return false;
        String[] pair=server.split(":",-1);
        if(pair.length>2||pair[0].length()>253)return false;
        if(pair.length==2&&(!pair[1].matches("[1-9][0-9]{0,4}")||Integer.parseInt(pair[1])>65535))return false;
        String[] labels=pair[0].split("\\.",-1);
        if(labels.length<2||!labels[labels.length-1].matches("[a-z]{2,63}"))return false;
        for(String part:labels)if(!part.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"))return false;
        return true;
    }
    static boolean validDirect(String mode,String ip){
        String[] parts=ip.split("\\.",-1);
        if(parts.length!=4)return false;
        for(String s:parts)if(!s.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(s)>255)return false;
        int x=Integer.parseInt(parts[0]),y=Integer.parseInt(parts[1]);
        if("tailscale".equals(mode))return x==100&&y>=64&&y<=127;
        return "lan".equals(mode)&&(x==10||x==172&&y>=16&&y<=31||x==192&&y==168);
    }
    static void validateMode(JSONObject q)throws Exception{
        String kind=q.getString("mode");
        if(q.has("host")||Base64.getDecoder().decode(q.getString("pin")).length!=32)throw new IOException();
        if(kind.equals("relay")){
            if(q.has("port")||q.has("ip")||!validServer(q.getString("server"))||
               !q.getString("route").matches("[A-Za-z0-9_-]{43}"))throw new IOException();
        }else if(q.has("route")||q.has("server")||q.getInt("port")!=47861||!validDirect(kind,q.getString("ip")))throw new IOException();
    }
    static JSONObject scan(String raw)throws Exception{
        if(raw.length()>1400)throw new IOException();
        JSONObject q=new JSONObject(raw);
        if(!q.getString("code").matches("[A-Za-z0-9_-]{43}"))throw new IOException();
        if(q.getInt("v")==3){validateMode(q);return q;}
        if(q.has("mode")||q.has("server"))throw new IOException();
        if(q.getInt("v")==2){
            if(!q.getString("route").matches("[A-Za-z0-9_-]{43}")||q.has("ip")||q.has("port")||q.has("host")||
                Base64.getDecoder().decode(q.getString("pin")).length!=32)throw new IOException();
            return q;
        }
        if(q.getInt("v")!=1||q.has("route"))throw new IOException();
        String addr=q.getString("ip");
        if(!addr.matches("100\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}"))throw new IOException();
        String[] parts=addr.split("\\.");
        int n=Integer.parseInt(parts[1]);
        if(n<64||n>127||Integer.parseInt(parts[2])>255||Integer.parseInt(parts[3])>255||q.getInt("port")!=47861)throw new IOException();
        if(Base64.getDecoder().decode(q.getString("pin")).length!=32)throw new IOException();
        return q;
    }
    static String generate(){
        byte[] data=new byte[32];new SecureRandom().nextBytes(data);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(data);
    }
    Transport(JSONObject settings)throws Exception{
        int v=settings.optInt("v",1);
        if(v<1||v>3)throw new IOException();
        if(v==3)validateMode(settings);
        mode=v==3?settings.getString("mode"):v==2?"relay":"legacy";
        fixedDirect=v==3&&!mode.equals("relay");
        server=v==3?settings.optString("server",""):Relay.HOST;
        route=mode.equals("relay")?settings.getString("route"):"";
        if(mode.equals("relay")&&!route.matches("[A-Za-z0-9_-]{43}"))throw new IOException();
        ip=route.isEmpty()?settings.getString("ip"):"pocket.local";port=route.isEmpty()?settings.getInt("port"):443;
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(route.getBytes(StandardCharsets.US_ASCII));
        tag=String.format(java.util.Locale.ROOT,"%02X%02X%02X%02X",digest[0],digest[1],digest[2],digest[3]);
        token=settings.getString("secret");pin=settings.getString("pin");expected=Base64.getDecoder().decode(pin);
        TrustManager trust=new X509TrustManager(){
            public void checkClientTrusted(X509Certificate[] c,String t)throws CertificateException{throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] c,String t)throws CertificateException{
                if(c==null||c.length==0||!matches(c[0]))throw new CertificateException("Certificate changed");
                c[0].checkValidity();
            }
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
        };
        SSLContext ctx=SSLContext.getInstance("TLS");
        ctx.init(null,new TrustManager[]{trust},new SecureRandom());factory=ctx.getSocketFactory();context=ctx;relay=new Relay(this);
    }
    String kindName(){
        if(mode.equals("lan"))return "局域网直连";
        if(mode.equals("tailscale")||mode.equals("legacy")&&usedDirect&&!viaPublic)return "Tailscale 直连";
        return "自建中转";
    }
    boolean matches(java.security.cert.Certificate c){
        try{return MessageDigest.isEqual(expected,MessageDigest.getInstance("SHA-256").digest(c.getEncoded()));}
        catch(Exception e){return false;}
    }
    JSONObject post(String route,JSONObject data)throws Exception{
        if(!this.route.isEmpty()){
            JSONObject reply=relay.post(route,data);
            viaPublic=true;return reply;
        }
        if(!fixedDirect&&!directOnly&&(nextPublic==0||System.nanoTime()>=nextPublic||!privateNetworkReady())){
            try{
                JSONObject reply=relay.post(route,data);
                viaPublic=true;nextPublic=0;return reply;
            }catch(Relay.Unreachable e){
                if(!privateNetworkReady())throw e;
                nextPublic=System.nanoTime()+45000000000L;
            }
        }
        URL url=new URL("https",ip,port,route);
        HttpsURLConnection c=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
        try{
            c.setSSLSocketFactory(factory);
            c.setHostnameVerifier((h,s)->{try{return ip.equals(h)&&matches(s.getPeerCertificates()[0]);}catch(Exception ex){return false;}});
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setConnectTimeout(6500);c.setReadTimeout(19000);
            c.setRequestMethod("POST");c.setDoOutput(true);
            c.setRequestProperty("Content-Type","application/json");
            if(!route.equals("/pair"))c.setRequestProperty("Authorization","Bearer "+token);
            byte[] body=data.toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(body.length);
            try(OutputStream out=c.getOutputStream()){out.write(body);}
            int status=c.getResponseCode();if(status!=200)throw new Failure(status);
            try(InputStream in=c.getInputStream();ByteArrayOutputStream buf=new ByteArrayOutputStream()){
                byte[] block=new byte[8192];int n;
                while((n=in.read(block))!=-1){if(buf.size()+n>5000000)throw new IOException();buf.write(block,0,n);}
                viaPublic=false;usedDirect=true;
                return new JSONObject(buf.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
}
