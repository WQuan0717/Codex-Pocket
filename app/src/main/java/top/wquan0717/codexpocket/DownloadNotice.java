package top.wquan0717.codexpocket;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.SystemClock;
import java.util.UUID;
import org.json.*;

final class DownloadNotice {
    private static final String CHANNEL="downloads",RECENT="saved.files";
    private final Context app;
    private final String tag="download."+UUID.randomUUID(),name,thread;
    private final Uri uri;
    private final NotificationManager nm;
    private long last;
    private final int generation;
    private static int reset;
    DownloadNotice(Context c,String thread,Uri uri,String name){
        app=c.getApplicationContext();this.uri=uri;this.name=name;this.thread=thread;
        nm=app.getSystemService(NotificationManager.class);
        synchronized(DownloadNotice.class){generation=reset;}
        try{
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"文件下载",NotificationManager.IMPORTANCE_LOW));
        }catch(RuntimeException ignored){}
    }
    static JSONArray recent(Context app){
        try{return new JSONArray(Watcher.prefs(app).getString(RECENT,"[]"));}
        catch(Exception ignored){return new JSONArray();}
    }
    private static void release(Context app,Uri uri){
        try{app.getContentResolver().releasePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);}
        catch(RuntimeException ignored){}
    }
    static synchronized void forget(Context app){
        reset++;
        JSONArray data=recent(app);
        for(int i=0;i<data.length();i++){
            JSONObject row=data.optJSONObject(i);
            if(row!=null)release(app,Uri.parse(row.optString("uri")));
        }
        Watcher.prefs(app).edit().remove(RECENT).apply();
    }
    private void remember(){
        try{
            try{app.getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);}
            catch(RuntimeException ignored){} // Some document providers only support a temporary grant.
            JSONArray data=recent(app),next=new JSONArray();
            next.put(Tools.obj("name",name,"thread",thread,"uri",uri.toString(),"at",System.currentTimeMillis()));
            for(int i=0;i<data.length();i++){
                JSONObject old=data.optJSONObject(i);
                if(old==null||old.optString("uri").equals(uri.toString()))continue;
                if(next.length()<16)next.put(old);
                else release(app,Uri.parse(old.optString("uri")));
            }
            Watcher.prefs(app).edit().putString(RECENT,next.toString()).apply();
        }catch(RuntimeException ignored){}
    }
    private Notification.Builder base(String title){
        return new Notification.Builder(app,CHANNEL).setSmallIcon(R.drawable.notice)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
            .setContentTitle(title).setContentText(name).setShowWhen(false);
    }
    void progress(int percent){
        long now=SystemClock.elapsedRealtime();
        if(percent>0&&now-last<450)return;
        last=now;int pct=Math.min(99,Math.max(0,percent));
        synchronized(DownloadNotice.class){
            if(generation!=reset)return;
            try{
                if(Watcher.allowed(app))nm.notify(tag,1,base("正在下载 · "+pct+"%")
                    .setCategory(Notification.CATEGORY_PROGRESS).setProgress(100,pct,false).setOngoing(true).build());
            }catch(RuntimeException ignored){}
        }
    }
    void finish(boolean ok){
        synchronized(DownloadNotice.class){
            if(generation!=reset)return;
            if(ok)remember();
            try{
                if(!Watcher.allowed(app)){nm.cancel(tag,1);return;}
                Notification.Builder b=base(ok?"下载完成 · 点按打开":"下载未完成 · 请重新下载")
                    .setShowWhen(true).setAutoCancel(true).setOngoing(false);
                if(ok){
                    Intent i=new Intent(app,OpenDownload.class).setData(uri).putExtra("name",name)
                        .setAction(tag).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    PendingIntent tap=PendingIntent.getActivity(app,0,i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
                    b.setContentIntent(tap).addAction(new Notification.Action.Builder(null,"打开文件",tap).build());
                }
                nm.notify(tag,1,b.build());
            }catch(RuntimeException ignored){try{nm.cancel(tag,1);}catch(RuntimeException ignoredAgain){}}
        }
    }
}
