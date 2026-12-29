package top.wquan0717.codexpocket;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import java.text.*;
import java.util.function.Consumer;
import org.json.*;
import static top.wquan0717.codexpocket.Ui.*;

final class Tools {
    final MainActivity a;
    final SharedPreferences prefs;
    final Transfers files;
    final Handover handover;
    final QuestionAssistant assistant;
    JSONObject state,thread,verification;
    JSONArray pending=new JSONArray();
    int verifyEpoch;
    String toOpen="",notifyTarget="";
    Dialog sheet,preview,taskSheet;
    LinearLayout taskBody;
    boolean writing,synced;
    private final Runnable clock=new Runnable(){public void run(){if(a.page==2){status();a.ui.postDelayed(this,1000);}}};
    Tools(MainActivity owner){a=owner;prefs=Watcher.prefs(a);files=new Transfers(this);handover=new Handover(this);assistant=new QuestionAssistant(this);}
    static JSONObject obj(Object... v){
        JSONObject o=new JSONObject();
        try{for(int i=0;i<v.length;i+=2)o.put((String)v[i],v[i+1]);}catch(Exception e){throw new IllegalArgumentException(e);}
        return o;
    }
    void reset(){
        assistant.reset();
        handover.reset();
        a.ui.removeCallbacks(clock);close();if(preview!=null)preview.dismiss();preview=null;
        state=null;thread=null;verification=null;pending=new JSONArray();writing=false;synced=false;
    }
    void forget(){
        DownloadNotice.forget(a);
        prefs.edit().clear().apply();a.stopService(new Intent(a,Watcher.class));
        a.getSystemService(NotificationManager.class).cancelAll();files.clear();
    }
    QuickBar quick;
    void open(JSONObject t){
        thread=t;state=t.optJSONObject("meta");a.ui.removeCallbacks(clock);a.ui.post(clock);
        a.queueStatus.setOnClickListener(v->{
            JSONObject q=state==null?null:state.optJSONObject("asyncQuestion");
            if(q!=null&&a.authorized)approval(q);
            else if(state!=null&&state.optJSONObject("prompt")!=null&&a.authorized)approval(state.optJSONObject("prompt"));
            else tasks();
        });
        a.queueStatus.setMinHeight(a.dp(30));
        a.queueStatus.setMaxLines(2);

    }
    void update(JSONObject r){
        synced=true;
        if(r.has("state"))state=r.optJSONObject("state");
        assistant.update();
        if(state!=null&&thread!=null)try{
            thread.put("meta",state);
            for(String k:new String[]{"managed","role","seat","profile"})if(state.has(k))thread.put(k,state.opt(k));
        }catch(Exception ignored){}
        if(r.has("pending"))pending=r.optJSONArray("pending");
        status();
        if(state!=null&&sheet!=null&&sheet==taskSheet&&taskBody!=null&&sheet.isShowing()&&!a.paused){
            taskBody.removeAllViews();renderTasks(taskBody);
        }
    }
    void status(){
        assistant.tick();
        if(a.page!=2||a.paused||a.opening||a.preparing||a.sending||!a.authorized||"未连接".contentEquals(a.signal.getText())||writing||handover.busy)return;
        if(!synced)return;
        quick.draw(state!=null?state:new JSONObject(),pending);
    }
    void call(String route,JSONObject payload,Consumer<JSONObject> ok){
        int epoch=a.epoch;Transport pc=a.pc;if(pc==null)return;
        boolean write=route.equals("/control")||route.equals("/create");
        if(write&&(writing||handover.busy)){a.toast("上一个操作还在提交");return;}
        if(write&&a.page==2&&state!=null&&state.has("seat"))try{payload.put("seat",state.optString("seat"));}catch(Exception ignored){}
        if(write){writing=true;if(a.page==2)a.queueStatus.setText("正在提交…");}
        a.pool.execute(()->{
            try{
                JSONObject r=pc.post(route,payload);a.ui.post(()->{
                    if(payload.optBoolean("restore")&&"delete".equals(payload.optString("action"))){
                        if(epoch==a.epoch)writing=false;
                        if(a.pc==pc||a.pc==null)ok.accept(r);
                        return;
                    }
                    if(a.epoch!=epoch)return;
                    if(write)writing=false;
                    if(!a.isFinishing()&&!a.paused)ok.accept(r);
                    if(write&&a.page==2){a.revision="";a.later(150);}
                });
            }catch(Exception e){a.ui.post(()->{
                if(epoch!=a.epoch)return;
                if(write){writing=false;a.revision="";a.later(300);}
                if(!a.paused){
                    int code=e instanceof Transport.Failure?((Transport.Failure)e).status:0;
                    if("answerAssist".equals(payload.optString("action"))){
                        a.toast(code==409||code==412?"问题已失效，请查看最新状态":"交付结果未知，请查看会话。不会重复排队。");
                    }else if("replyAsync".equals(payload.optString("action"))){
                        if(code==409||code==412)a.toast("问题已更新或已有回答，请核对原会话。");
                        else if(code==400||code==413)a.toast("请检查回答是否完整，或缩短内容。");
                        else a.toast("未确认送达，请先核对原会话和队列。");
                    }else a.toast(code==409?"状态已变化或会话由桌面控制，请刷新后核对。":a.error(e,false));
                }
            });}
        });
    }
    void close(){if(sheet!=null)sheet.dismiss();sheet=null;taskSheet=null;taskBody=null;}
    LinearLayout pane(String title){
        close();Dialog d=new Dialog(a);sheet=d;d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout base=a.col();base.setBackground(a.box(PAPER,24));a.pad(base,18,14);
        LinearLayout top=a.add(base,a.row());a.flex(top,a.txt(title,19,INK,true));
        TextView x=a.fit(top,a.txt("关闭",14,SEA,true));a.pad(x,10,10);a.press(x,LIGHT,14,v->d.dismiss());
        a.gap(base,10);ScrollView scroll=a.add(base,new ScrollView(a));LinearLayout box=a.col();scroll.addView(box);
        d.setContentView(base);
        Window w=d.getWindow();w.setBackgroundDrawableResource(android.R.color.transparent);
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        w.setDimAmount(.31f);d.show();w.setGravity(Gravity.BOTTOM);
        w.setLayout(Math.min(a.dp(560),a.getResources().getDisplayMetrics().widthPixels-a.dp(18)),-2);
        return box;
    }
    TextView item(LinearLayout box,String title,String hint,Runnable click){
        LinearLayout row=a.add(box,a.row());a.pad(row,12,12);a.press(row,BG,15,v->click.run());
        LinearLayout col=a.flex(row,a.col());TextView t=a.add(col,a.txt(title,16,INK,true));
        if(hint!=null&&!hint.isEmpty()){a.gap(col,4);a.add(col,a.label(hint));}
        a.gap(row,6);a.icon(row,"go",MUTE,17);a.gap(box,8);return t;
    }
    void note(LinearLayout box,String tip){a.add(box,a.label(tip));a.gap(box,12);}
    EditText field(LinearLayout box,String text,String hint,boolean multi){
        EditText e=a.add(box,new EditText(a));e.setTextColor(INK);e.setTextSize(16);e.setHint(hint);e.setHintTextColor(MUTE);
        e.setBackground(a.box(BG,14));a.pad(e,12,12);e.setSingleLine(!multi);e.setMaxLines(multi?7:1);
        e.setText(text);e.setSelection(e.length());a.gap(box,12);return e;
    }
    void ask(String title,String tip,String init,boolean multi,Consumer<String> ok){
        LinearLayout box=pane(title);if(!tip.isEmpty())note(box,tip);EditText e=field(box,init,"请输入内容",multi);
        a.add(box,a.button("确定",true,v->{String s=e.getText().toString().trim();if(s.isEmpty()||s.length()>(multi?6000:80)){a.toast("请确认输入长度");return;}close();ok.accept(s);}));
    }
    void confirm(String title,String tip,Runnable run){
        LinearLayout box=pane(title);note(box,tip);
        a.add(box,a.button("确认",true,v->{close();run.run();}));
    }
    void copy(String s){
        a.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Codex Pocket",s));
        if(Build.VERSION.SDK_INT<33)a.toast("已复制");
    }
    void main(){
        if(!a.authorized)return;
        LinearLayout box=pane("会话");
        item(box,"搜索与收藏","",this::reading);
        item(box,"会话文件","",files::shelf);
        item(box,"会话设置","",this::details);
    }
    void details(){
        LinearLayout box=pane("会话设置");
        reminderItem(box,a.active);
        item(box,"置顶与管理","",()->manage(thread));
        item(box,"高级操作","任务、队列和控制权",this::advanced);
    }
    void advanced(){
        LinearLayout box=pane("高级操作");
        String model=(state==null?thread:state).optString("model");
        String effort=(state==null?thread:state).optString("effort");
        note(box,Handover.mode(state!=null?state:thread)+(model.isEmpty()?"":" · "+model)+(effort.isEmpty()?"":" / "+effort));
        if(state!=null&&state.optString("role").equals("phone"))note(box,"当前权限 · "+Handover.accessLabel(state));
        item(box,"任务与队列","",this::tasks);
        handover.menu(box);
        assistant.menu(box);
        item(box,"额度与重置时间","",this::quota);
    }
    void quota(){
        call("/quota",obj(),r->{
            LinearLayout box=pane("使用额度");JSONArray windows=r.optJSONArray("windows");
            if(windows==null||windows.length()==0){note(box,"当前账户没有返回可显示的额度。");return;}
            for(int n=0;n<windows.length();n++){
                JSONObject w=windows.optJSONObject(n);int m=w.optInt("minutes");long at=w.optLong("reset");
                String range=m==0?"当前周期":m%1440==0?m/1440+" 天":m%60==0?m/60+" 小时":m+" 分钟";
                a.add(box,a.txt(range+" · 剩余 "+w.optInt("left")+"%",18,INK,true));a.gap(box,6);
                ProgressBar bar=a.add(box,new ProgressBar(a,null,android.R.attr.progressBarStyleHorizontal));bar.setProgress(w.optInt("left"));
                a.gap(box,6);note(box,at>0?new SimpleDateFormat("M 月 d 日 HH:mm",Locale.CHINA).format(new Date(at*1000))+" 重置":"未提供重置时间");
            }
            note(box,"来自笔记本上当前登录的 Codex 账号，仅显示已返回的周期。");
        });
    }
    boolean pinned(String id){return prefs.getBoolean("pin."+id,false);}
    void manage(JSONObject t){
        String id=t.optString("id");LinearLayout box=pane("管理会话");note(box,t.optString("title"));
        if(a.page==1)reminderItem(box,id);
        item(box,pinned(id)?"取消置顶":"置顶会话","仅在此手机生效",()->{
            prefs.edit().putBoolean("pin."+id,!pinned(id)).apply();close();a.drawList();
        });
        item(box,"重命名","同时修改电脑上的会话名称",()->ask("重命名","",t.optString("title"),false,name->
            call("/control",obj("action","rename","thread",id,"name",name),v->{
                try{t.put("title",name);}catch(Exception ignored){}
                if(a.page==2){a.title=name;a.threadName.setText(name);}else a.drawList();
            })));
        item(box,"新建 Pocket 会话","沿用项目 "+t.optString("project"),()->create(t,false));
        item(box,"从已有内容分支","复制当前上下文，后续独立运行",()->create(t,true));
    }
    void addMenu(){
        LinearLayout box=pane("会话");
        item(box,"新建会话","沿用已同步会话的项目",this::chooseProject);
        item(box,"管理同步会话","验证身份后选择要同步的电脑会话",a.sync::verify);
    }
    void chooseProject(){
        LinearLayout box=pane("新建 Pocket 会话");
        if(a.threads.length()==0){
            note(box,"先同步一条会话，再沿用它的项目新建会话。");
            item(box,"管理同步会话","也可在电脑管理页勾选会话并保存",a.sync::verify);
            return;
        }
        note(box,"选一条已同步的会话作为项目来源。新会话可在手机上审批、插话和停止。");
        for(int i=0;i<a.threads.length();i++){
            JSONObject t=a.threads.optJSONObject(i);
            item(box,t.optString("project"),t.optString("title"),()->create(t,false));
        }
    }
    void create(JSONObject t,boolean fork){
        ask(fork?"创建分支":"新建会话",t.optString("project")+" · 新会话将加入手机授权列表，使用工作区写入和按需审批。"+(fork?"原会话会继续独立运行。":""),
            fork?"分支 · "+t.optString("title").substring(0,Math.min(55,t.optString("title").length())):"",false,name->
            call("/create",obj("thread",t.optString("id"),"name",name,"fork",fork),r->{
                JSONObject next=r.optJSONObject("thread");if(next!=null){a.threads.put(next);a.chat(next);}
            }));
    }
    void reminderItem(LinearLayout box,String id){
        boolean enabled=Watcher.ids(a).contains(id);
        String hint=enabled&&Watcher.assistants(a).contains(id)?"同时关闭本会话的提问助手":
            !enabled&&Watcher.watched(a).isEmpty()?"常驻通知 · 每 20 秒检查一次":"";
        item(box,enabled?"关闭会话提醒":"开启会话提醒",hint,()->{
            if(enabled){enable(id,false);return;}
            if(Build.VERSION.SDK_INT>=33&&!Watcher.allowed(a)){
                close();
                notifyTarget=id;a.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},72);
            }else enable(id,true);
        });
    }
    void resumeNotifications(){
        if(Watcher.watched(a).isEmpty()||!Watcher.allowed(a))return;
        try{Watcher.update(a);}catch(Exception e){a.toast("系统暂时限制后台提醒，请重新开启");}
    }
    void enable(String id,boolean value){
        if(value&&!Watcher.allowed(a)){a.toast("请在系统设置允许通知");return;}
        Set<String> set=Watcher.ids(a);
        close();
        boolean changed=value?set.add(id):set.remove(id);
        if(!changed)return;
        SharedPreferences.Editor change=prefs.edit().putStringSet(Watcher.WATCH,set).remove("event."+id);
        if(!value){
            Set<String> enabled=Watcher.assistants(a);enabled.remove(id);
            change.putStringSet(Watcher.ASK,enabled);
            if(a.page==2&&id.equals(a.active)){a.revision="";a.later(120);}
        }
        change.apply();
        try{Watcher.update(a);a.toast(value?"本会话提醒已开启":"本会话提醒已关闭");}catch(Exception e){a.toast("后台连接未启动，请在前台重试");}
    }

    boolean autoWake(String threadId){return prefs.getBoolean("wakeDesktop."+threadId,false);}
    boolean awaitingDesktop(){
        if(state==null||!"desktop".equals(state.optString("role"))||pending==null||pending.length()==0)return false;
        String phase=state.optString("state");
        return "completed".equals(phase)||"idle".equals(phase);
    }
    String wakeHint(){
        switch(state.optString("wake")){
            case "scheduled":return "已排队 · 即将打开桌面会话";
            case "opening":case "checking":return "正在请求电脑打开会话…";
            case "requested":return "已请求电脑打开 · 等待开始";
            case "failed":case "waiting":return "队首仍未启动 · 点此处理";
            case "cooldown":return "已请求打开 · 请稍后重试";
            case "busy":return "电脑状态有变化 · 点此查看";
            default:return state.has("stalled")?"队首仍未启动 · 点此处理":"等待电脑接收 · 点此处理";
        }
    }
    void wakeChoice(LinearLayout box){
        boolean enabled=autoWake(a.active);
        item(box,enabled?"关闭自动打开原会话":"开启自动打开原会话",
            enabled?"仅对这条会话开启，关闭后对新消息生效":"仅本会话 · 消息或回答在队首停留 6 秒后检查",()->{
                String id=a.active;
                Runnable toggle=()->{prefs.edit().putBoolean("wakeDesktop."+id,!enabled).apply();tasks();};
                if(enabled)toggle.run();
                else confirm("自动打开桌面会话？","消息或回答仍在队首时，最多检查 15 分钟。等上一轮完成且会话空闲后，最多请求打开一次。笔记本可能切到前台并显示聊天内容。",toggle);
            });
    }
    void wakeNow(JSONObject entry){
        if(state==null||!awaitingDesktop()||entry!=pending.optJSONObject(0)){a.toast("队列已变化，请重新查看");return;}
        call("/control",obj("thread",a.active,"entry",entry.optString("id"),"version",entry.optString("version"),"action","wakeDesktop"),r->{
            switch(r.optString("wake")){
                case "requested":a.toast("已请求电脑打开原会话，正在核对队列");break;
                case "changed":a.toast("队列已变化，未重复发送");break;
                case "busy":a.toast("桌面状态已变化或仍有任务，未打开");break;
                case "cooldown":a.toast("刚刚已请求打开，请稍后再试");break;
                default:a.toast("未能打开，请检查电脑端 Codex");
            }
        });
    }
    void tasks(){
        if(!a.authorized)return;
        LinearLayout box=pane("任务与队列");
        taskBody=box;taskSheet=sheet;renderTasks(box);
    }
    void renderTasks(LinearLayout box){
        if(state==null){note(box,"等待同步，请稍后再试。");a.fetch(false);return;}
        String turn=state.optString("turn"),code=state.optString("state");
        String stamp=state.optLong("started")>0?" · "+a.time(state.optLong("started")*1000)+" 开始":"";
        note(box,(pending!=null&&pending.length()>0&&"completed".equals(code)?"上一轮已完成":TaskStatus.label(TaskStatus.phase(state)))+stamp+(state.optLong("duration")>0?" · 用时 "+state.optLong("duration")/1000+" 秒":""));
        if(awaitingDesktop()&&state.has("wake")){
            JSONObject head=pending.optJSONObject(0);String phase=state.optString("wake");
            TextView wait=a.add(box,a.txt(wakeHint().replace(" · 点此处理",""),16,SEA,true));a.gap(box,6);
            if("requested".equals(phase)||"opening".equals(phase)||"checking".equals(phase)||"scheduled".equals(phase)){
                note(box,"队列会自动刷新。无需再次发送，消息开始后会移出队列。");
            }else{
                item(box,"在电脑打开原会话","窗口可能切到前台 · 沿用队首消息，不重复发送",()->wakeNow(head));
                if("waiting".equals(phase)||"failed".equals(phase)||"cooldown".equals(phase))
                    note(box,"如果桌面仍未启动，请在桌面检查原会话，或点队首消息保留文字并撤回，再接管发送。");
            }
        }
        JSONObject prompt=state.optJSONObject("prompt");
        JSONObject async=state.optJSONObject("asyncQuestion");
        if(async!=null){
            JSONObject first=async.optJSONArray("questions").optJSONObject(0);
            item(box,"回答 Codex",first.optString("question"),()->approval(async)).setTextColor(SEA);
        }
        if(prompt!=null)item(box,"question".equals(prompt.optString("kind"))?"回答问题":"查看授权请求","仅处理当前这一项",()->approval(prompt));
        if(state.optBoolean("control")){
            if(prompt==null)item(box,"立即插话","把文字补充到正在执行的这一轮",()->ask("立即插话","仅发送这里的文字，图片和文档保留在草稿中。",a.compose.getText().toString(),true,s->
                call("/control",obj("thread",a.active,"action","steer","turn",turn,"text",s),ok->{
                    if(a.compose.getText().toString().trim().equals(s))a.compose.setText("");a.toast("已补充到本轮");
                })));
            item(box,"停止当前任务","已执行的操作不会自动回滚",()->confirm("停止当前任务？","已排队的消息仍可能开始执行。",()->call("/control",obj("thread",a.active,"action","stop","turn",turn),ok->a.toast("已请求停止")))).setTextColor(WARN);
        }else if(!state.optBoolean("managed")&&(pending==null||pending.length()==0)){
            note(box,"桌面同步支持回答异步问题和排队发送。停止、即时插话和审批需要手机控制。");
            item(box,"从这里创建可控制的分支","不会中断原任务",()->create(thread,true));
        }
        if(pending==null||pending.length()==0)handover.menu(box);
        a.add(box,a.txt("等待发送",16,INK,true));a.gap(box,10);
        if(pending==null||pending.length()==0)note(box,"当前没有排队消息。");
        else for(int i=0;i<pending.length();i++){
            JSONObject entry=pending.optJSONObject(i);String text=entry.optString("text");
            item(box,(i+1)+". "+(entry.optBoolean("answer")?"问题回答":entry.optInt("images")>0?"含 "+entry.optInt("images")+" 张图片":"消息"),
                text.length()>220?text.substring(0,220)+"…":text,()->queue(entry));
        }
        if("desktop".equals(state.optString("role"))&&state.has("wake"))wakeChoice(box);
    }
    void queue(JSONObject entry){
        LinearLayout box=pane("排队消息");
        note(box,entry.optString("text"));
        if(state!=null&&state.optBoolean("managed")&&!state.optBoolean("control")&&pending.optJSONObject(0)==entry)
            item(box,"启动队首消息","用于停止后没有自动启动的队列",()->change(entry,"startNext",""));
        if(entry.optBoolean("editable")&&entry.optInt("images")==0&&!entry.optBoolean("answer")){
            item(box,"撤回到输入框","",()->quick.undo(entry));
        }
        if(entry.optBoolean("editable"))item(box,"编辑文字","保留图片和排队位置",()->ask("编辑排队消息","",entry.optString("text"),true,s->change(entry,"edit",s)));
        item(box,"撤回消息","仅在尚未开始执行时生效",()->confirm("确认撤回？","这条消息将从电脑队列移除。",()->change(entry,"delete",""))).setTextColor(WARN);
    }
    void change(JSONObject entry,String action,String text){
        close();call("/control",obj("thread",a.active,"entry",entry.optString("id"),"version",entry.optString("version"),"action",action,"text",text),
            ok->a.toast("队列已更新"));
    }
    @SuppressWarnings("deprecation") void approval(JSONObject p){
        if(p.optBoolean("assistant")){assistant.show(p);return;}
        boolean question="question".equals(p.optString("kind"));
        boolean async=p.optBoolean("async");
        boolean permissions="permissions".equals(p.optString("kind"));
        LinearLayout box=pane(question?"回答 Codex":permissions?"权限请求 · 仅本轮":"审批操作 · 仅本次");
        note(box,a.title+" · "+a.project);
        final Dialog form=sheet;
        final String seat=state.optString("seat");
        JSONObject reply=obj("action",async?"replyAsync":"answer","thread",a.active,"turn",p.optString("turn"),"key",p.optString("key"));
        if(async){
            boolean desktop="desktop".equals(state.optString("role"));
            String hint=desktop?"回答会进入电脑原会话的队列。若任务仍在运行，通常会在本轮结束后读取。":
                state.optBoolean("control")?"回答会补充到正在执行的这一轮。":"回答会在原会话继续，已有消息时按顺序排队。";
            if(desktop&&autoWake(a.active))hint+=" 已开启自动打开原会话。";
            note(box,hint);
        }
        Map<String,EditText> answers=new LinkedHashMap<>();
        if(question){
            JSONArray qs=p.optJSONArray("questions");
            for(int i=0;i<qs.length();i++){
                JSONObject q=qs.optJSONObject(i);a.add(box,a.txt((qs.length()>1?(i+1)+". ":"")+q.optString("question"),16,INK,true));a.gap(box,10);
                JSONArray options=q.optJSONArray("options");EditText input=field(box,"",options==null||options.length()==0?"输入回答":"选择下方选项或输入回答",true);answers.put(q.optString("id"),input);
                if(options!=null)for(int k=0;k<options.length();k++){
                    JSONObject o=options.optJSONObject(k);String label=o.optString("label");item(box,label,o.optString("description"),()->{input.setText(label);input.setSelection(label.length());});
                }
            }
        }else{
            TextView detail=a.add(box,a.txt(p.optString("details"),14,INK,false));detail.setTextIsSelectable(true);
            detail.setTypeface(Typeface.MONOSPACE);a.gap(box,16);
        }
        if(p.optBoolean("canAccept")){
            a.add(box,a.button(question?"提交回答":permissions?"验证身份并允许本轮权限":"验证身份并仅允许本次",true,v->{
                JSONObject out=obj();try{
                    for(Map.Entry<String,EditText> e:answers.entrySet()){
                        String s=e.getValue().getText().toString().trim();if(s.isEmpty()||s.length()>4000){a.toast("请完整回答，单项上限 4000 字");return;}
                        out.put(e.getKey(),s);
                    }
                    reply.put("choice","accept").put("answers",out);
                }catch(Exception err){return;}
                if(async){
                    if(state==null||!state.optString("asyncKey").equals(p.optString("key"))||!seat.equals(state.optString("seat"))){
                        a.toast("问题或会话已变化，请关闭后核对最新消息。");return;
                    }
                    if(a.sending||writing){a.toast("请等待上一条消息提交完成");return;}
                    if("desktop".equals(state.optString("role"))&&autoWake(a.active)&&pending.length()==0)
                        try{reply.put("autoWake",true);}catch(Exception ignored){}
                    final JSONObject data;
                    try{data=new JSONObject(reply.toString());}catch(Exception bad){return;}
                    call("/control",data,r->{
                        if(sheet==form)close();
                        String outcome=r.optString("delivery");
                        a.toast("queued".equals(outcome)?"回答已排队，等待电脑接收":"steered".equals(outcome)?"回答已补充到本轮":"已在原会话开始新一轮");
                    });return;
                }
                if(question){submit(reply);return;}
                Intent intent=a.getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Codex Pocket","确认本次授权");
                if(intent==null){a.toast("请先启用手机锁屏验证");return;}
                verification=reply;verifyEpoch=a.epoch;close();a.startActivityForResult(intent,74);
            }));a.gap(box,10);
        }else note(box,"无法完整核对这次请求，已禁用允许操作。");
        if(async){a.add(box,a.button("稍后回答",false,v->close()));return;}
        a.add(box,a.button(question?"跳过":"拒绝",false,v->{
            try{reply.put("choice","decline");submit(reply);}catch(Exception ignored){}
        }));
    }
    void verified(int result){
        JSONObject reply=verification;verification=null;
        if(result==Activity.RESULT_OK&&reply!=null&&verifyEpoch==a.epoch&&a.authorized){a.stopped=0;submit(reply);}
    }
    void submit(JSONObject reply){
        close();call("/control",reply,ok->a.toast("已提交"));
    }
    String seen(String id){return prefs.getString("read."+id,"");}
    JSONObject overview(){
        JSONObject seen=obj();
        try{for(int i=0;i<a.threads.length();i++){
            String id=a.threads.getJSONObject(i).getString("id");seen.put(id,seen(id));
        }}catch(Exception ignored){}
        Map<String,?> all=prefs.getAll();
        int count=0;
        for(String key:all.keySet())if(key.startsWith("read.")&&count++<100)try{seen.put(key.substring(5),all.get(key));}catch(Exception ignored){}
        return obj("details",true,"seen",seen);
    }
    void position(String id,JSONObject pos){
        if(a.page!=2||!a.authorized||!a.active.equals(id))return;
        SharedPreferences.Editor e=prefs.edit();
        if(pos.optBoolean("bottom")){
            e.remove("position."+id).putString("read."+id,pos.optString("last"));
            if(thread!=null)thread.remove("lane");
        }else e.putString("position."+id,pos.toString());
        e.apply();
    }
    JSONObject position(){
        try{return new JSONObject(prefs.getString("position."+a.active,""));}catch(Exception e){return null;}
    }
    Set<String> stars(){return new LinkedHashSet<>(prefs.getStringSet("star."+a.active,Collections.emptySet()));}
    void actions(JSONObject m){
        if(!a.authorized)return;
        String id=m.optString("id"),text=m.optString("text");
        Set<String> set=stars();LinearLayout box=pane("消息操作");
        item(box,set.contains(id)?"取消收藏":"收藏消息","仅在手机记录位置",()->{
            if(!set.remove(id)){if(set.size()>=300){a.toast("本会话最多收藏 300 条");return;}set.add(id);}
            prefs.edit().putStringSet("star."+a.active,set).apply();close();a.toast(set.contains(id)?"已收藏":"已取消收藏");
        });
        if(!text.isEmpty()){
            item(box,"复制原文","保留 Markdown",()->{copy(text);close();});
            item(box,"引用回复","引用消息开头并继续输入",()->{
                String part=text.length()>720?text.substring(0,720)+"…":text;
                String q="> "+part.replace("\n","\n> ")+"\n\n"+a.compose.getText();
                if(q.length()>6000){a.toast("草稿较长，请先精简");return;}
                close();if(preview!=null)preview.dismiss();a.compose.setText(q);a.compose.setSelection(q.length());a.compose.requestFocus();
            });
        }
        item(box,"选择文字","复制消息中的一部分",()->{LinearLayout page=pane("选择文字");a.add(page,a.txt(text,16,INK,false)).setTextIsSelectable(true);});
    }
    void reading(){
        LinearLayout box=pane("搜索与阅读");
        item(box,"全文搜索","检索整条会话的提问、进度和回答",()->ask("查找消息","输入关键词，按时间倒序显示。","",false,s->browse(obj("term",s))));
        item(box,"按日期查找","按手机本地时间",()->{
            close();Calendar c=Calendar.getInstance();
            new DatePickerDialog(a,(v,y,m,d)->{
                c.clear();c.set(y,m,d);long start=c.getTimeInMillis();c.add(Calendar.DATE,1);
                browse(obj("from",start,"to",c.getTimeInMillis()));
            },c.get(Calendar.YEAR),c.get(Calendar.MONTH),c.get(Calendar.DATE)).show();
        });
        item(box,"收藏消息",stars().size()+" 条",()->{if(stars().isEmpty()){a.toast("长按消息即可收藏");return;}browse(obj("favorites",new JSONArray(stars())));});
        JSONObject pos=position();if(pos!=null)item(box,"回到阅读位置","",()->jump(pos));
        JSONObject lane=thread.optJSONObject("lane");
        if(lane!=null&&lane.optJSONObject("first")!=null)item(box,"跳到首条未读","",()->jump(lane.optJSONObject("first")));
        item(box,"回到最新","",()->{close();a.reader.bottom();});
    }
    void browse(JSONObject criteria){
        LinearLayout box=pane("查找结果");note(box,"正在搜索…");browsePage(box,criteria,"");
    }
    void browsePage(LinearLayout box,JSONObject criteria,String cursor){
        Dialog owner=sheet;
        try{criteria.put("thread",a.active).put("cursor",cursor);}catch(Exception e){return;}
        call("/browse",criteria,r->{
            if(owner!=sheet||!owner.isShowing())return;
            if(cursor.isEmpty())box.removeAllViews();
            JSONArray rows=r.optJSONArray("rows");
            for(int i=0;i<rows.length();i++){
                JSONObject m=rows.optJSONObject(i);
                item(box,m.optString("role")+" · "+a.time(m.optLong("time")),m.optString("preview"),()->jump(m));
            }
            String next=r.optString("cursor");
            if(rows.length()==0&&!next.isEmpty()&&box.getChildCount()==0){
                note(box,"正在查找更早的记录…");
                box.postDelayed(()->{if(owner==sheet&&owner.isShowing()){box.removeAllViews();browsePage(box,criteria,next);}},220);
                return;
            }
            if(!next.isEmpty()){
                TextView more=a.add(box,a.button(rows.length()==0?"继续检索更早的消息":"更多结果",false,null));
                more.setOnClickListener(v->{box.removeView(more);browsePage(box,criteria,next);});
            }else note(box,box.getChildCount()==0?"没有找到消息":"已到会话开头");
        });
    }
    void jump(JSONObject target){
        close();String id=target.optString("id");
        if(a.records.containsKey(id)){a.reader.seek(target);return;}
        call("/window",obj("thread",a.active,"cursor",target.optString("page")),r->{
            JSONArray list=r.optJSONArray("messages");List<JSONObject> rows=new ArrayList<>();boolean found=false;
            for(int i=0;i<list.length();i++){JSONObject m=list.optJSONObject(i);rows.add(m);if(id.equals(m.optString("id")))found=true;}
            if(!found){a.toast("记录位置已变化，请重新搜索");return;}
            Reader view=new Reader(a);view.archive=true;
            Dialog d=new Dialog(a,a.night?android.R.style.Theme_Material_NoActionBar:android.R.style.Theme_Material_Light_NoActionBar){
                @Override public void onBackPressed(){if(!view.collapse())super.onBackPressed();}
            };preview=d;
            LinearLayout base=a.col();base.setBackgroundColor(BG);base.setFitsSystemWindows(true);
            LinearLayout bar=a.add(base,a.row());a.pad(bar,14,10);
            a.action(bar,"back","返回会话",SEA,PAPER,v->d.dismiss());a.gap(bar,10);
            a.flex(bar,a.txt("历史消息",18,INK,true));a.fit(bar,a.label("查看上下文"));
            a.flex(base,view);view.focus=target;view.render(rows,false,false,"");
            d.setContentView(base);d.setOnDismissListener(z->{base.removeView(view);view.dispose();preview=null;});d.show();
        });
    }
}
