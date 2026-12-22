package top.wquan0717.codexpocket;

import android.app.Dialog;
import android.content.Intent;
import android.os.Build;
import android.os.SystemClock;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import static top.wquan0717.codexpocket.Ui.*;
import static top.wquan0717.codexpocket.Tools.obj;

final class QuestionAssistant {
    private final Tools tools;
    private final MainActivity a;
    private String key="";
    private long deadline;
    private TextView countdown;
    private Dialog current;
    QuestionAssistant(Tools t){tools=t;a=t.a;}
    void reset(){current=null;countdown=null;key="";deadline=0;}
    int seconds(){return (int)Math.max(0,(deadline-SystemClock.elapsedRealtime()+999)/1000);}
    void tick(){
        if(current==null||!current.isShowing()||current!=tools.sheet)return;
        if(seconds()==0&&!tools.writing){tools.close();reset();a.toast("等待时间已到，请查看电脑端的提问");return;}
        countdown.setText("本轮直答  ·  剩余 "+seconds()+" 秒");
    }
    void update(){
        JSONObject p=tools.state==null?null:tools.state.optJSONObject("asyncQuestion");
        String next=p!=null&&p.optBoolean("assistant")?p.optString("key"):"";
        if(!key.equals(next)){
            if(current!=null&&current==tools.sheet&&current.isShowing())tools.close();
            reset();key=next;
        }
        if(!key.isEmpty())deadline=SystemClock.elapsedRealtime()+p.optInt("remaining")*1000L;
    }
    void autoChoice(String id){
        boolean enabled=tools.prefs.getBoolean(Watcher.AUTO,false);
        if(enabled){setAuto(false,id);return;}
        tools.confirm("在手机上回答选择题？","只接收你从手机发起的任务里的新选择题。需要新版电脑助手和后台通知，最多等待两分钟后交回电脑。不会代替你批准权限。",()->{
            if(Build.VERSION.SDK_INT>=33&&!Watcher.allowed(a)){
                tools.notifyTarget="@"+id;
                a.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},73);
            }else setAuto(true,id);
        });
    }
    void setAuto(boolean enabled,String id){
        if(enabled&&!Watcher.allowed(a)){a.toast("请先允许通知");return;}
        tools.prefs.edit().putBoolean(Watcher.AUTO,enabled).remove(Watcher.SMART).apply();
        if(enabled&&!id.isEmpty())prepare(id);
        tools.close();
        try{Watcher.update(a);}catch(Exception e){a.toast("请在前台恢复后台提醒");}
        if(a.page==3)a.device();
        if(a.page==2){a.revision="";a.later(100);}
    }
    boolean prepare(String id){
        if(!tools.prefs.getBoolean(Watcher.AUTO,false)||!Watcher.allowed(a)||tools.state==null||
           !tools.state.optBoolean("phoneQuestions")||Watcher.assistants(a).contains(id))return false;
        Set<String> selected=Watcher.smart(a);
        if(selected.add(id)){
            tools.prefs.edit().putStringSet(Watcher.SMART,selected).apply();
            try{Watcher.update(a);}catch(Exception e){a.toast("后台提醒未启动，请保持会话打开");}
        }
        return true;
    }
    void menu(LinearLayout box){
        if(tools.state==null||!"desktop".equals(tools.state.optString("role")))return;
        String id=a.active;
        boolean enabled=Watcher.assistants(a).contains(id);
        boolean available=tools.state.optBoolean("assistAvailable");
        String label=enabled?"关闭本会话全程直答":"也接收电脑发起的选择题";
        String hint=!available?"电脑端未就绪，查看启用方法":enabled?
            (tools.state.optBoolean("assistOn")?"本会话已开启 · 选择题直接答到本轮":"等待连接，请检查通知权限"):
            "仅此会话，包括电脑发起的任务";
        tools.item(box,label,hint,()->{
            if(enabled){enable(id,false);return;}
            if(!available){
                LinearLayout help=tools.pane("提问助手");
                tools.note(help,"请使用 1.0.1 或更新版本的电脑端，完成本地助手登记后重新打开托盘程序。已在运行的桌面任务可能需要下次打开新会话才会加载。");
                return;
            }
            tools.confirm("用手机先回答？","同时开启本会话提醒。新选择题最多等 2 分钟，未回答就交给电脑。自由输入和权限审批保持原样。离开前请允许后台运行。",()->{
                if(Build.VERSION.SDK_INT>=33&&!Watcher.allowed(a)){
                    tools.notifyTarget=id;
                    a.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},73);
                }else enable(id,true);
            });
        });
    }
    void enable(String id,boolean enabled){
        if(enabled&&!Watcher.allowed(a)){a.toast("请先允许 Pocket 发送通知");return;}
        Set<String> alerts=Watcher.ids(a),chosen=Watcher.assistants(a);
        if(enabled){alerts.add(id);chosen.add(id);}else chosen.remove(id);
        tools.prefs.edit().putStringSet(Watcher.WATCH,alerts).putStringSet(Watcher.ASK,chosen).apply();
        tools.close();a.revision="";a.later(100);
        try{
            Watcher.update(a);
            a.toast(enabled?"已开启提问助手和会话提醒":"已关闭提问助手，保留会话提醒");
        }catch(Exception e){a.toast("后台提醒未启动，请保持会话打开");}
    }
    void show(JSONObject p){
        if(tools.state==null||!key.equals(p.optString("key"))||key.isEmpty()||seconds()==0){
            a.toast("请等待最新问题");a.revision="";a.later(120);return;
        }
        LinearLayout box=tools.pane("回答当前任务");
        current=tools.sheet;
        final Dialog form=current;
        final String ticket=key,seat=tools.state.optString("seat"),thread=a.active;
        countdown=a.add(box,a.txt("",15,SEA,true));a.gap(box,6);tick();
        tools.note(box,"选好后点提交。超时或交回电脑后，原生提问会在电脑上出现。");
        JSONArray questions=p.optJSONArray("questions");
        JSONObject selections=obj();
        for(int i=0;i<questions.length();i++){
            JSONObject q=questions.optJSONObject(i);
            a.add(box,a.txt((questions.length()>1?(i+1)+". ":"")+q.optString("question"),17,INK,true));a.gap(box,10);
            JSONArray opts=q.optJSONArray("options");
            TextView[] rows=new TextView[opts.length()];
            for(int k=0;k<opts.length();k++){
                final int selected=k;
                JSONObject option=opts.optJSONObject(k);
                String label=option.optString("label"),detail=option.optString("description");
                TextView item=rows[k]=a.add(box,a.txt(label+(detail.isEmpty()?"":"\n"+detail),16,INK,false));
                a.pad(item,14,13);a.press(item,BG,14,v->{
                    try{selections.put(q.optString("id"),label);}catch(Exception ignored){return;}
                    for(int j=0;j<rows.length;j++){
                        boolean pick=j==selected;
                        rows[j].setSelected(pick);
                        rows[j].setTextColor(pick?PAPER:INK);
                        rows[j].setBackground(a.box(pick?SEA:BG,14));
                    }
                });a.gap(box,8);
            }
        }
        a.gap(box,8);
        for(boolean submit:new boolean[]{true,false}){
            a.add(box,a.button(submit?"提交到本轮":"交回电脑回答",submit,v->{
                if(tools.writing||a.sending)return;
                if(!ticket.equals(key)||seconds()==0||tools.state==null||!seat.equals(tools.state.optString("seat"))||!thread.equals(a.active)){
                    tools.close();a.toast("问题已变化，请先刷新");return;
                }
                if(submit&&selections.length()!=questions.length()){a.toast("请为每个问题选择一项");return;}
                JSONObject reply=obj("thread",thread,"action","answerAssist","choice",submit?"accept":"desktop",
                    "turn",p.optString("turn"),"key",ticket,"answers",obj());
                if(submit)try{reply.put("answers",new JSONObject(selections.toString()));}catch(Exception ignored){return;}
                tools.call("/control",reply,r->{
                    if(tools.sheet==form)tools.close();
                    a.toast("assistant".equals(r.optString("delivery"))?"电脑助手已接收，本轮继续":"已交回电脑");
                });
            }));a.gap(box,8);
        }
    }
}
