package top.wquan0717.codexpocket;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.os.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class Watcher extends Service {
    static final String WATCH="notify";
    static final String ASK="assist.enabled";
    static Set<String> assistants(Context c){
        Set<String> enabled=new LinkedHashSet<>(prefs(c).getStringSet(ASK,Collections.emptySet()));
        enabled.retainAll(ids(c));return enabled;
    }
    static final String SMART="assist.mobile", AUTO="assist.auto";
    static Set<String> smart(Context c){
        Set<String> current=new LinkedHashSet<>();
        if(prefs(c).getBoolean(AUTO,false))current.addAll(prefs(c).getStringSet(SMART,Collections.emptySet()));
        current.removeAll(assistants(c));return current;
    }
    static Set<String> watched(Context c){
        Set<String> all=ids(c);all.addAll(smart(c));return all;
    }
    static final int PIN=9007;
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("pocket",0);}
    static Set<String> ids(Context c){return new LinkedHashSet<>(prefs(c).getStringSet(WATCH,Collections.emptySet()));}
    static boolean allowed(Context c){return c.getSystemService(NotificationManager.class).areNotificationsEnabled()&&
        (Build.VERSION.SDK_INT<33||c.checkSelfPermission("android.permission.POST_NOTIFICATIONS")==PackageManager.PERMISSION_GRANTED);}
    static void update(Context c){
        Intent i=new Intent(c,Watcher.class);
        if(watched(c).isEmpty()||!allowed(c)||!Store.saved(c))c.stopService(i);
        else c.startForegroundService(i);
    }
    private final ScheduledExecutorService jobs=Executors.newSingleThreadScheduledExecutor();
    private final Map<String,String> prior=new HashMap<>();
    private volatile boolean closed;
    private int failures;
    private Transport pc;
    private NotificationManager nm;
    private Notification.Builder builder(String channel,String title,String thread){
        Intent i=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra("watch",thread);
        PendingIntent tap=PendingIntent.getActivity(this,thread.hashCode(),i,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,channel).setSmallIcon(R.drawable.notice).setContentTitle(title)
            .setContentText("Codex Pocket · 打开应用查看").setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(tap);
    }
    @Override public void onCreate(){
        super.onCreate();nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("link","后台消息连接",NotificationManager.IMPORTANCE_LOW));
        nm.createNotificationChannel(new NotificationChannel("tasks","任务与消息",NotificationManager.IMPORTANCE_DEFAULT));
        Intent stop=new Intent(this,Watcher.class).setAction("stop");
        PendingIntent action=PendingIntent.getService(this,8,stop,PendingIntent.FLAG_IMMUTABLE);
        Notification n=builder("link","正在接收会话提醒","").setOngoing(true).setShowWhen(false)
            .addAction(new Notification.Action.Builder(null,"关闭全部提醒",action).build()).build();
        startForeground(PIN,n);
        jobs.scheduleWithFixedDelay(this::check,0,20,TimeUnit.SECONDS);
    }
    @Override public int onStartCommand(Intent i,int flags,int id){
        if(i!=null&&"stop".equals(i.getAction())){prefs(this).edit().remove(WATCH).remove(ASK).remove(SMART).putBoolean(AUTO,false).apply();stopSelf();return START_NOT_STICKY;}
        return START_NOT_STICKY;
    }
    private void alert(String id,String title){
        if(!closed&&allowed(this))nm.notify("events",id.hashCode(),builder("tasks",title,id).setAutoCancel(true).build());
    }
    private void check(){
        try{
            Set<String> selected=watched(this);
            if(closed||selected.isEmpty()||!allowed(this)||!Store.saved(this)){stopSelf();return;}
            prior.keySet().retainAll(selected);
            if(pc==null)pc=Store.load(this);
            Set<String> assistants=assistants(this);
            JSONArray rows=pc.post("/watch",new JSONObject().put("ids",new JSONArray(selected)).put("assistIds",new JSONArray(assistants)).put("phoneQuestions",new JSONArray(smart(this)))).getJSONArray("rows");
            if(failures>=5)nm.cancel("events",0);
            failures=0;
            Set<String> returned=new HashSet<>();
            for(int i=0;i<rows.length();i++){
                JSONObject r=rows.getJSONObject(i);String id=r.getString("id");
                returned.add(id);
                if((!ids(this).contains(id)&&!(smart(this).contains(id)&&r.optBoolean("assistPending")))||"unknown".equals(r.optString("state")))continue;
                String s=r.optString("state"),key=r.optString("turn")+"|"+s+"|"+r.optString("request");
                if(r.has("asyncKey")){s="question";key="async|"+r.optString("asyncKey");}
                else if(r.has("stalled")){s="stalled";key="queue|"+r.optString("stalled");}
                else if(r.optBoolean("queued")&&s.equals("completed")){s="queued";key+="|queued";}
                String prev=prior.put(id,key);
                if(prev==null)prev=prefs(this).getString("event."+id,null);
                if(!key.equals(prev))prefs(this).edit().putString("event."+id,key).apply();
                if(key.equals(prev))continue;
                if(s.equals("approval"))alert(id,"有操作等待确认");
                else if(s.equals("question"))alert(id,r.optBoolean("assistPending")?"提问助手 · 打开后直接回答本轮":"Codex 有问题需要回答");
                else if(s.equals("stalled"))alert(id,"消息仍在排队，点开检查桌面会话");
                else if(prev!=null&&s.equals("completed"))alert(id,"任务已完成");
                else if(prev!=null&&s.equals("failed"))alert(id,"任务执行异常");
                else if(prev!=null&&s.equals("interrupted"))alert(id,"任务已停止");
            }
            selected.removeAll(returned);
            if(!selected.isEmpty()){
                SharedPreferences.Editor remove=prefs(this).edit();for(String id:selected)remove.remove("event."+id);remove.apply();
                Set<String> left=ids(this);left.removeAll(selected);
                assistants=assistants(this);assistants.removeAll(selected);
                prefs(this).edit().putStringSet(WATCH,left).putStringSet(ASK,assistants).apply();
                Set<String> auto=smart(this);auto.removeAll(selected);
                prefs(this).edit().putStringSet(SMART,auto).apply();
                if(watched(this).isEmpty())stopSelf();
            }
        }catch(Exception e){
            if(++failures==5)alert("","持续无法连接电脑，请检查网络与托盘");
            if(e instanceof Transport.Failure&&(((Transport.Failure)e).status==401||((Transport.Failure)e).status==410)){alert("","电脑登记或配对已失效");stopSelf();}
        }
    }
    @Override public void onDestroy(){
        closed=true;jobs.shutdownNow();Transport t=pc;if(t!=null)new Thread(t.relay::close).start();
        stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();
    }
    @Override public IBinder onBind(Intent i){return null;}
}
