package top.wquan0717.codexpocket;

import java.io.*;
import java.util.*;
import org.json.JSONObject;

public class DownloadStreamTest {
    static class Sink extends OutputStream {
        int len;boolean closed;boolean fail;
        public void write(int b){len++;}
        public void write(byte[] b,int start,int count){len+=count;}
        public void close() throws IOException {closed=true;if(fail)throw new IOException("provider failed");}
    }
    public static void main(String[] args) throws Exception {
        final int max=64*1024*1024;
        JSONObject chunk=new JSONObject().put("size",max).put("bytes",Base64.getEncoder().encodeToString(new byte[1024*1024]));
        Sink sink=new Sink();List<Integer> points=new ArrayList<>();
        DownloadStream.receive(max,sink,offset->{if(offset!=sink.len)throw new AssertionError();return chunk;},points::add);
        if(!sink.closed||sink.len!=max||points.size()!=63||points.get(31)!=50||points.get(62)!=98)throw new AssertionError();
        for(int i=0;i<5;i++){
            final int test=i;
            Sink bad=new Sink();bad.fail=i==4;
            try{
                DownloadStream.receive(2,bad,offset->new JSONObject().put("size",test==0?3:2)
                        .put("bytes",test==1?"":test==2?"AQID":test==3&&offset>0?"":"AQ=="),p->{});
                throw new AssertionError("incomplete transfer accepted");
            }catch(IOException expected){if(!bad.closed)throw new AssertionError();}
        }
        System.out.println("PASS 64 MiB progress, offsets, short/empty/oversize/mismatched chunks and provider close failure");
    }
}
