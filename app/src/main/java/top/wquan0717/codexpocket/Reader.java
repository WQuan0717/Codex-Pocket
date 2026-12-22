package top.wquan0717.codexpocket;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.*;
import android.net.Uri;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;

// One isolated, offline document. No native JavaScript objects, arbitrary file
// access or external requests. All user content enters through renderPocket.
@SuppressLint("SetJavaScriptEnabled")
final class Reader extends WebView {
    private final MainActivity host;
    private static final String ORIGIN="https://pocket.invalid/";
    private boolean ready,closed;
    boolean wide,archive;
    JSONObject focus;
    Collection<JSONObject> rows;
    private final Runnable track=this::reading;
    @Override protected void onScrollChanged(int x,int y,int oldX,int oldY){
        super.onScrollChanged(x,y,oldX,oldY);
        if(ready&&!closed&&!archive){removeCallbacks(track);postDelayed(track,370);}
    }
    void reading(){
        if(!ready||closed||archive||wide||host.reader!=this)return;
        String thread=host.active;
        evaluateJavascript("window.positionPocket&&window.positionPocket()",raw->{
            try{
                if(!closed&&host.reader==this)host.tools.position(thread,new JSONObject(raw));
            }catch(Exception ignored){}
        });
    }
    boolean collapse(){
        if(!wide)return false;fitTable(false);evaluateJavascript("window.closeSheet()",null);return true;
    }
    private String pending;
    Reader(MainActivity owner){
        super(owner);host=owner;
        setBackgroundColor(Ui.BG);
        WebSettings settings=getSettings();
        settings.setSupportZoom(true);settings.setBuiltInZoomControls(true);settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setTextZoom(Math.round(100*getResources().getConfiguration().fontScale));
        setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
                String url=request.getUrl().toString();
                if(url.startsWith(ORIGIN)){
                    String path=url.substring(ORIGIN.length());
                    if(path.matches("(?:fonts/)?[a-zA-Z0-9_.-]+\\.(html|js|css|woff2)")&&!path.contains("..")){
                        String type=path.endsWith(".html")?"text/html":path.endsWith(".js")?"application/javascript":
                            path.endsWith(".css")?"text/css":"font/woff2";
                        try{return new WebResourceResponse(type,type.startsWith("font")?null:"UTF-8",getResources().getAssets().open("reader/"+path));}
                        catch(IOException ignored){}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView v,String url){
                if(!closed&&url.equals(ORIGIN+"index.html")){ready=true;flush();}
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){
                if(!closed&&request.isForMainFrame())navigate(request.getUrl());
                return true;
            }
        });
        loadUrl(ORIGIN+"index.html");
    }
    private void fitTable(boolean on){
        wide=on;
        if(!archive&&host.reader==this&&host.page==2){
            for(int i=0;i<host.root.getChildCount();i++){
                android.view.View v=host.root.getChildAt(i);
                if(v!=this)v.setVisibility(on?GONE:VISIBLE);
            }
        }
    }
    private void navigate(Uri uri){
        String url=uri.toString();
        if(url.equals("pocket://wide")){fitTable(true);return;}
        if(url.equals("pocket://narrow")){fitTable(false);return;}
        if(url.startsWith("pocket://menu/")&&rows!=null){
            for(JSONObject m:rows)if(m.optString("id").equals(uri.getLastPathSegment())){host.tools.actions(m);break;}
            return;
        }
        if(url.equals("pocket://earlier")){host.fetch(true);return;}
        if(url.equals("pocket://path")){
            evaluateJavascript("window.pocketPath",raw->{
                if(closed)return;
                try{host.tools.files.link(new JSONArray("["+raw+"]").getString(0));}catch(Exception ignored){}
            });
            return;
        }
        if(url.equals("pocket://copy")){
            evaluateJavascript("window.pocketCopy",value->{
                if(closed)return;
                try{
                    String text=new JSONArray("["+value+"]").getString(0);
                    host.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Codex Pocket",text));
                    if(android.os.Build.VERSION.SDK_INT<33)host.toast("已复制");
                }catch(Exception ignored){host.toast("无法复制，请长按选择文字");}
            });
            return;
        }
        if(url.matches("pocket://image/[a-f0-9]{64}")){host.historyImage(uri.getLastPathSegment());return;}
        if(!("https".equals(uri.getScheme())||"http".equals(uri.getScheme()))||uri.getHost()==null||uri.getUserInfo()!=null)return;
        new AlertDialog.Builder(host).setTitle("在浏览器中打开？").setMessage(url)
            .setPositiveButton("打开",(d,w)->{
                if(closed)return;
                try{host.startActivity(new Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE));}
                catch(Exception e){host.toast("无法打开此链接");}
            }).setNegativeButton("取消",null).show();
    }
    void render(Collection<JSONObject> items,boolean older,boolean more,String notice){
        try{
            JSONObject state=new JSONObject().put("messages",new JSONArray(items)).put("older",older).put("more",more).put("notice",notice);
            rows=items;state.put("night",host.night).put("focus",focus);focus=null;
            pending=Base64.getEncoder().encodeToString(state.toString().getBytes(StandardCharsets.UTF_8));
            flush();
        }catch(JSONException e){host.toast("消息格式异常，请刷新会话");}
    }
    private void flush(){
        if(ready&&!closed&&pending!=null){
            evaluateJavascript("window.renderPocket('"+pending+"')",v->{if(!closed&&!archive){removeCallbacks(track);postDelayed(track,480);previews();}});pending=null;
        }
    }
    final Set<String> requested=new HashSet<>();
    private void previews(){
        if(host.reader!=this||host.paused||!host.authorized||requested.size()>=8)return;
        evaluateJavascript("window.previewTargets()",value->{
            if(closed||host.reader!=this||!host.authorized||host.paused||host.pc==null)return;
            String id=host.active;
            Transport pc=host.pc;
            List<String> wanted=new ArrayList<>();
            try{
                JSONArray paths=new JSONArray(value);
                for(int i=0;i<paths.length()&&requested.size()<8;i++){
                    String path=paths.optString(i);
                    String test=path.replace('\\','/').toLowerCase(Locale.ROOT);
                    if(test.contains("/"+id.toLowerCase(Locale.ROOT)+"/out/")&&requested.add(path))wanted.add(path);
                }
            }catch(Exception ignore){return;}
            if(wanted.isEmpty())return;
            host.pool.execute(()->{
                try{
                    JSONObject listing=pc.post("/files",Tools.obj("thread",id));
                    String folder=listing.getString("dir").replace('\\','/')+"/";
                    JSONArray rows=listing.getJSONArray("rows");
                    for(String path:wanted){
                        if(closed)return;
                        for(int i=0;i<rows.length();i++){
                            JSONObject row=rows.getJSONObject(i);
                            if(!path.replace('\\','/').equalsIgnoreCase(folder+row.getString("name")))continue;
                            if(row.getInt("size")>524288)break;
                            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                            DownloadStream.receive(row.getInt("size"),bytes,
                                pos->pc.post("/files",Tools.obj("thread",id,"ref",row.getString("ref"),"offset",pos)),percent->{});
                            android.graphics.Bitmap bitmap=Pictures.decode(android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes.toByteArray())),640);
                            bytes.reset();
                            try{bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG,83,bytes);}finally{bitmap.recycle();}
                            String data=Base64.getEncoder().encodeToString(bytes.toByteArray());
                            host.ui.post(()->{
                                if(!closed&&!host.paused&&host.reader==this&&host.authorized&&host.active.equals(id))
                                    evaluateJavascript("window.previewFile("+JSONObject.quote(path)+",'"+data+"')",null);
                            });
                            break;
                        }
                    }
                }catch(Exception ignore){/* The file action remains available. */}
            });
        });
    }
    void seek(JSONObject target){
        if(ready&&!closed)evaluateJavascript("window.focusPocket("+JSONObject.quote(target.optString("id"))+","+target.optInt("offset")+")",null);
    }
    void bottom(){if(ready&&!closed)evaluateJavascript("window.scrollPocket()",null);}
    void dispose(){closed=true;removeCallbacks(track);pending=null;stopLoading();destroy();}
}
