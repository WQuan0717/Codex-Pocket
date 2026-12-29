package top.wquan0717.codexpocket;

import android.app.KeyguardManager;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.text.*;
import android.view.*;
import android.view.inputmethod.*;
import android.widget.*;
import java.util.*;
import org.json.*;
import static top.wquan0717.codexpocket.Ui.*;
import static top.wquan0717.codexpocket.Tools.obj;

final class SyncManager {
    static final int PAGE=6,CREDENTIAL=79;
    private final MainActivity a;
    private int authEpoch=-1;
    private CancellationSignal prompt;
    private boolean authenticated,saving;
    private volatile int generation;
    private SyncSelection selection;
    private String error="",query="";
    private EditText search;
    private ListView list;
    private CatalogAdapter adapter;
    private TextView count,save,empty;
    private final Runnable check=this::checkStatus;

    SyncManager(MainActivity owner){a=owner;}

    @SuppressWarnings("deprecation") void verify(){
        if(a.pc==null||a.page!=1||a.paused||authEpoch!=-1)return;
        a.tools.close();
        KeyguardManager keys=a.getSystemService(KeyguardManager.class);
        if(keys==null||!keys.isDeviceSecure()){a.toast("请先设置手机锁屏密码");return;}
        authEpoch=a.epoch;
        try{
            if(Build.VERSION.SDK_INT>=29){
                BiometricPrompt.Builder b=new BiometricPrompt.Builder(a)
                    .setTitle("管理同步会话").setSubtitle("验证身份后查看电脑上的会话目录");
                if(Build.VERSION.SDK_INT>=30)b.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG|BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                else b.setDeviceCredentialAllowed(true);
                CancellationSignal token=prompt=new CancellationSignal();
                b.build().authenticate(token,a.getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                        if(prompt==token)verified(true);
                    }
                    @Override public void onAuthenticationError(int code,CharSequence message){
                        if(prompt==token)verified(false);
                    }
                });
            }else{
                Intent intent=keys.createConfirmDeviceCredentialIntent("管理同步会话","验证身份后查看电脑上的会话目录");
                if(intent==null){verified(false);return;}
                a.startActivityForResult(intent,CREDENTIAL);
            }
        }catch(RuntimeException unavailable){reset();a.toast("无法启动系统验证，请检查手机锁屏设置");}
    }
    void verified(boolean success){
        if(authEpoch!=a.epoch||a.page!=1||a.pc==null)return;
        prompt=null;
        if(!success){authEpoch=-1;a.toast("未通过身份验证，未打开同步管理");return;}
        authenticated=true;a.stopped=0;
        if(!a.paused)resume();
    }
    void resume(){
        if(!authenticated||authEpoch!=a.epoch||a.page!=1||a.pc==null)return;
        a.start(PAGE);
        a.threads=new JSONArray();
        load();
    }
    void reset(){
        authEpoch=-1;authenticated=false;
        CancellationSignal pending=prompt;prompt=null;
        if(pending!=null)pending.cancel();
        generation++;a.ui.removeCallbacks(check);
        dropViews();
        selection=null;query="";error="";saving=false;
    }
    private void dropViews(){
        if(search!=null){
            a.getSystemService(InputMethodManager.class).hideSoftInputFromWindow(search.getWindowToken(),0);
            search.clearFocus();search=null;
        }
        if(list!=null){list.setAdapter(null);list=null;}
        if(adapter!=null)adapter.items.clear();
        adapter=null;count=save=empty=null;
    }
    void back(){
        if(saving){a.toast("正在保存，请稍候");return;}
        if(selection!=null&&selection.changed()){
            a.tools.confirm("放弃更改？","返回会话列表后，这次勾选的更改不会保存。",a::home);
        }else a.home();
    }
    private void refresh(){
        if(saving)return;
        if(selection!=null&&selection.changed()){
            a.tools.confirm("重新读取目录？","刷新会放弃尚未保存的勾选。",this::load);
        }else load();
    }
    private void load(){
        if(a.page!=PAGE||a.paused||a.pc==null)return;
        selection=null;query="";error="";draw();
        request("/sync-catalog",obj());
    }
    private void checkStatus(){
        if(a.page==PAGE&&!a.paused&&a.pc!=null&&selection!=null&&!saving)
            request("/sync-status",obj("revision",selection.revision));
    }
    private void save(){
        if(a.page!=PAGE||a.paused||a.pc==null||saving||selection==null||!selection.changed())return;
        try{
            JSONObject payload=selection.payload();
            saving=true;draw();
            request("/sync-save",payload);
        }catch(JSONException invalid){failed(invalid);}
    }
    private boolean current(int job,Transport pc){
        return job==generation&&a.pc==pc&&a.page==PAGE&&!a.paused&&!a.isFinishing()&&!a.isDestroyed();
    }
    private void request(String route,JSONObject payload){
        a.ui.removeCallbacks(check);
        final int job=++generation;
        final Transport pc=a.pc;
        a.pool.execute(()->{
            if(job!=generation)return;
            try{
                JSONObject r=pc.post(route,payload);
                if(job!=generation)return;
                if("/sync-save".equals(route)){
                    Set<String> ids=SyncSelection.ids(r.getJSONArray("ids"));
                    if(r.getInt("count")!=ids.size())throw new JSONException("Invalid saved count");
                    a.ui.post(()->{
                        if(!current(job,pc))return;
                        a.granted(ids);a.filter="";a.home();a.toast("已保存 · 同步 "+ids.size()+" 条会话");
                    });
                    return;
                }
                if("/sync-status".equals(route)){
                    if(!r.optBoolean("current"))throw new Transport.Failure(409);
                    a.ui.post(()->{if(current(job,pc))a.ui.postDelayed(check,9000);});
                    return;
                }
                SyncSelection data=new SyncSelection(r);
                a.ui.post(()->{
                    if(!current(job,pc))return;
                    selection=data;draw();a.ui.postDelayed(check,9000);
                });
            }catch(Exception e){a.ui.post(()->{if(current(job,pc))failed(e);});}
        });
    }
    private void failed(Exception e){
        int code=e instanceof Transport.Failure?((Transport.Failure)e).status:0;
        boolean submitted=saving;
        reset();a.tools.close();a.checkPairing(e);
        switch(code){
            case 401:error=((Transport.Failure)e).fromRelay?
                "中转认证失败。请检查手机时间和电脑配对状态。若配对已失效，请重新扫码。":
                "配对已失效。请在设备页移除此电脑，重新扫码配对。";break;
            case 403:case 404:
                error="请在电脑管理页开启「允许此手机管理会话同步」。如果没有此选项，请将电脑端升级到 1.3 或更高版本。";break;
            case 409:error="目录已过期，或会话正在接管中。请刷新后重新选择。";break;
            case 400:error="同步选择无效。请刷新后重新选择，最多同步 "+SyncSelection.LIMIT+" 条。";break;
            default:error=submitted?"未能确认保存结果。请刷新目录，核对电脑上的选择。":a.error(e,false);
        }
        draw();
    }

    void draw(){
        if(a.page!=PAGE)return;
        dropViews();a.root.removeAllViews();
        LinearLayout base=a.flex(a.root,a.col());
        base.setSaveFromParentEnabled(false);
        base.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        LinearLayout head=a.add(base,a.col());a.pad(head,18,12);
        LinearLayout top=a.add(head,a.row());
        a.action(top,"back","返回会话列表",SEA,PAPER,v->back());a.gap(top,12);
        a.flex(top,a.txt("管理同步会话",21,INK,true));
        if(selection!=null&&!saving)a.action(top,"refresh","刷新同步目录",SEA,PAPER,v->refresh());
        if(selection==null||saving){
            LinearLayout state=a.flex(base,a.col());a.pad(state,28,16);state.setGravity(Gravity.CENTER);
            if(error.isEmpty()){
                ProgressBar bar=a.put(state,new ProgressBar(a),a.dp(32),a.dp(32),0);
                bar.setIndeterminateTintList(ColorStateList.valueOf(SEA));a.gap(state,14);
                a.fit(state,a.label(saving?"正在保存选择…":"正在读取电脑会话…"));
            }else{
                a.icon(state,"pc",SEA,34);a.gap(state,14);
                TextView tip=a.add(state,a.txt(error,15,INK,false));tip.setGravity(Gravity.CENTER);tip.setLineSpacing(a.dp(4),1);
                a.gap(state,20);a.fit(state,a.button("刷新目录",false,v->load()));
            }
            return;
        }
        a.gap(head,14);
        LinearLayout field=a.add(head,a.row());field.setBackground(a.box(PAPER,17));a.pad(field,14,0);
        a.icon(field,"search",MUTE,21);a.gap(field,8);
        EditText input=search=a.flex(field,new EditText(a));
        input.setSingleLine();input.setBackground(null);a.pad(input,0,12);
        input.setTextSize(15);input.setTextColor(INK);input.setHintTextColor(MUTE);input.setHint("搜索项目或会话");
        input.setSaveEnabled(false);input.setImeOptions(EditorInfo.IME_ACTION_SEARCH|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        input.setText(query);input.setSelection(input.length());
        head.setFocusableInTouchMode(true);head.requestFocus();
        if(selection.hidden>0){
            a.gap(head,9);a.add(head,a.label("已选会话中有 "+selection.hidden+" 条未在目录显示，保存时会保留。"));
        }
        list=a.flex(base,new ListView(a));a.pad(list,18,0);
        list.setDivider(null);list.setDividerHeight(a.dp(8));list.setSelector(android.R.color.transparent);
        list.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        empty=a.flex(base,a.label(""));empty.setGravity(Gravity.CENTER);list.setEmptyView(empty);
        adapter=new CatalogAdapter();list.setAdapter(adapter);
        list.setOnItemClickListener((parent,v,position,id)->{
            if(list!=parent||selection==null||saving)return;
            Object value=adapter.getItem(position);
            if(!(value instanceof SyncSelection.Row))return;
            SyncSelection.Row row=(SyncSelection.Row)value;
            if(row.locked){a.toast("请先把会话交还给电脑，再取消同步");return;}
            if(!selection.toggle(row)){a.toast("最多同步 "+SyncSelection.LIMIT+" 条，请先取消其他会话");return;}
            adapter.notifyDataSetChanged();updateCount();
        });
        LinearLayout footer=a.add(base,a.row());footer.setBackgroundColor(PAPER);a.pad(footer,18,12);
        count=a.flex(footer,a.txt("",16,INK,true));
        count.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        a.gap(footer,10);save=a.flex(footer,a.button("保存选择",true,v->save()));
        input.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int i,int n,int m){}
            public void onTextChanged(CharSequence s,int i,int n,int m){
                if(search==input&&adapter!=null){query=s.toString();adapter.filter();list.setSelection(0);}
            }
            public void afterTextChanged(Editable text){}
        });
        updateCount();adapter.filter();
    }
    private void updateCount(){
        count.setText("已选 "+selection.count()+" / "+SyncSelection.LIMIT);
        save.setEnabled(selection.changed());save.setAlpha(save.isEnabled()?1f:.45f);
    }

    private final class CatalogAdapter extends BaseAdapter {
        final ArrayList<Object> items=new ArrayList<>();
        void filter(){
            items.clear();
            String term=query.trim().toLowerCase(Locale.ROOT),previous="";
            for(SyncSelection.Row row:selection.rows){
                if(!row.matches(term))continue;
                if(!row.project.equals(previous)){items.add(row.project);previous=row.project;}
                items.add(row);
            }
            empty.setText(selection.rows.isEmpty()?"电脑上暂时没有可同步的会话":"没有匹配的会话");
            notifyDataSetChanged();
        }
        public int getCount(){return items.size();}
        public Object getItem(int position){return items.get(position);}
        public long getItemId(int position){return position;}
        public int getViewTypeCount(){return 2;}
        public int getItemViewType(int position){return items.get(position) instanceof String?0:1;}
        public boolean areAllItemsEnabled(){return false;}
        public boolean isEnabled(int position){return getItemViewType(position)==1;}
        public View getView(int position,View reuse,ViewGroup parent){
            if(getItemViewType(position)==0){
                TextView section=reuse==null?a.line("",15,INK,true):(TextView)reuse;
                a.pad(section,3,5);section.setText((String)getItem(position));section.setAccessibilityHeading(true);
                return section;
            }
            RowView row=reuse==null?new RowView():(RowView)reuse;
            row.bind((SyncSelection.Row)getItem(position));return row;
        }
    }
    private final class RowView extends LinearLayout {
        final TextView title,detail;
        final CheckBox box;
        RowView(){
            super(a);setGravity(Gravity.CENTER_VERTICAL);a.pad(this,14,12);
            LinearLayout labels=a.flex(this,a.col());
            title=a.add(labels,a.txt("",16,INK,true));title.setMaxLines(2);title.setEllipsize(TextUtils.TruncateAt.END);
            a.gap(labels,5);detail=a.add(labels,a.label(""));
            a.gap(this,8);box=a.fit(this,new CheckBox(a));
            box.setClickable(false);box.setFocusable(false);box.setSaveEnabled(false);
        }
        void bind(SyncSelection.Row item){
            boolean selected=selection.checked(item);
            setBackground(a.box(selected?LIGHT:PAPER,17));
            title.setText(item.title);
            String time=a.time(item.updated*1000);
            detail.setText(item.locked?(time.isEmpty()?"":time+"  ·  ")+"手机控制中，交还后可取消":time);
            detail.setTextColor(item.locked?SEA:MUTE);
            box.setButtonTintList(ColorStateList.valueOf(selected?SEA:MUTE));
            box.setChecked(selected);box.setEnabled(!item.locked);box.setAlpha(item.locked?.55f:1f);
        }
    }
}
