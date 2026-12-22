package top.wquan0717.codexpocket;

import android.text.*;
import android.view.*;
import android.widget.*;
import org.json.*;
import static top.wquan0717.codexpocket.Ui.*;
import static top.wquan0717.codexpocket.Tools.obj;

// A single status line, replaced by the relevant action when attention is needed.
final class QuickBar {
    final MainActivity a;
    final Tools t;
    final TextView status,action;
    final LinearLayout questions,bar;
    String cardKey="",chosen="";
    boolean offered;
    QuickBar(Tools tools,LinearLayout parent){
        t=tools;a=t.a;
        questions=a.add(parent,a.col());questions.setVisibility(View.GONE);
        bar=a.add(parent,a.row());bar.setGravity(Gravity.CENTER_VERTICAL);
        status=a.flex(bar,a.label("正在同步…"));action=a.fit(bar,a.txt("",14,SEA,true));a.pad(action,10,8);
        status.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(0,0,0,a.dp(5));action.setVisibility(View.GONE);
        status.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int i,int b,int c){}
            public void onTextChanged(CharSequence s,int i,int b,int c){
                bar.setVisibility(s.length()==0?View.GONE:View.VISIBLE);
                action.setVisibility(View.GONE);
            }
            public void afterTextChanged(Editable e){}
        });
    }
    void link(String text,Runnable run){
        action.setText(text);action.setVisibility(View.VISIBLE);a.press(action,LIGHT,14,v->run.run());
    }
    void draw(JSONObject s,JSONArray pending){
        String phase=TaskStatus.phase(s);
        JSONObject q=s.optJSONObject("asyncQuestion");
        boolean direct=q!=null&&q.optBoolean("assistant");
        String next=direct?q.optString("key"):"";
        if(!next.equals(cardKey)){
            cardKey=next;chosen="";questions.removeAllViews();questions.setVisibility(View.GONE);
            if(direct)inline(q);
        }
        int count=pending==null?0:pending.length();
        status.setTextColor(MUTE);
        if(q!=null){
            if(questions.getVisibility()==View.VISIBLE){status.setText("");return;}
            status.setText(direct?"有选择题 · 直接回答":"有新问题 · 回复会排队");
            status.setTextColor(SEA);link("回答",()->t.approval(q));return;
        }
        JSONObject prompt=s.optJSONObject("prompt");
        if(prompt!=null){
            status.setText("question".equals(prompt.optString("kind"))?"等待回答":"等待你确认权限");
            link("查看",()->t.approval(prompt));return;
        }
        if(phase.matches("approval|question|failed")){
            status.setText(phase.equals("failed")?"执行异常 · 查看详情":phase.equals("approval")?"请在电脑上确认权限":"请在电脑上回答");
            status.setTextColor(WARN);return;
        }
        if(count>0){
            JSONObject one=pending.optJSONObject(0);
            if(count==1&&one!=null&&one.optBoolean("editable")&&!one.optBoolean("answer")&&one.optInt("images")==0){
                status.setText((s.has("stalled")?"等待电脑接收 · ":"排队中 · ")+one.optString("text"));
                status.setEllipsize(TextUtils.TruncateAt.END);
                link("撤回",()->undo(one));
            }else{
                status.setText(count+" 条等待发送");link("查看",t::tasks);
            }
            return;
        }
        String current=TaskStatus.summary(s,System.currentTimeMillis()/1000);
        String summary=s.has("role")?Handover.mode(s)+" · "+current:current;
        if(s.optBoolean("control")){
            String turn=s.optString("turn");
            status.setText(summary);
            link("停止",()->t.confirm("停止本轮？","已执行的操作不会回滚。",()->t.call("/control",
                obj("thread",a.active,"action","stop","turn",turn),ok->a.toast("已请求停止"))));
            return;
        }
        if(!summary.contentEquals(status.getText()))status.setText(summary);
        if(!phase.matches("idle|completed")){action.setVisibility(View.GONE);return;}
        if(s.optBoolean("phoneQuestions")&&!t.prefs.contains(Watcher.AUTO)&&!Watcher.assistants(a).contains(a.active)){
            if(!offered&&!t.prefs.getBoolean("offered",false)){
                offered=true;t.prefs.edit().putBoolean("offered",true).apply();
                a.ui.postDelayed(()->{if(t.quick==this){offered=false;t.status();}},12000);
            }
        }
        if(offered&&!t.prefs.contains(Watcher.AUTO)){
            link("提问直答",()->{offered=false;action.setVisibility(View.GONE);t.assistant.autoChoice(a.active);});
        }else action.setVisibility(View.GONE);
    }
    void inline(JSONObject p){
        JSONArray qs=p.optJSONArray("questions");
        if(qs==null||qs.length()!=1||a.getResources().getConfiguration().screenHeightDp<600||a.getResources().getConfiguration().fontScale>1.25f)return;
        JSONObject q=qs.optJSONObject(0);
        JSONArray opts=q.optJSONArray("options");
        if(opts==null||opts.length()>3||q.optString("question").length()>68)return;
        for(int i=0;i<opts.length();i++)if(opts.optJSONObject(i).optString("label").length()>24||
          !opts.optJSONObject(i).optString("description").isEmpty())return;
        questions.setVisibility(View.VISIBLE);
        a.add(questions,a.txt(q.optString("question"),16,INK,true));a.gap(questions,8);
        LinearLayout controls=a.row();
        TextView submit=a.button("提交答案",true,v->{
            if(chosen.isEmpty()||t.writing||a.sending||a.paused||!a.authorized||!cardKey.equals(p.optString("key"))||t.assistant.seconds()==0)return;
            t.call("/control",obj("thread",a.active,"action","answerAssist","key",cardKey,"turn",p.optString("turn"),
              "choice","accept","answers",obj(q.optString("id"),chosen)),ok->{
                questions.setVisibility(View.GONE);a.toast("已提交本轮");
            });
        });
        submit.setEnabled(false);submit.setAlpha(.45f);
        TextView[] buttons=new TextView[opts.length()];
        for(int i=0;i<opts.length();i++){
            String label=opts.optJSONObject(i).optString("label");
            TextView b=buttons[i]=a.add(questions,a.txt(label,15,INK,false));
            a.pad(b,13,9);a.press(b,BG,12,v->{
                chosen=label;submit.setEnabled(true);submit.setAlpha(1);
                for(TextView row:buttons){row.setSelected(row==b);row.setBackground(a.box(row==b?SEA:BG,12));row.setTextColor(row==b?PAPER:INK);}
            });a.gap(questions,6);
        }
        a.flex(controls,a.button("更多",false,v->t.assistant.show(p)));a.gap(controls,8);a.flex(controls,submit);
        a.add(questions,controls);a.gap(questions,10);
    }
    void undo(JSONObject entry){
        if(a.sending||a.preparing||t.writing||!a.authorized||a.compose.length()!=0||!a.selected().isEmpty()||t.files.selected()!=null){
            a.toast("请先处理输入框中的内容");return;
        }
        String thread=a.active, text=entry.optString("text");
        if(text.isEmpty()||!entry.optBoolean("editable")||entry.optInt("images")>0||entry.optBoolean("answer"))return;
        t.close();
        t.call("/control",obj("thread",thread,"entry",entry.optString("id"),"version",entry.optString("version"),"action","delete","restore",true),ok->{
            if(!ok.optBoolean("done")||!Store.saved(a))return;
            boolean here=a.page==2&&thread.equals(a.active)&&a.authorized;
            String existing=here?a.compose.getText().toString():a.drafts.getOrDefault(thread,"");
            String value=existing.isEmpty()?text:text+System.lineSeparator()+existing;
            a.drafts.put(thread,value);Store.saveDraft(a,thread,value);
            if(here){
                a.compose.setText(value);a.compose.setSelection(value.length());
                a.revision="";a.later(100);status.setText("");
            }
        });
    }
}
