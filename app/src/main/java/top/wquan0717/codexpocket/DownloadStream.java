package top.wquan0717.codexpocket;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Base64;
import java.util.function.IntConsumer;
import org.json.JSONObject;

// Return only after the document provider has accepted and closed the last chunk.
final class DownloadStream {
    interface Source {JSONObject read(int offset) throws Exception;}
    static void receive(int size,OutputStream destination,Source source,IntConsumer progress) throws Exception {
        if(destination==null)throw new IOException("No output stream");
        try(OutputStream out=destination){
            if(size<1||size>64*1024*1024)throw new IOException("Invalid size");
            int pos=0;
            while(pos<size){
                JSONObject part=source.read(pos);
                byte[] bytes=Base64.getDecoder().decode(part.getString("bytes"));
                if(part.getInt("size")!=size||bytes.length==0||bytes.length>size-pos)
                    throw new IOException("Incomplete document");
                out.write(bytes);pos+=bytes.length;
                if(pos<size)progress.accept((int)(pos*100L/size));
            }
        }
    }
}
