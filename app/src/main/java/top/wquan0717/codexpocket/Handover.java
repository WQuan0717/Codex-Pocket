package top.wquan0717.codexpocket;

import android.app.*;
import android.content.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import org.json.*;
import static top.wquan0717.codexpocket.Tools.obj;
import static top.wquan0717.codexpocket.Ui.*;

// One explicit, expiring confirmation. Only retry while its sheet is visible.
// Do not replay a write after a transport error. Re-read the authoritative role.
final class Handover {
    private final Tools tools;
    private final MainActivity a;
    private int serial,lockEpoch;
    private JSONObject verifiedAction;
    private boolean pendingResume;
    boolean busy;
    private Dialog waiting;
    private long deadline;
    private TextView timer;
    private JSONObject retryAction;
    private final Runnable retry=this::tick;

    Handover(Tools t){tools=t;a=t.a;}
    static String mode(JSONObject meta){
        if(meta==null)return "同步中";
        switch(meta.optString("role")){
            case "phone":return "dangerFullAccess".equals(meta.optString("profile"))?"手机控制 · 完全访问":"手机控制";
            case "desktop":return "桌面同步";
            case "restore":return "手机待恢复";
            case "releasing":return "释放中";
            default:return meta.optBoolean("managed")?"Pocket":"桌面";
        }
    }
    void reset(){
        serial++;busy=false;verifiedAction=null;pendingResume=false;cancelWait();
    }
    private void cancelWait(){
        a.ui.removeCallbacks(retry);retryAction=null;deadline=0;
        Dialog old=waiting;waiting=null;if(old!=null)old.dismiss();
    }
    void background(){cancelWait();}
    void resume(){
        if(!pendingResume)return;
        pendingResume=false;JSONObject action=verifiedAction;verifiedAction=null;
        if(action!=null&&a.epoch==lockEpoch&&a.page==2&&a.authorized)request(action);
    }
    void verified(int result){
        if(verifiedAction==null||a.epoch!=lockEpoch)return;
        if(result!=Activity.RESULT_OK){verifiedAction=null;a.toast("已取消接管");return;}
        pendingResume=true;a.stopped=0;if(!a.paused)resume();
    }
    void menu(LinearLayout box){
        JSONObject s=tools.state;
        if(s==null||!s.has("role"))return;
        boolean phone=s.optBoolean("managed");
        if("releasing".equals(s.optString("role"))){tools.note(box,"正在释放当前会话，请稍后刷新。");return;}
        String hint=phone?"释放当前会话，保留手机同步与排队":"沿用原会话和历史，先核对占用状态";
        tools.item(box,phone?"交还给电脑":"接管到手机",hint,this::check);
    }
    void check(){
        if(a.page!=2||!a.authorized||a.preparing||a.sending||tools.writing||busy){a.toast("请等待当前操作完成");return;}
        tools.close();cancelWait();request(obj("action","check","thread",a.active));
    }
    private void request(JSONObject action){
        if(busy||a.page!=2||a.paused||!a.authorized||a.pc==null||!a.active.equals(action.optString("thread")))return;
        if(a.preparing||a.sending||tools.writing){cancelWait();a.toast("请稍后重试交接");return;}
        final boolean retrying=action==retryAction;
        final int generation=++serial,epoch=a.epoch;Transport pc=a.pc;
        busy=true;a.controls();
        String verb=action.optString("action");
        a.queueStatus.setText("check".equals(verb)?"正在检查会话…":"release".equals(verb)?"正在释放会话…":"正在核对并接管…");
        a.pool.execute(()->{
            try{
                JSONObject r=pc.post("/handover",action);
                a.ui.post(()->{
                    if(epoch!=a.epoch||serial!=generation)return;
                    finish();if(a.paused)return;
                    switch(r.optString("status")){
                        case "confirm":showConfirmation(r);break;
                        case "acquired":
                            cancelWait();apply(r);
                            a.toast("已接管 · "+accessLabel(r));break;
                        case "released":
                            cancelWait();apply(r);
                            a.toast(r.optBoolean("opened")?"手机已释放，已请求电脑打开原会话":action.optBoolean("open")?"已释放，请在电脑手动打开原会话":"手机已释放，可从电脑打开原会话");break;
                        default:
                            if("held".equals(r.optString("reason"))){
                                if(waiting!=null&&waiting.isShowing())a.ui.postDelayed(retry,1000);
                                else if(!retrying)offerWait(action);
                                else cancelWait();
                            }else{cancelWait();explain(r,verb);}
                    }
                });
            }catch(Exception e){a.ui.post(()->{
                if(epoch!=a.epoch||serial!=generation)return;
                cancelWait();finish();
                if(a.paused)return;
                if(e instanceof Transport.Failure&&((Transport.Failure)e).status==404)a.toast("请将电脑连接服务升级到 0.5.0 或以上");
                else a.toast("check".equals(verb)?a.error(e,false):"未确认交接结果。请等待状态刷新，再决定是否重试。");
            });}
        });
    }
    private void finish(){
        busy=false;a.controls();a.revision="";tools.status();a.later(180);
    }
    private void apply(JSONObject r){
        // Any in-flight history response for the previous role must be ignored.
        a.historyGeneration++;
        JSONObject t=tools.thread;
        if(t!=null)try{
            for(String k:new String[]{"role","managed","profile","seat"})t.put(k,r.opt(k));
            t.put("meta",r);
        }catch(Exception ignored){}
        tools.state=r;a.queueStatus.setText(mode(r)+" · 同步中…");
        a.revision="";a.later(100);
    }
    static String accessLabel(JSONObject r){
        switch(r.optString("profile")){
            case "dangerFullAccess":return "完全访问 · 免命令审批，保留提问";
            case "workspaceWrite":return "项目内写入 · 按需审批";
            case "readOnly":return "只读 · 按需审批";
            default:return "按需审批";
        }
    }
    private RadioButton choice(RadioGroup group,String text){
        RadioButton b=new RadioButton(a);b.setId(View.generateViewId());b.setText(text);b.setTextSize(15);
        b.setButtonTintList(android.content.res.ColorStateList.valueOf(SEA));b.setTextColor(INK);
        b.setMinHeight(a.dp(45));group.addView(b,new RadioGroup.LayoutParams(-1,-2));return b;
    }
    private void showConfirmation(JSONObject r){
        boolean take="take".equals(r.optString("action"));
        LinearLayout box=tools.pane(take?"接管到手机":"交还给电脑");
        a.add(box,a.txt(a.title,16,INK,true));a.gap(box,5);
        String model=r.optString("model"),effort=r.optString("effort");
        tools.note(box,r.optString("cwd")+(model.isEmpty()?"":"\n"+model)+(effort.isEmpty()?"":" · "+effort));
        final boolean supportsFull=take&&!r.optString("fullToken").isEmpty();
        RadioGroup group=new RadioGroup(a);group.setOrientation(LinearLayout.VERTICAL);
        RadioButton read=choice(group,"只读"),write=choice(group,"项目内写入");
        RadioButton full=supportsFull?choice(group,"完全访问 · 免命令审批"):null;
        CheckBox open=new CheckBox(a);
        if(take){
            a.add(box,group);
            TextView note=a.add(box,a.txt("",14,INK,false));a.pad(note,13,12);
            group.setOnCheckedChangeListener((g,selected)->{
                boolean elevated=full!=null&&selected==full.getId();
                note.setTextColor(elevated?WARN:INK);note.setBackground(a.box(elevated?GOLD:LIGHT,16));
                note.setText(elevated?
                    "仅限本次接管。Codex 可读写项目外文件、联网和执行命令，无需逐条批准。仍会向你提问，请只用于可信任务。":
                    (selected==write.getId()?"允许修改当前项目。":"默认只读。")+"超出范围的操作可能需要审批。Codex 的提问会发到手机。");
            });
            group.check(read.getId());
            if(!supportsFull)tools.note(box,"当前电脑配置或连接服务未提供完全访问。");
        }else{
            tools.note(box,"释放这条会话后，可从电脑沿用原记录。手机仍可查看和排队。其他任务不受影响。");
            a.add(box,open);open.setTextSize(15);open.setTextColor(INK);open.setText("同时在笔记本打开原会话");
        }
        a.gap(box,12);
        a.add(box,a.button(take?"验证身份并接管":"确认交还",true,v->{
            boolean elevated=take&&full!=null&&full.isChecked();
            JSONObject action=obj("thread",a.active,"token",r.optString("token"),"action",r.optString("action"),
              "open",!take&&open.isChecked(),"sandbox",elevated?"danger-full-access":write.isChecked()?"workspace-write":"read-only");
            if(elevated)try{action.put("fullToken",r.getString("fullToken"));}catch(JSONException e){a.toast("请重新检查权限");return;}
            tools.close();
            if(!take){request(action);return;}
            verify(action);
        }));
    }
    @SuppressWarnings("deprecation") private void verify(JSONObject action){
        Intent i=a.getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Codex Pocket",action.has("fullToken")?"完全访问 · 允许执行命令、联网和读写项目外文件":"接管当前会话");
        if(i==null){a.toast("请先启用手机锁屏验证");return;}
        lockEpoch=a.epoch;verifiedAction=action;
        try{a.startActivityForResult(i,76);}catch(ActivityNotFoundException e){verifiedAction=null;a.toast("手机暂时无法验证身份");}
    }
    private void offerWait(JSONObject action){
        LinearLayout box=tools.pane("电脑仍在使用这条会话");
        tools.note(box,"电脑上的 Codex 仍持有这条会话的写入权。请先等任务结束，在电脑切到其他会话或关闭这条会话的标签页。无需删除或归档。若一直未释放，可以继续同步和排队。");
        tools.note(box,"保持本页打开可每 6 秒重试，最多 90 秒。退出等待后仍可同步和排队。");
        copyReason(box,"接管","held","电脑上的 Codex 仍持有这条会话的写入权。");
        a.add(box,a.button("等待释放并接管",true,v->{
            if(busy)return;
            LinearLayout body=tools.pane("等待电脑释放");
            waiting=tools.sheet;retryAction=action;nextCheck=0;deadline=SystemClock.elapsedRealtime()+90000;
            timer=a.add(body,a.txt("",18,SEA,true));a.gap(body,12);
            tools.note(body,"仅在此窗口保持打开时重试。退出等待不会中断桌面任务。");
            a.add(body,a.button("停止等待",false,b->cancelWait()));
            tick();
        }));a.gap(box,8);a.add(box,a.button("继续桌面同步",false,v->tools.close()));
    }
    private long nextCheck;
    private void tick(){
        if(waiting==null||!waiting.isShowing()||a.paused||a.page!=2||retryAction==null){cancelWait();return;}
        long now=SystemClock.elapsedRealtime();
        if(now>=deadline){cancelWait();a.toast("等待结束，仍保持桌面同步");return;}
        if(now>=nextCheck&&!busy){
            nextCheck=now+6000;timer.setText("正在检查写入权…");request(retryAction);
        }else{
            timer.setText("剩余 "+((deadline-now+999)/1000)+" 秒");a.ui.postDelayed(retry,1000);
        }
    }
    private void copyReason(LinearLayout box,String phase,String code,String tip){
        // Copy only the action, fixed reason code and user-facing explanation.
        String safe=code.matches("[a-zA-Z]{1,28}(\\.[a-zA-Z]{1,28})?")?code:"unknown";
        String label=phase+" · "+safe;
        tools.item(box,"复制原因",label,()->tools.copy("Codex Pocket 1.3.0 · "+label+"\n"+tip));
    }
    private void explain(JSONObject response,String verb){
        String why=response.optString("reason"),detail=response.optString("detail");
        String phase="check".equals(verb)?"交接检查":"release".equals(verb)?"交还":"接管";
        String code=why+(detail.isEmpty()?"":"."+detail);
        String tip;
        switch(code){
            case "uncertain.unfinished":tip="电脑还没给出这一轮的结束记录。任务可能仍在运行，或中断后未写完记录。请先在桌面核对，确认结束后重试。";break;
            case "approval.question":tip="Codex 正在等待回答。请先在当前控制端回答问题。";break;
            case "profile.project":tip="恢复后返回的会话、项目或工作目录与原记录不一致，已取消接管。";break;
            case "profile.model":tip="电脑恢复时返回了不同的模型。请在电脑上确认原模型仍可用。";break;
            case "profile.effort":tip="恢复时的推理强度和原会话不同。请先在电脑上核对推理设置。";break;
            case "profile.fullAccess":tip="电脑未允许完全访问或授权已变化。请重新检查，或选择项目内写入。";break;
            case "profile.reviewer":tip="电脑返回的命令审批策略与所选权限不一致，已取消接管。";break;
            case "profile.sandbox":tip="电脑返回的文件权限不符合刚才选择的范围，已取消接管。";break;
            case "profile.roots":tip="已请求仅使用当前项目，但电脑仍返回其他工作目录。为避免扩大权限，已取消接管。";break;
            case "changed.expired":tip="本次确认已超过 150 秒。请重新检查并确认。";break;
            case "changed.ticket":tip="这次确认已被新的操作替代，或电脑连接服务已重启。请重新检查。";break;
            case "changed.history":case "changed.snapshot":tip="从检查到确认期间，会话记录或设置发生了变化。请核对最新消息再试。";break;
            case "changed.role":tip="当前控制端已变化。请等待状态刷新后重试。";break;
            case "inspect.environment":tip="此会话是附属会话，请打开原来的主会话。";break;
            case "inspect.preflight":tip="电脑暂时读不到完整的会话状态。请确认桌面能打开该会话后重试。";break;
            case "inspect.recheck":tip="恢复后无法复核会话状态。Pocket 已取消接管，请先确认原会话能正常打开。";break;
            case "timeout":case "timeout.preflight":case "timeout.recheck":tip="电脑上的 Codex 响应超时。请等状态刷新后重试。";break;
            case "resume":tip="电脑上的 Codex 没有成功恢复原会话。请在桌面检查该会话能否打开。";break;
            case "queue":tip="队列还有消息。请等待执行完成，或先核对并撤回未执行的消息。";break;
            case "approval":tip="请先在当前控制端处理审批或回答问题。";break;
            case "running":tip="任务正在执行。可在任务结束后重试。";break;
            case "uncertain":tip="桌面任务尚未结束或状态不明确。请先确认原端已完成。";break;
            case "terminal":tip="当前会话仍有后台终端在运行。请等它结束后再试。";break;
            case "goal":tip="持续任务仍处于活动状态，请先在原端暂停目标。";break;
            case "account":case "notVisible":tip="当前账号找不到这条会话。请检查登录账号、归档状态和消息记录。";break;
            case "environment":tip="只支持本机项目的主会话。远程环境或附属会话不能直接接管。";break;
            case "profile":tip="恢复后的模型、项目目录或权限范围无法确认。已取消接管。";break;
            case "changed":tip="会话已经变化或确认已过期，请重新核对。";break;
            case "releasing":tip="正在等待独立进程退出。请刷新确认释放状态。";break;
            default:tip="暂时无法恢复原会话，请先检查电脑连接和 Codex 状态。";
        }
        LinearLayout box=tools.pane("暂时无法交接");tools.note(box,tip);
        copyReason(box,phase,code,tip);
        a.add(box,a.button("重新检查",false,v->check()));
    }
}
