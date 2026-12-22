package top.wquan0717.codexpocket;
import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.graphics.*;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.widget.*;
import java.io.*;
import java.util.*;
import org.json.*;
import static top.wquan0717.codexpocket.Ui.*;
import static top.wquan0717.codexpocket.Tools.obj;

final class Transfers {
    final Tools tools;
    final MainActivity a;
    int epoch;
    Intent incoming;
    boolean incomingDocument;
    String incomingText;
    @SuppressWarnings("deprecation") boolean receive(Intent source){
        String action=source.getAction(),type=source.getType();
        if(type==null||!Intent.ACTION_SEND.equals(action)&&!Intent.ACTION_SEND_MULTIPLE.equals(action))return false;
        incoming=null;incomingText=null;
        try{
            boolean image=type.startsWith("image/");
            ArrayList<Uri> list=new ArrayList<>();
            ClipData clip=source.getClipData();
            if(clip!=null)for(int i=0;i<clip.getItemCount()&&list.size()<5;i++){
                Uri u=clip.getItemAt(i).getUri();if(u!=null)list.add(u);
            }
            if(list.isEmpty()){
                if(Intent.ACTION_SEND_MULTIPLE.equals(action)){
                    List<Uri> extra=source.getParcelableArrayListExtra(Intent.EXTRA_STREAM);if(extra!=null)list.addAll(extra);
                }else{Uri u=source.getParcelableExtra(Intent.EXTRA_STREAM);if(u!=null)list.add(u);}
            }
            String content=source.getStringExtra(Intent.EXTRA_TEXT);
            if(list.isEmpty()&&type.equals("text/plain")&&content!=null&&content.length()<=6000){
                incomingText=content;return true;
            }
            if(list.isEmpty()||list.size()>(image?4:1))throw new IllegalArgumentException();
            for(Uri u:list)if(!"content".equals(u.getScheme()))throw new IllegalArgumentException();
            Intent selected=new Intent();incomingDocument=!image;
            if(image){
                ClipData data=ClipData.newRawUri("image",list.get(0));
                for(int i=1;i<list.size();i++)data.addItem(new ClipData.Item(list.get(i)));selected.setClipData(data);
            }else selected.setData(list.get(0));
            incoming=selected;return true;
        }catch(Exception e){a.toast("分享内容无效，每次最多 4 张图片或 1 个文档");return false;}
    }
    boolean hasShare(){return incoming!=null||incomingText!=null;}
    void apply(){
        if(!hasShare()||a.page!=2||!a.authorized)return;
        if(a.sending||a.preparing||selected()!=null||!a.selected().isEmpty()){a.toast("当前草稿已有附件或正在发送，请选择其他会话");return;}
        if(incomingText!=null){
            if(a.compose.length()+incomingText.length()>6000){a.toast("草稿字数过多，请换一条会话");return;}
            a.compose.append(incomingText);incomingText=null;return;
        }
        Intent data=incoming;incoming=null;
        if(incomingDocument){epoch=a.epoch;result(80,data);}else a.receiveImages(data);
    }
    void paste(){
        try{
            ClipData clip=a.getSystemService(ClipboardManager.class).getPrimaryClip();
            if(clip!=null&&clip.getItemCount()>0&&clip.getItemAt(0).getUri()!=null){
                a.receiveImages(new Intent().setData(clip.getItemAt(0).getUri()));return;
            }
        }catch(Exception ignored){}
        a.toast("剪贴板没有可读取的图片，请从相册选择");
    }
    JSONObject export;
    final Map<String,Doc> docs=new HashMap<>();
    static final class Doc{
        String name,id=UUID.randomUUID().toString();byte[] data;
        JSONObject json(){return obj("name",name,"bytes",Base64.getEncoder().encodeToString(data));}
    }
    Transfers(Tools owner){tools=owner;a=owner.a;}
    void clear(){docs.clear();export=null;incoming=null;incomingText=null;}
    Doc selected(){return docs.get(a.active);}
    void choose(){
        if(a.sending||a.preparing||!a.authorized)return;
        LinearLayout box=tools.pane("添加到消息");
        if(selected()==null)tools.item(box,"照片和截图","最多 4 张",()->{tools.close();a.pickImages();});
        if(selected()==null)tools.item(box,"粘贴图片","仅在点按时读取剪贴板",()->{tools.close();paste();});
        if(a.selected().isEmpty())tools.item(box,"文档","单个 PDF、Markdown 或 TXT，最多 8 MB",()->{
            tools.close();
            if(docs.size()>=3&&selected()==null){a.toast("请先处理其他会话中的文档草稿");return;}
            epoch=a.epoch;
            Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            try{a.startActivityForResult(i,80);}catch(Exception e){a.toast("请启用系统文件选择器");}
        });
        tools.item(box,"会话文件与图表","查看电脑共享的结果",this::shelf);
    }
    void result(int code,Intent data){
        if(epoch!=a.epoch||a.page!=2||!a.authorized||data==null||data.getData()==null)return;
        Uri uri=data.getData();if(!"content".equals(uri.getScheme()))return;
        if(code==81&&export!=null){JSONObject row=export;export=null;download(row,uri);return;}
        if(code!=80||a.sending||!a.selected().isEmpty())return;
        int mark=epoch;a.preparing=true;a.controls();a.queueStatus.setText("正在读取文档…");
        a.pool.execute(()->{
            Doc doc=new Doc();
            try{
                ContentResolver cr=a.getContentResolver();
                try(Cursor row=cr.query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
                    if(row!=null&&row.moveToFirst())doc.name=row.getString(0);
                }
                if(doc.name==null||!doc.name.toLowerCase(Locale.ROOT).matches(".+\\.(txt|pdf|md)"))throw new IOException();
                doc.name=doc.name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]","_");
                if(doc.name.length()>115)doc.name="文档"+doc.name.substring(doc.name.lastIndexOf('.'));
                try(InputStream in=cr.openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] bytes=new byte[32768];int n;
                    while((n=in.read(bytes))!=-1){if(out.size()+n>8388608)throw new IOException();out.write(bytes,0,n);}
                    if(out.size()<1)throw new IOException();doc.data=out.toByteArray();
                }
            }catch(Exception e){doc.data=null;}
            a.ui.post(()->{
                if(mark!=a.epoch)return;
                if(doc.data!=null&&a.authorized)docs.put(a.active,doc);else a.toast("请选择 8 MB 以内的 PDF、MD 或 TXT 文件");
                a.preparing=false;a.controls();a.drawStrip();tools.status();
            });
        });
    }
    void badge(LinearLayout strip){
        Doc doc=selected();if(doc==null)return;
        a.flex(strip,a.line(doc.name,14,INK,true));a.gap(strip,8);
        TextView x=a.fit(strip,a.chip("移除",WARN,GOLD));a.pad(x,12,10);x.setOnClickListener(v->{
            if(!a.sending){docs.remove(a.active);a.drawStrip();a.controls();}
        });
    }
    void link(String path){
        if(path==null||path.isEmpty()||path.length()>4000||!a.authorized||a.opening)return;
        String[] parts=path.replace('\\','/').split("/");
        if(parts.length==0)return;
        String name=parts[parts.length-1].replaceFirst("(#L|:)\\d+.*$","");
        tools.call("/files",obj("thread",a.active),r->{
            String dir=r.optString("dir");
            JSONArray rows=r.optJSONArray("rows");
            List<JSONObject> matches=new ArrayList<>();
            for(int i=0;rows!=null&&i<rows.length();i++){
                JSONObject row=rows.optJSONObject(i);
                String filename=row.optString("name");
                if(name.equalsIgnoreCase(filename)||name.equalsIgnoreCase(filename.replaceFirst("^[0-9a-f]{8}-[0-9a-f]{3}-","")))matches.add(row);
            }
            if(matches.size()==1){
                JSONObject row=matches.get(0);
                if(path.replace('\\','/').equalsIgnoreCase(dir.replace('\\','/')+"/"+row.optString("name"))||
                   path.equalsIgnoreCase(row.optString("name"))){openShared(row);return;}
            }
            LinearLayout box=tools.pane(matches.isEmpty()?"文件还未共享":"选择文件版本");
            tools.note(box,path);
            for(JSONObject row:matches)tools.item(box,row.optString("name"),a.time(row.optLong("at")),()->openShared(row));
            if(!dir.isEmpty())tools.item(box,"请 Codex 取回","填入草稿，确认后发送",()->request(path,dir));
            tools.item(box,"复制路径","",()->{tools.copy(path);tools.close();});
            tools.item(box,"浏览本会话文件","",this::shelf);
        });
    }
    void request(String path,String dir){
        if(a.sending||a.preparing||a.compose==null||!a.authorized)return;
        String existing=a.compose.getText().toString();
        if(!existing.trim().isEmpty()||!a.selected().isEmpty()||selected()!=null){a.toast("请先处理当前草稿");return;}
        String text="请把"+(path.isEmpty()?"本次需要查看的结果文件":"此文件 "+JSONObject.quote(path))+
            " 复制到笔记本本会话共享目录 "+JSONObject.quote(dir)+"，保留原件。如果在 Ubuntu，请通过已有 SSH 连接取回。完成后请给出共享副本的链接。";
        tools.close();a.compose.setText(text);a.compose.setSelection(text.length());a.remember();
    }
    boolean textFile(JSONObject row){
        return row.optLong("size")<=262144&&row.optString("name").toLowerCase(Locale.ROOT).matches(".+\\.(txt|md|log|csv|tsv|json)");
    }
    void openShared(JSONObject row){
        if(textFile(row)||row.optString("name").toLowerCase(Locale.ROOT).matches(".+\\.(png|jpg|jpeg|webp)")&&row.optLong("size")<=3000000){
            tools.close();download(row,null);
        }else options(row);
    }
    void shelf(){
        tools.call("/files",obj("thread",a.active),r->{
            LinearLayout box=tools.pane("文件与图表");

            tools.item(box,"请 Codex 发来结果","",()->request("",r.optString("dir")));
            tools.item(box,"最近下载","",this::recent);
            JSONArray rows=r.optJSONArray("rows");
            if(rows.length()==0)tools.note(box,"暂无共享文件");
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.optJSONObject(i);
                tools.item(box,row.optString("name"),String.format(Locale.ROOT,"%.1f MB · %s",row.optLong("size")/1048576.0,a.time(row.optLong("at"))),()->options(row));
            }
        });
    }
    void recent(){
        LinearLayout box=tools.pane("最近下载");
        JSONArray data=DownloadNotice.recent(a);int count=0;
        tools.note(box,"本会话保存在手机上的文件。点按文件名打开，文件移动或删除后可能需要重新下载。");
        for(int i=0;i<data.length();i++){
            JSONObject row=data.optJSONObject(i);
            if(row==null||!a.active.equals(row.optString("thread")))continue;
            Uri uri=Uri.parse(row.optString("uri"));
            if(!"content".equals(uri.getScheme()))continue;
            String name=row.optString("name");count++;
            tools.item(box,name,a.time(row.optLong("at"))+" · 打开文件",()->OpenDownload.open(a,uri,name));
        }
        if(count==0)tools.note(box,"还没有保存过这条会话的文件。");
        tools.item(box,"文件与图表","浏览电脑已分享的文件",this::shelf);
    }
    void chooseSaveLocation(){
        if(export==null||epoch!=a.epoch||a.page!=2||!a.authorized)return;
        String name=export.optString("name");
        Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(OpenDownload.mime(name))
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,name)
            .addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try{a.startActivityForResult(i,81);}catch(Exception e){export=null;a.toast("无法打开文件选择器");}
    }
    void options(JSONObject row){
        LinearLayout box=tools.pane("文件操作");String name=row.optString("name");tools.note(box,name);
        if(name.toLowerCase(Locale.ROOT).matches(".+\\.(png|jpg|jpeg|webp)")&&row.optLong("size")<=3000000)
            tools.item(box,"预览图片","双指缩放",()->{tools.close();download(row,null);});
        if(textFile(row))tools.item(box,"预览文字","",()->openShared(row));
        tools.item(box,"保存到手机","选择保存位置",()->{
            if(a.opening){a.toast("请先等待当前文件接收完成");return;}
            epoch=a.epoch;export=row;tools.close();
            if(android.os.Build.VERSION.SDK_INT>=33&&!Watcher.allowed(a)&&!tools.prefs.getBoolean("downloadPermissionAsked",false)){
                tools.prefs.edit().putBoolean("downloadPermissionAsked",true).apply();
                a.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},82);
            }else chooseSaveLocation();
        });
    }
    void download(JSONObject row,Uri destination){
        final String id=a.active;final int mark=a.epoch;Transport pc=a.pc;
        if(a.opening)return;
        a.opening=true;a.queueStatus.setText("正在接收文件…");
        final String name=row.optString("name");
        final DownloadNotice notice=destination==null?null:new DownloadNotice(a,id,destination,name);
        if(notice!=null)notice.progress(0);
        a.pool.execute(()->{
            try{
                int size=row.getInt("size");if(size<1||size>67108864)throw new IOException();
                ByteArrayOutputStream preview=destination==null?new ByteArrayOutputStream():null;
                DownloadStream.receive(size,destination==null?preview:a.getContentResolver().openOutputStream(destination,"wt"),
                    pos->pc.post("/files",obj("thread",id,"ref",row.getString("ref"),"offset",pos)),
                    pct->{
                        if(notice!=null)notice.progress(pct);
                        a.ui.post(()->{if(a.epoch==mark)a.queueStatus.setText("接收文件 · "+pct+"%");});
                    });
                if(notice!=null)notice.finish(true);
                String content=preview!=null&&textFile(row)?new String(preview.toByteArray(),java.nio.charset.StandardCharsets.UTF_8):null;
                Bitmap bmp=preview==null||content!=null?null:Pictures.decode(ImageDecoder.createSource(java.nio.ByteBuffer.wrap(preview.toByteArray())),2560);
                a.ui.post(()->{
                    if(a.epoch!=mark)return;a.opening=false;tools.status();
                    if(content!=null&&a.authorized&&!a.paused){
                        LinearLayout box=tools.pane("阅读文档");
                        tools.item(box,name,"文件操作",()->options(row));
                        TextView body=a.add(box,a.txt(content,16,INK,false));body.setLineSpacing(a.dp(4),1);body.setTextIsSelectable(true);
                        return;
                    }
                    if(bmp!=null&&a.authorized&&!a.paused){a.displayImage(bmp);return;}
                    if(destination==null||!a.authorized||a.paused)return;
                    if(tools.sheet!=null&&tools.sheet.isShowing()||tools.handover.busy){a.toast("下载完成 · 可在最近下载中打开");return;}
                    LinearLayout done=tools.pane("下载完成");tools.note(done,name);
                    a.add(done,a.button("打开文件",true,v->{tools.close();OpenDownload.open(a,destination,name);}));
                    a.gap(done,10);
                    tools.item(done,"最近下载","查看本会话已保存的文件",this::recent);
                });
            }catch(Exception e){
                if(notice!=null)notice.finish(false);
                a.ui.post(()->{if(a.epoch==mark){a.opening=false;tools.status();a.toast("未能完整接收文件，请重新下载");}});
            }
        });
    }
}
