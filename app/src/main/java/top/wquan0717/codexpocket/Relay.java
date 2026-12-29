package top.wquan0717.codexpocket;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.*;
import org.json.JSONObject;

// Outer HTTPS verifies the public Web server. An independent TLS connection
// authenticates the paired computer before any chat, pairing code or bearer is sent.
final class Relay implements Closeable {
    static final String HOST="monitor.wquan0717.top";
    private final String host;
    private final int port;
    private final Transport pc;
    private SSLSocket outer;
    private InputStream fromNet;
    private OutputStream toNet;
    private SSLEngine engine;
    private ByteBuffer wireIn,wireOut,plain;
    private static final ByteBuffer EMPTY=ByteBuffer.allocate(0);
    private long last;
    private int messages;

    Relay(Transport pc){
        this.pc=pc;
        String[] parts=pc.server.split(":",-1);
        this.host=parts[0];this.port=parts.length==2?Integer.parseInt(parts[1]):443;
    }
    Relay(Transport pc,String host,int port){this.pc=pc;this.host=host;this.port=port;}
    static final class Unreachable extends IOException {Unreachable(Exception cause){super(cause);}}
    static String proof(String token)throws Exception{
        long minute=System.currentTimeMillis()/60000L;
        byte[] key=MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key,"HmacSHA256"));
        byte[] m=mac.doFinal(("pocket-tls/1:"+minute).getBytes(StandardCharsets.US_ASCII));
        return minute+"."+Base64.getUrlEncoder().withoutPadding().encodeToString(m);
    }
    public synchronized void close(){
        try{if(outer!=null)outer.close();}catch(IOException ignored){}
        outer=null;engine=null;plain=null;wireIn=null;wireOut=null;last=0;
    }
    private static String header(InputStream in)throws IOException{
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        int tail=0;
        while(bytes.size()<8192){
            int b=in.read();if(b<0)throw new EOFException();
            bytes.write(b);tail=(tail<<8)|b;
            if(tail==0x0d0a0d0a)return bytes.toString("US-ASCII");
        }
        throw new IOException("Header too long");
    }
    private static int status(String head)throws IOException{
        if(!head.startsWith("HTTP/1.1 ")||head.length()<13)throw new IOException("Invalid status");
        try{return Integer.parseInt(head.substring(9,12));}catch(NumberFormatException ex){throw new IOException(ex);}
    }
    private void connect(String credential)throws Exception{
        Socket raw=new Socket(Proxy.NO_PROXY);
        try{
            raw.connect(new InetSocketAddress(host,port),6000);
            raw.setTcpNoDelay(true);raw.setSoTimeout(9500);
            SSLSocketFactory sf=(SSLSocketFactory)SSLSocketFactory.getDefault();
            outer=(SSLSocket)sf.createSocket(raw,host,port,true);
            SSLParameters options=outer.getSSLParameters();
            options.setEndpointIdentificationAlgorithm("HTTPS");
            options.setServerNames(Collections.singletonList(new SNIHostName(host)));
            outer.setSSLParameters(options);outer.startHandshake();
            fromNet=outer.getInputStream();toNet=outer.getOutputStream();
            String endpoint=pc.route.isEmpty()?"/pocket/v1/link":"/pocket/v2/link";
            String headerRoute=pc.route.isEmpty()?"":"X-Pocket-Route: "+pc.route+"\r\n";
            String upgrade="GET "+endpoint+" HTTP/1.1\r\nHost: "+host+(port==443?"":":"+port)+"\r\nConnection: Upgrade\r\nUpgrade: pocket-tls\r\n"+headerRoute+"X-Pocket-Proof: "+proof(credential)+"\r\n\r\n";
            toNet.write(upgrade.getBytes(StandardCharsets.US_ASCII));toNet.flush();
            String head=header(fromNet);int code=status(head);
            if(code==401||code==429)throw new Transport.Failure(code,true);
            if(!pc.route.isEmpty()&&code==403)throw new Transport.Failure(410,true);
            if(code!=101||!head.toLowerCase(Locale.ROOT).contains("\r\nupgrade: pocket-tls\r\n"))throw new IOException("Upgrade failed "+code);
            engine=pc.context.createSSLEngine(pc.ip,pc.port);
            engine.setUseClientMode(true);
            int packet=Math.max(65536,engine.getSession().getPacketBufferSize()*2);
            wireIn=ByteBuffer.allocate(packet);wireIn.flip();wireOut=ByteBuffer.allocate(packet);
            plain=ByteBuffer.allocate(Math.max(65536,engine.getSession().getApplicationBufferSize()*2));plain.flip();
            engine.beginHandshake();handshake();
            if(!pc.matches(engine.getSession().getPeerCertificates()[0]))throw new SSLPeerUnverifiedException("Unpaired host");
            outer.setSoTimeout(22000);
        }catch(Exception err){try{raw.close();}catch(IOException ignored){}close();throw err;}
    }
    private void wrap(ByteBuffer data)throws IOException{
        wireOut.clear();
        SSLEngineResult r=engine.wrap(data,wireOut);
        if(r.getStatus()!=SSLEngineResult.Status.OK)throw new SSLException("TLS write "+r.getStatus());
        if(wireOut.position()>0){toNet.write(wireOut.array(),0,wireOut.position());toNet.flush();}
    }
    private void unwrap()throws IOException{
        for(;;){
            plain.compact();SSLEngineResult r=engine.unwrap(wireIn,plain);plain.flip();
            if(r.getStatus()==SSLEngineResult.Status.OK)return;
            if(r.getStatus()!=SSLEngineResult.Status.BUFFER_UNDERFLOW)throw new SSLException("TLS read "+r.getStatus());
            wireIn.compact();
            if(!wireIn.hasRemaining())throw new SSLException("TLS record too large");
            int count=fromNet.read(wireIn.array(),wireIn.position(),wireIn.remaining());
            if(count<0)throw new EOFException();
            wireIn.position(wireIn.position()+count);wireIn.flip();
        }
    }
    private void handshake()throws IOException{
        for(int rounds=0;rounds<128;rounds++){
            switch(engine.getHandshakeStatus()){
                case FINISHED:case NOT_HANDSHAKING:return;
                case NEED_WRAP:wrap(EMPTY.duplicate());break;
                case NEED_TASK:Runnable task;while((task=engine.getDelegatedTask())!=null)task.run();break;
                case NEED_UNWRAP:unwrap();break;
                default:throw new SSLException("TLS negotiation");
            }
        }
        throw new SSLException("Handshake timeout");
    }
    private void receive()throws IOException{
        while(!plain.hasRemaining()){handshake();if(!plain.hasRemaining())unwrap();}
    }
    private JSONObject exchange(String route,byte[] data)throws Exception{
        String auth=route.equals("/pair")?"":"Authorization: Bearer "+pc.token+"\r\n";
        String first="POST "+route+" HTTP/1.1\r\nHost: "+pc.ip+":"+pc.port+"\r\n"+auth+
            "Content-Type: application/json\r\nConnection: keep-alive\r\nContent-Length: "+data.length+"\r\n\r\n";
        ByteBuffer req=ByteBuffer.wrap(first.getBytes(StandardCharsets.US_ASCII));
        for(ByteBuffer buf:new ByteBuffer[]{req,ByteBuffer.wrap(data)}){
            while(buf.hasRemaining()){handshake();wrap(buf);}
        }
        String headers=header(new InputStream(){public int read()throws IOException{receive();return plain.get()&255;}});
        int code=status(headers);
        if(code!=200)throw new Transport.Failure(code);
        int length=-1;
        for(String line:headers.split("\r\n")){
            if(line.toLowerCase(Locale.ROOT).startsWith("content-length:"))length=Integer.parseInt(line.substring(15).trim());
        }
        if(length<0||length>5000000)throw new IOException("Invalid length");
        byte[] body=new byte[length];int pos=0;
        while(pos<length){receive();int count=Math.min(length-pos,plain.remaining());plain.get(body,pos,count);pos+=count;}
        last=System.nanoTime();messages++;
        return new JSONObject(new String(body,StandardCharsets.UTF_8));
    }
    synchronized JSONObject post(String route,JSONObject payload)throws Exception{
        boolean pairing=route.equals("/pair");
        if(pairing||System.nanoTime()-last>23000000000L||messages>=75)close();
        byte[] data=payload.toString().getBytes(StandardCharsets.UTF_8);
        for(int attempt=0;attempt<2;attempt++){
            boolean reused=outer!=null;
            if(!reused){
                try{connect(pairing?payload.getString("code"):pc.token);messages=0;}
                catch(Transport.Failure e){throw e;}
                catch(Exception e){throw new Unreachable(e);}
            }
            try{
                JSONObject result=exchange(route,data);
                if(pairing)close();
                return result;
            }catch(Exception e){
                close();
                // Only repeat reads on a stale keep-alive connection.
                if(!reused||attempt>0||e instanceof Transport.Failure||!route.matches("/(history|list|image|sync-catalog|sync-status)"))throw e;
            }
        }
        throw new IOException();
    }
}
