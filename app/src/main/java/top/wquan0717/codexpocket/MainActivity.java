package top.wquan0717.codexpocket;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.inputmethod.*;
import android.widget.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class MainActivity extends Ui {
    Tools tools;
    final SyncManager sync=new SyncManager(this);
    int historyGeneration;
    TextView threadName;
    @Override public void onConfigurationChanged(android.content.res.Configuration newConfig){
        super.onConfigurationChanged(newConfig);
        if(night==((newConfig.uiMode&48)==32))return;
        palette();root.setBackgroundColor(BG);
        if(page==SyncManager.PAGE)sync.draw();else if(page==2&&tools.thread!=null)chat(tools.thread);else if(page==1)home();else if(page==3)device();else if(page==0&&!pairing)welcome();
    }
    @Override protected void onNewIntent(Intent i){
        super.onNewIntent(i);
        if(tools.files.receive(i)){
            tools.toOpen="";if(pc!=null&&page!=5){if(stopped>0&&SystemClock.elapsedRealtime()-stopped>=90000)lock();else home();}
            return;
        }
        tools.toOpen=i.getStringExtra("watch");
        if(tools.toOpen!=null&&!tools.toOpen.isEmpty()&&pc!=null&&page!=5){
            if(stopped>0&&SystemClock.elapsedRealtime()-stopped>=90000)lock();else home();
        }
    }
    final Handler ui=new Handler(Looper.getMainLooper());
    final ExecutorService pool=Executors.newFixedThreadPool(2);
    int page=0,epoch=0;
    LinearLayout root,body;
    ScrollView scroll;
    TextView signal,note,queueStatus;
    EditText compose;
    LinearLayout sendButton,imageButton,strip;
    Reader reader;
    Dialog pictureDialog;
    boolean preparing,opening;
    int pickEpoch;
    final Map<String,List<Pictures>> pictures=new HashMap<>();
    Scanner camera;
    Transport pc;
    boolean paused,pairing,sending,refreshing,askingUnlock;
    long stopped;
    String active="",title="",project="",cursor="",signature="",revision="",filter="";
    JSONArray threads=new JSONArray();
    final Set<String> queuedThreads=new HashSet<>();
    final Map<String,View> reminderBells=new HashMap<>();
    final SharedPreferences.OnSharedPreferenceChangeListener reminderListener=(prefs,key)->{
        if(key==null||Watcher.WATCH.equals(key))syncReminderBells();
    };
    final Map<String,String> drafts=new HashMap<>();
    final Map<String,String> tickets=new HashMap<>();
    final LinkedHashMap<String,JSONObject> records=new LinkedHashMap<>();
    final Runnable poll=()->{if(page==2)fetch(false);else if(page==1)loadList();};

    @Override public void onCreate(Bundle b){
        super.onCreate(b);palette();tools=new Tools(this);tools.toOpen=getIntent().getStringExtra("watch");if(tools.files.receive(getIntent()))tools.toOpen="";
        root=col();root.setBackgroundColor(BG);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,i)->{
                android.graphics.Insets b1=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(b1.left,b1.top,b1.right,b1.bottom);return i;
            });
        }
        setContentView(root);
        if(Store.saved(this))lock();else welcome();
    }
    void stopCamera(){if(camera!=null){camera.release();camera=null;}}
    final Runnable autoSave=this::remember;
    void remember(){
        ui.removeCallbacks(autoSave);
        if(compose==null||active.isEmpty()||!authorized)return;
        String text=compose.getText().toString();
        if(!text.equals(drafts.put(active,text)))Store.saveDraft(this,active,text);
    }
    void bindDraft(){
        if(!drafts.containsKey(active))drafts.put(active,Store.draft(this,active));
        compose.setText(drafts.get(active));compose.setSelection(compose.length());
        compose.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int i,int n,int a){}
            public void onTextChanged(CharSequence s,int i,int n,int a){}
            public void afterTextChanged(Editable text){ui.removeCallbacks(autoSave);ui.postDelayed(autoSave,450);}
        });
    }
    void start(int p){
        sync.reset();
        tools.reset();
        reminderBells.clear();
        if(pictureDialog!=null){pictureDialog.dismiss();pictureDialog=null;}
        preparing=false;opening=false;
        remember();tools.quick=null;queueStatus=null;epoch++;page=p;refreshing=false;stopCamera();
        ui.removeCallbacks(poll);
        if(compose!=null)((InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(compose.getWindowToken(),0);
        compose=null;signal=null;root.removeAllViews();
        if(reader!=null){reader.dispose();reader=null;}
    }
    void toast(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    @Override protected void onStart(){
        super.onStart();
        tools.prefs.registerOnSharedPreferenceChangeListener(reminderListener);
        syncReminderBells();
    }
    @Override protected void onStop(){
        tools.prefs.unregisterOnSharedPreferenceChangeListener(reminderListener);
        super.onStop();tools.handover.background();if(reader!=null)reader.reading();paused=true;ui.removeCallbacks(poll);stopped=SystemClock.elapsedRealtime();
        if(page==SyncManager.PAGE)home();
        if(camera!=null)welcome();
        if(pc!=null){Relay old=pc.relay;pool.execute(old::close);}
        if(page==2)remember();
    }
    @Override protected void onResume(){
        super.onResume();paused=false;
        if(page==0&&pc!=null){lock();return;}
        if(stopped>0&&pc!=null&&SystemClock.elapsedRealtime()-stopped>=90000){lock();return;}
        sync.resume();
        tools.handover.resume();
        if(page==1||page==2){ui.removeCallbacks(poll);ui.post(poll);}
        if(pc!=null&&page!=5&&stopped>0)tools.resumeNotifications();
    }
    @Override protected void onDestroy(){sync.reset();tools.reset();if(pictureDialog!=null)pictureDialog.dismiss();if(reader!=null){root.removeView(reader);reader.dispose();reader=null;}stopCamera();epoch++;pool.shutdownNow();ui.removeCallbacksAndMessages(null);super.onDestroy();}
    @Override public void onBackPressed(){
        if(page==SyncManager.PAGE){sync.back();return;}
        if(reader!=null&&reader.collapse())return;
        if(page==4)welcome();else if(page==2||page==3)home();else moveTaskToBack(true);
    }
    void lock(){
        if(pc!=null){Relay old=pc.relay;pool.execute(old::close);}
        pc=null;start(5);gap(root,72);LinearLayout content=add(root,col());pad(content,26,12);
        logo(content);gap(content,32);add(content,txt("解锁后继续",26,INK,true));gap(content,10);
        add(content,label("使用手机锁屏验证，保护电脑上的私人会话。"));gap(content,24);
        add(content,button("验证身份",true,v->unlock()));gap(content,14);
        add(content,button("移除此电脑",false,v->forget()));
        unlock();
    }
    @SuppressWarnings("deprecation") void unlock(){
        if(askingUnlock)return;
        Intent i=getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent("Codex Pocket","解锁后查看电脑上的会话");
        if(i==null){toast("请先设置手机锁屏密码");return;}
        askingUnlock=true;startActivityForResult(i,19);
    }
    void forget(){
        new AlertDialog.Builder(this).setTitle("移除配对？").setMessage("将清除这部手机上的连接凭据。请同时在电脑管理页撤销配对。")
            .setPositiveButton("移除",(d,w)->{authorized=false;tools.forget();Store.clear(this);if(pc!=null){Relay old=pc.relay;pool.execute(old::close);}pc=null;drafts.clear();pictures.clear();tickets.clear();records.clear();threads=new JSONArray();queuedThreads.clear();filter="";welcome();})
            .setNegativeButton("取消",null).show();
    }
    void logo(LinearLayout p){
        LinearLayout l=add(p,row());ImageView img=put(l,new ImageView(this),dp(42),dp(42),0);
        img.setImageResource(top.wquan0717.codexpocket.R.drawable.pocket);img.setBackground(box(LIGHT,14));img.setClipToOutline(true);
        gap(l,12);flex(l,txt("Codex Pocket",21,INK,true));
    }
    LinearLayout scrollArea(int margin){
        scroll=flex(root,new ScrollView(this));scroll.setFillViewport(true);scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        LinearLayout l=col();pad(l,margin,8);scroll.addView(l,new ScrollView.LayoutParams(-1,-2));return l;
    }
    void welcome(){
        start(0);LinearLayout l=scrollArea(23);gap(l,17);logo(l);gap(l,29);
        put(l,art(),-1,dp(195),0);gap(l,28);
        add(l,txt("把会话带在身边",28,INK,true));gap(l,12);
        TextView desc=add(l,txt("查看电脑上正在进行的工作，接着原来的对话发消息。",16,MUTE,false));desc.setLineSpacing(dp(4),1);
        gap(l,21);LinearLayout help=card(l);add(help,txt("首次连接",16,SEA,true));gap(help,11);
        add(help,txt("1   在电脑管理页选择连接方式\n2   自建中转需邀请，直连只需选择网卡\n3   手机扫码配对，选择要同步的会话",14,INK,false)).setLineSpacing(dp(7),1);
        gap(l,19);add(l,button("扫码配对",true,v->camera()));gap(l,10);
        add(l,button("从图片中识别",false,v->{
            if(pairing)return;
            try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE),9);}
            catch(ActivityNotFoundException e){toast("无法打开图片选择器，请使用扫码配对");}
        }));
        gap(l,14);note=add(l,label("二维码有效期为 2 分钟，仅可使用一次。"));gap(l,14);
    }
    void camera(){
        if(pairing)return;
        if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.CAMERA},8);return;}
        start(4);camera=new Scanner(this,this::pair,this::welcome);flex(root,camera);
    }
    @Override public void onRequestPermissionsResult(int id,String[] p,int[] r){
        super.onRequestPermissionsResult(id,p,r);
        if(id==82){
            if(r.length==0||r[0]!=PackageManager.PERMISSION_GRANTED)toast("下载仍会继续，完成后可在「最近下载」打开");
            tools.files.chooseSaveLocation();return;
        }
        if(id==72||id==73){
            if(id==73&&tools.notifyTarget.startsWith("@")){
                if(r.length>0&&r[0]==0)tools.assistant.setAuto(true,tools.notifyTarget.substring(1));
                tools.notifyTarget="";return;
            }
            if(r.length>0&&r[0]==0&&!tools.notifyTarget.isEmpty()){
                if(id==73)tools.assistant.enable(tools.notifyTarget,true);else tools.enable(tools.notifyTarget,true);
            }else toast("通知权限未开启");
            tools.notifyTarget="";return;
        }
        if(id==8&&r.length>0&&r[0]==PackageManager.PERMISSION_GRANTED)camera();else toast("请授权相机或从图片中识别");
    }
    @Override protected void onActivityResult(int id,int code,Intent data){
        super.onActivityResult(id,code,data);
        if(id==SyncManager.CREDENTIAL){sync.verified(code==RESULT_OK);return;}
        if(id==76){tools.handover.verified(code);return;}
        if(id==74){tools.verified(code);return;}
        if(id==80||id==81){if(code==RESULT_OK)tools.files.result(id,data);if(id==81)tools.files.export=null;return;}
        if(id==51){
            if(code==RESULT_OK&&data!=null&&page==2&&pickEpoch==epoch)receiveImages(data);
            return;
        }
        if(id==19){
            askingUnlock=false;
            if(code==RESULT_OK){try{pc=Store.load(this);stopped=0;home();ui.post(()->{if(pc!=null&&!paused)tools.resumeNotifications();});}catch(Exception e){toast("安全存储无法打开，请移除配对并重新扫描");}}return;
        }
        if(id!=9||code!=RESULT_OK||data==null||data.getData()==null)return;
        Uri uri=data.getData();if(!"content".equals(uri.getScheme()))return;
        pool.execute(()->{try{String raw=Scanner.image(getContentResolver(),uri);ui.post(()->{if(!isDestroyed()&&page==0)pair(raw);});}
        catch(Exception e){ui.post(()->toast("没有识别出二维码，请选择清晰的配对码图片"));}});
    }
    void pair(String raw){
        if(pairing)return;welcome();
        if(!getSystemService(KeyguardManager.class).isDeviceSecure()){note.setText("为保护电脑，请先给手机设置锁屏密码。");return;}
        JSONObject cfg;
        try{cfg=Transport.scan(raw);}catch(Exception e){note.setText("这不是有效的 Codex Pocket 配对码。");return;}
        pairing=true;note.setText("正在校验电脑身份…");int id=epoch;
        pool.execute(()->{
          boolean paired=false;
          try{
            cfg.put("secret",Transport.generate());Transport t=new Transport(cfg);
            t.post("/pair",new JSONObject().put("code",cfg.getString("code")).put("secret",t.token));
            paired=true;
            cfg.remove("code");Store.write(this,cfg);
            ui.post(()->{pairing=false;if(id==epoch){pc=t;stopped=0;if(!paused)home();}});
          }catch(Exception e){
            String hint=paired?"电脑已确认配对，但手机保存失败。请检查手机存储，在电脑撤销配对后重新扫码。":error(e,true);
            ui.post(()->{pairing=false;if(id==epoch){note.setText(hint);note.setTextColor(WARN);toast(hint);}});
          }
        });
    }
    String error(Exception e,boolean pair){
        if(e instanceof Relay.Unreachable){
            if(e.getCause() instanceof javax.net.ssl.SSLException)return "无法确认连接证书。请检查设备时间和网络。";
            return "电脑暂时离线，请检查网络和 Pocket 托盘状态。";
        }
        if(e instanceof Transport.Failure){
            int n=((Transport.Failure)e).status;
            if(n==401)return pair?"配对码已失效。在电脑管理页点「换一个码」后重新扫描。":"认证失败，请检查手机时间和电脑配对状态。";
            if(n==403)return "此会话的授权已关闭，请在电脑上重新勾选。";
            if(n==410)return "电脑登记已失效，请在电脑管理页查看登记状态。";
            if(n==400)return "内容或文件格式不受支持，请检查后重试。";
            if(n==404)return "记录已变化，请刷新会话后再试。";
            if(n==413)return "图片过大，请减少图片数量后重试。";
            if(n==412)return "控制端已变化，请刷新后重试。";
            if(n==409)return "发送结果待确认，请先到电脑核对。";
            if(n==429)return "请求过于频繁，请稍后重试。";
            return "电脑端未能完成请求，请检查 Codex。";
        }
        if(e instanceof javax.net.ssl.SSLException)return "无法确认电脑身份，已停止连接。";
        return "连接失败，请检查手机网络和电脑上的 Pocket 托盘。";
    }

    void nav(){
        LinearLayout bar=add(root,row());bar.setBackgroundColor(PAPER);pad(bar,18,8);
        for(int i=1;i<=3;i+=2){
            boolean list=i==1,on=page==i;
            LinearLayout tab=flex(bar,row());tab.setGravity(Gravity.CENTER);tab.setMinimumHeight(dp(48));
            int color=on?SEA:MUTE;icon(tab,list?"thread":"pc",color,22);gap(tab,9);
            fit(tab,txt(list?"会话":"设备",15,color,on));
            press(tab,on?LIGHT:PAPER,18,v->{if(list)home();else device();});if(list)gap(bar,14);
        }
    }
    void device(){
        start(3);LinearLayout content=scrollArea(21);gap(content,15);logo(content);gap(content,26);
        add(content,txt("我的电脑",26,INK,true));gap(content,17);
        LinearLayout info=card(content);LinearLayout heading=add(info,row());icon(heading,"pc",SEA,24);gap(heading,9);
        flex(heading,txt("Windows 笔记本",18,INK,true));fit(heading,chip("已配对",SEA,LIGHT));
        gap(info,15);add(info,txt("连接方式   ·   "+pc.kindName(),15,SEA,true));gap(info,10);
        add(info,label(pc.fixedDirect?"电脑地址   ·   "+pc.ip+":"+pc.port:"中转地址   ·   "+pc.server));gap(info,10);
        add(info,label(pc.fixedDirect?"仅直连，不使用中转":pc.route.isEmpty()?"旧版电脑   ·   "+pc.ip:"设备核对码   ·   "+pc.tag));gap(info,10);
        add(info,label("电脑证书指纹   "+pc.pin.substring(0,12)+"…"));
        gap(content,17);LinearLayout privacy=card(content);add(privacy,txt("会话与隐私",17,INK,true));gap(privacy,10);
        add(privacy,txt("在电脑上选择同步会话。电脑允许后，也可在会话页点「＋」管理同步。消息沿用原会话的权限与额度。",15,MUTE,false)).setLineSpacing(dp(4),1);
        gap(privacy,14);add(privacy,label("离开应用 90 秒后自动锁定。文字草稿在手机加密保存。"));
        gap(content,15);add(content,button("额度与重置时间",false,v->tools.quota()));
        gap(content,10);
        boolean auto=tools.prefs.getBoolean(Watcher.AUTO,false);
        add(content,button(auto?"手机提问直答 · 已开启":"手机提问直答 · 已关闭",false,v->tools.assistant.autoChoice("")));
        int watchers=Watcher.watched(this).size();
        if(watchers>0){
            gap(content,10);add(content,button("关闭全部提醒 · "+watchers,false,v->{
                tools.prefs.edit().remove(Watcher.WATCH).remove(Watcher.ASK).remove(Watcher.SMART).putBoolean(Watcher.AUTO,false).apply();Watcher.update(this);device();
            }));
        }
        gap(content,22);add(content,button("立即锁定",true,v->lock()));gap(content,10);
        TextView remove=add(content,button("移除此电脑",false,v->forget()));remove.setTextColor(WARN);press(remove,night?GOLD:0xfff9ede6,17,v->forget());
        gap(content,21);add(content,label("Codex Pocket    1.3.0")).setGravity(Gravity.CENTER);gap(content,10);nav();
    }
    void home(){
        start(1);active="";records.clear();
        LinearLayout head=add(root,col());pad(head,20,16);
        LinearLayout top=add(head,row());flex(top,txt("会话",28,INK,true));
        signal=fit(top,chip("连接中",MUTE,LINE));gap(top,9);
        action(top,"plus","新建会话或管理同步会话",SEA,LIGHT,v->tools.addMenu());gap(top,7);
        action(top,"refresh","重新连接",SEA,PAPER,v->loadList());gap(head,17);
        if(tools.files.hasShare()){
            LinearLayout hint=add(head,row());flex(hint,label("选择接收会话 · 添加到草稿后再发送"));
            TextView cancel=fit(hint,chip("取消",SEA,LIGHT));cancel.setOnClickListener(v->{tools.files.incoming=null;tools.files.incomingText=null;home();});gap(head,10);
        }
        LinearLayout search=add(head,row());search.setBackground(box(PAPER,17));pad(search,14,0);
        icon(search,"search",MUTE,21);gap(search,8);
        EditText e=flex(search,new EditText(this));e.setSingleLine();e.setBackground(null);pad(e,0,12);
        e.setTextSize(15);e.setTextColor(INK);e.setHintTextColor(MUTE);e.setHint("搜索项目或会话");e.setText(filter);
        e.setImeOptions(EditorInfo.IME_ACTION_SEARCH);head.setFocusableInTouchMode(true);head.requestFocus();
        e.addTextChangedListener(new TextWatcher(){public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){filter=s.toString();drawList();}
            public void afterTextChanged(Editable a){}});
        body=scrollArea(18);nav();drawList();loadList();
    }
    void online(boolean ok){
        signal.setText(ok?(pc.viaPublic?"中转":"直连"):"未连接");signal.setTextColor(ok?SEA:WARN);
        signal.setBackground(box(ok?LIGHT:GOLD,16));signal.setVisibility(ok?View.GONE:View.VISIBLE);
    }
    void later(int ms){
        ui.removeCallbacks(poll);if(!paused)ui.postDelayed(poll,ms);
    }
    void granted(Set<String> ids){
        queuedThreads.retainAll(ids);
        Watcher.retain(this,ids);
    }
    void checkPairing(Exception e){
        // A relay handshake can fail when the phone clock is inaccurate.
        if(!(e instanceof Transport.Failure)||((Transport.Failure)e).fromRelay)return;
        int code=((Transport.Failure)e).status;
        if(code==401||code==410)granted(Collections.emptySet());
    }
    void loadList(){
        if(refreshing||pc==null||page!=1||paused)return;
        int id=epoch;Transport local=pc;refreshing=true;
        pool.execute(()->{try{
            JSONObject response=local.post("/list",tools.overview());
            JSONArray items=response.getJSONArray("rows"),ids=response.optJSONArray("ids");
            Set<String> allowedIds=ids==null?null:SyncSelection.ids(ids);
            ui.post(()->{if(id!=epoch)return;refreshing=false;boolean changed=!threads.toString().equals(items.toString())||!("中转".contentEquals(signal.getText())||"直连".contentEquals(signal.getText()));
                if(allowedIds!=null)granted(allowedIds);
                threads=items;online(true);
                if(tools.toOpen!=null&&!tools.toOpen.isEmpty()){
                    String target=tools.toOpen;tools.toOpen="";
                    for(int i=0;i<items.length();i++)if(target.equals(items.optJSONObject(i).optString("id"))){chat(items.optJSONObject(i));return;}
                }
                if(changed)drawList();checkQueues(items);later(12000);});
        }catch(Exception e){ui.post(()->{if(id!=epoch)return;checkPairing(e);refreshing=false;online(false);threads=new JSONArray();reminderBells.clear();body.removeAllViews();add(body,label(error(e,false)));later(8500);});}});
    }
    // A completed desktop turn can still have queued input. Recheck only
    // previously observed queues, without blocking the first list paint.
    void checkQueues(JSONArray items){
        if(queuedThreads.isEmpty()||paused)return;
        Map<String,JSONObject> targets=new HashMap<>();
        for(int i=0;i<items.length();i++){
            JSONObject t=items.optJSONObject(i);
            if(t!=null&&queuedThreads.contains(t.optString("id"))&&TaskStatus.checkQueue(t.optJSONObject("meta")))
                targets.put(t.optString("id"),t.optJSONObject("meta"));
        }
        if(targets.isEmpty())return;
        int id=epoch;Transport local=pc;
        pool.execute(()->{try{
            JSONArray rows=local.post("/watch",Tools.obj("ids",new JSONArray(targets.keySet()))).getJSONArray("rows");
            ui.post(()->{
                if(epoch!=id||threads!=items||paused)return;
                boolean changed=false;
                for(int i=0;i<rows.length();i++){
                    JSONObject row=rows.optJSONObject(i);
                    if(row==null)continue;
                    String key=row.optString("id");
                    if(TaskStatus.refreshQueue(targets.get(key),row)){
                        queuedThreads.remove(key);changed=true;
                    }
                }
                if(changed)drawList();
            });
        }catch(Exception ignored){/* Try again at the next list refresh. */}});
    }
    String time(long ms){
        if(ms<=0)return "";
        Calendar now=Calendar.getInstance(),then=Calendar.getInstance();then.setTimeInMillis(ms);
        boolean same=now.get(Calendar.YEAR)==then.get(Calendar.YEAR)&&now.get(Calendar.DAY_OF_YEAR)==then.get(Calendar.DAY_OF_YEAR);
        return new SimpleDateFormat(same?"HH:mm":"M月d日 HH:mm",Locale.CHINA).format(new Date(ms));
    }
    void syncReminderBells(){
        if(page!=1||reminderBells.isEmpty())return;
        // Automatic question handling alone does not enable task notifications.
        Set<String> alerts=Watcher.ids(this);
        reminderBells.forEach((id,bell)->bell.setVisibility(alerts.contains(id)?View.VISIBLE:View.GONE));
    }
    void drawList(){
        if(page!=1)return;reminderBells.clear();body.removeAllViews();int n=0;
        ArrayList<JSONObject> list=new ArrayList<>();
        for(int i=0;i<threads.length();i++)if(threads.optJSONObject(i)!=null)list.add(threads.optJSONObject(i));
        list.sort(Comparator.comparing((JSONObject t)->!tools.pinned(t.optString("id"))).thenComparing(t->tools.pinned(t.optString("id"))?"":t.optString("project")));
        String prior="";
        for(JSONObject t:list){
            String name=t.optString("title"),group=t.optString("project");if(!(name+" "+group).toLowerCase(Locale.ROOT).contains(filter.trim().toLowerCase(Locale.ROOT)))continue;
            String key=t.optString("id"),section=tools.pinned(key)?"置顶":group;
            if(!section.equals(prior)){gap(body,4);add(body,txt(section,15,INK,true));gap(body,9);prior=section;}
            LinearLayout l=card(body);press(l,PAPER,20,v->chat(t));
            l.setOnLongClickListener(v->{tools.manage(t);return true;});
            JSONObject meta=t.optJSONObject("meta"),lane=t.optJSONObject("lane");

            LinearLayout heading=add(l,row());TextView thread=flex(heading,txt(name,17,INK,true));
            thread.setMaxLines(2);thread.setEllipsize(TextUtils.TruncateAt.END);
            if(lane!=null&&lane.optInt("count")>0){
                gap(heading,6);fit(heading,chip(lane.optInt("count")+(lane.optBoolean("more")?"+":"")+" 未读",SEA,LIGHT));
            }
            gap(l,8);
            String phase=TaskStatus.listPhase(meta,queuedThreads.contains(key));
            int color=TaskStatus.attention(phase)?WARN:phase.matches("completed|thinking|executing|queued")?SEA:MUTE;
            boolean draft=pictures.containsKey(key)||tools.files.docs.containsKey(key)||(drafts.containsKey(key)?!drafts.get(key).isEmpty():Store.hasDraft(this,key));
            LinearLayout info=add(l,row());
            put(info,new View(this),dp(6),dp(6),0).setBackground(box(color,3));gap(info,7);
            TextView detail=flex(info,txt(TaskStatus.label(phase)+(draft?"  ·  有草稿":""),13,color,false));
            detail.setMaxLines(2);detail.setEllipsize(TextUtils.TruncateAt.END);
            gap(info,6);
            View bell=icon(info,"bell",SEA,16);
            bell.setContentDescription("已开启会话提醒");
            ((LinearLayout.LayoutParams)bell.getLayoutParams()).setMarginEnd(dp(5));
            reminderBells.put(key,bell);
            fit(info,label(time(t.optLong("updated")*1000)));
            gap(body,12);n++;
        }
        syncReminderBells();
        if(n==0){
            gap(body,22);put(body,art(),-1,dp(160),0);gap(body,21);
            String desc=threads.length()>0?"没有匹配的会话":refreshing||"连接中".contentEquals(signal.getText())?"正在读取会话…":"还没有同步的会话";
            add(body,txt(desc,19,INK,true)).setGravity(Gravity.CENTER);gap(body,9);
            if(threads.length()==0&&!refreshing&&!"连接中".contentEquals(signal.getText()))
                add(body,label("点右上角「＋」选择「管理同步会话」，也可在电脑管理页勾选会话并保存。")).setGravity(Gravity.CENTER);
        }
    }
    void chat(JSONObject t){
        start(2);authorized=true;active=t.optString("id");title=t.optString("title");project=t.optString("project");cursor="";signature="";revision="";records.clear();
        LinearLayout header=add(root,row());pad(header,12,10);action(header,"back","返回会话列表",SEA,PAPER,v->home());gap(header,11);
        LinearLayout labels=flex(header,col());threadName=add(labels,txt(title,16,INK,true));
        threadName.setMaxLines(2);threadName.setEllipsize(TextUtils.TruncateAt.END);
        if(!project.isEmpty()){gap(labels,3);add(labels,line(project,13,MUTE,false));}
        gap(header,6);signal=fit(header,chip("同步中",MUTE,LINE));signal.setVisibility(View.GONE);signal.setOnClickListener(v->fetch(false));
        gap(header,5);action(header,"more","会话工具",SEA,PAPER,v->tools.main());
        labels.setOnClickListener(v->tools.main());
        reader=flex(root,new Reader(this));
        LinearLayout bottom=add(root,col());bottom.setBackgroundColor(PAPER);pad(bottom,15,10);
        tools.quick=new QuickBar(tools,bottom);
        queueStatus=tools.quick.status;
        strip=add(bottom,row());drawStrip();
        LinearLayout bar=add(bottom,row());bar.setGravity(Gravity.BOTTOM);
        imageButton=action(bar,"plus","添加图片或文档",SEA,LIGHT,v->tools.files.choose());gap(bar,8);
        compose=flex(bar,new EditText(this));compose.setHint("接着问 Codex…");compose.setTextSize(16);
        compose.setHintTextColor(MUTE);compose.setTextColor(INK);compose.setBackground(box(BG,17));pad(compose,14,11);
        compose.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        compose.setMinHeight(dp(46));compose.setMaxLines(5);bindDraft();
        gap(bar,10);sendButton=action(bar,"send","发送",PAPER,SEA,v->send());
        header.setFocusableInTouchMode(true);header.requestFocus();
        tools.open(t);controls();tools.files.apply();
        fetch(false);
    }

    void fetch(boolean earlier){
        if(pc==null||refreshing||paused||page!=2)return;
        int id=epoch,generation=historyGeneration;String thread=active,anchor=earlier?cursor:"";Transport local=pc;refreshing=true;String rev=revision;
        pool.execute(()->{try{
            JSONObject q=new JSONObject().put("thread",thread);if(!anchor.isEmpty())q.put("cursor",anchor);else if(!rev.isEmpty())q.put("revision",rev);
            if(anchor.isEmpty())q.put("assist",Watcher.allowed(this)&&Watcher.assistants(this).contains(thread)).put("phoneQuestions",Watcher.allowed(this)&&Watcher.smart(this).contains(thread));
            JSONObject result=local.post("/history",q);
            ui.post(()->{
                if(id!=epoch)return;refreshing=false;online(true);
                if(!authorized){
                    authorized=true;
                    if(tools.thread==null)tools.open(Tools.obj("id",active,"title",title,"project",project,"managed",result.optJSONObject("state")!=null&&result.optJSONObject("state").optBoolean("managed")));
                    drawStrip();controls();
                }
                if(generation!=historyGeneration||result.optBoolean("refresh")){revision="";later(120);return;}
                if(result.optBoolean("unchanged")){later(1900);return;}
                if(!earlier)revision=result.optString("revision");
                JSONArray pending=result.optJSONArray("pending"),msgs=result.optJSONArray("messages");
                if(msgs!=null)merge(msgs,result.optString("cursor"),earlier);
                int n=pending==null?0:pending.length();
                if(!earlier){
                    if(n>0)queuedThreads.add(thread);else if(pending!=null)queuedThreads.remove(thread);
                    tools.update(result);
                }
                later(n>0?1200:1800);
            });
        }catch(Exception e){ui.post(()->{
            if(id!=epoch)return;
            refreshing=false;revision="";online(false);queueStatus.setText(error(e,false));
            if(e instanceof Transport.Failure&&(((Transport.Failure)e).status==403||((Transport.Failure)e).status==401||((Transport.Failure)e).status==410)){
                if(((Transport.Failure)e).status==403){queuedThreads.remove(thread);Watcher.remove(this,Collections.singleton(thread));}
                else checkPairing(e);
                records.clear();signature="";threads=new JSONArray();strip.setVisibility(View.GONE);
                if(pictureDialog!=null)pictureDialog.dismiss();
                reader.render(records.values(),false,false,error(e,false));
                authorized=false;tools.quick.questions.setVisibility(View.GONE);tools.reset();controls();return;
            }
            later(6800);
        });}});
    }
    void merge(JSONArray msgs,String next,boolean older){
        boolean first=records.isEmpty();String sig=msgs.toString();
        if(!older&&!first&&signature.equals(sig))return;
        if(!older)signature=sig;
        if(older||first)cursor=next;
        LinkedHashMap<String,JSONObject> part=new LinkedHashMap<>();
        for(int i=0;i<msgs.length();i++){
            JSONObject m=msgs.optJSONObject(i);if(m!=null)part.put(m.optString("id"),m);
        }
        if(older){part.putAll(records);records.clear();records.putAll(part);}
        else records.putAll(part);
        if(first){
            JSONObject pos=tools.position(),lane=tools.thread==null?null:tools.thread.optJSONObject("lane");
            if(pos==null&&lane!=null)pos=lane.optJSONObject("first");
            if(pos!=null){
                if(records.containsKey(pos.optString("id")))reader.focus=pos;
                else if(!paused)tools.jump(pos);
            }
        }
        reader.render(records.values(),older,!cursor.isEmpty(),"");
    }
    boolean authorized;
    List<Pictures> selected(){return pictures.getOrDefault(active,Collections.emptyList());}
    void controls(){
        if(page!=2||compose==null)return;
        boolean ok=authorized&&!sending&&!tools.handover.busy;
        compose.setEnabled(ok);sendButton.setEnabled(ok&&!preparing);
        sendButton.setAlpha(ok&&!preparing?1f:.45f);
        imageButton.setEnabled(ok&&!preparing&&selected().size()<Pictures.MAX);
        imageButton.setAlpha(imageButton.isEnabled()?1f:.45f);
    }
    void pickImages(){
        if(sending||preparing||!authorized)return;
        int limit=Pictures.MAX-selected().size();
        if(limit<1){toast("每次最多附加 4 张图片");return;}
        pickEpoch=epoch;
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,limit>1);
        try{startActivityForResult(i,51);}
        catch(ActivityNotFoundException e){toast("请启用系统文件选择器");}
    }
    void receiveImages(Intent data){
        if(!authorized||sending||preparing)return;
        Set<Uri> uris=new LinkedHashSet<>();
        ClipData clip=data.getClipData();
        if(clip!=null)for(int n=0;n<clip.getItemCount();n++)uris.add(clip.getItemAt(n).getUri());
        if(clip==null&&data.getData()!=null)uris.add(data.getData());uris.remove(null);
        if(uris.isEmpty())return;
        if(uris.size()+selected().size()>Pictures.MAX){toast("每条消息最多 4 张图片，请重新选择");return;}
        int total=uris.size();for(List<Pictures> list:pictures.values())total+=list.size();
        if(total>12){toast("图片草稿较多，请先发送或移除其他会话中的图片");return;}
        int id=epoch;preparing=true;controls();queueStatus.setText("正在处理图片…");
        pool.execute(()->{
            List<Pictures> next=new ArrayList<>();
            for(Uri uri:uris)try{next.add(Pictures.prepare(getContentResolver(),uri));}catch(Exception ignored){}
            ui.post(()->{
                if(id!=epoch)return;
                preparing=false;
                if(authorized&&!next.isEmpty())pictures.computeIfAbsent(active,k->new ArrayList<>()).addAll(next);
                if(authorized&&next.size()<uris.size())toast("部分图片无法读取或尺寸过大，请换一张图片");
                drawStrip();controls();
                if(authorized){queueStatus.setText(selected().isEmpty()?"没有添加图片":"已选 "+selected().size()+" 张 · 轻触预览");later(2000);}
            });
        });
    }
    void drawStrip(){
        strip.removeAllViews();strip.setVisibility(selected().isEmpty()&&tools.files.selected()==null?View.GONE:View.VISIBLE);tools.files.badge(strip);
        strip.setPadding(0,0,0,dp(8));
        int n=0;
        for(Pictures pic:selected()){
            n++;
            FrameLayout tile=put(strip,new FrameLayout(this),dp(68),dp(68),0);
            ImageView img=new ImageView(this);img.setImageBitmap(pic.thumb);
            img.setBackground(box(BG,12));img.setClipToOutline(true);img.setScaleType(ImageView.ScaleType.CENTER_CROP);
            img.setContentDescription("预览图片 "+n);
            img.setOnClickListener(v->showPicture(pic,null));
            tile.addView(img,new FrameLayout.LayoutParams(dp(58),dp(58),Gravity.START|Gravity.BOTTOM));
            TextView remove=txt("×",19,PAPER,false);remove.setGravity(Gravity.CENTER);remove.setContentDescription("移除图片 "+n);
            press(remove,0xe929504d,16,v->{
                if(sending||preparing)return;
                selected().remove(pic);if(selected().isEmpty())pictures.remove(active);
                drawStrip();controls();queueStatus.setText(selected().isEmpty()?"图片已移除":"已选 "+selected().size()+" 张");
            });
            tile.addView(remove,new FrameLayout.LayoutParams(dp(29),dp(29),Gravity.END|Gravity.TOP));
        }
    }
    void historyImage(String ref){showPicture(null,ref);}
    void showPicture(Pictures local,String ref){
        if(opening||!authorized||pc==null||page!=2)return;
        final int id=epoch;final String thread=active;Transport server=pc;
        opening=true;queueStatus.setText("正在打开图片…");
        pool.execute(()->{
            try{
                Bitmap bmp=local!=null?local.preview():Pictures.fromUrl(server.post("/image",new JSONObject().put("thread",thread).put("ref",ref)).getString("data"));
                ui.post(()->{
                    if(id!=epoch||!authorized||paused||isFinishing()){if(id==epoch)opening=false;bmp.recycle();return;}
                    opening=false;queueStatus.setText("图片已加载");later(1500);
                    displayImage(bmp);
                });
            }catch(Exception e){ui.post(()->{
                if(id!=epoch)return;opening=false;queueStatus.setText("图片暂时无法读取");
                toast("请检查连接或在电脑上查看原图");later(2000);
            });}
        });
    }
    void displayImage(Bitmap bmp){
        Dialog dialog=new Dialog(this,night?android.R.style.Theme_Material_NoActionBar:android.R.style.Theme_Material_Light_NoActionBar);
        pictureDialog=dialog;
        LinearLayout layout=col();layout.setBackgroundColor(BG);layout.setFitsSystemWindows(true);
        LinearLayout top=add(layout,row());pad(top,12,10);
        action(top,"back","关闭预览",SEA,PAPER,v->dialog.dismiss());gap(top,10);
        flex(top,txt("图片预览",17,INK,true));fit(top,label("双指缩放"));
        bmp.setDensity(getResources().getDisplayMetrics().densityDpi);
        flex(layout,new Pictures.Zoom(this,bmp));
        dialog.setContentView(layout);dialog.setOnDismissListener(d->{if(pictureDialog==dialog)pictureDialog=null;});
        dialog.show();
    }
    void send(){
        if(sending||preparing||tools.handover.busy||!authorized||pc==null||page!=2)return;
        String text=compose.getText().toString().trim();
        List<Pictures> files=new ArrayList<>(selected());
        Transfers.Doc doc=tools.files.selected();
        if(doc==null&&text.isEmpty()&&files.isEmpty()){toast("请输入消息或添加图片");return;}
        if(text.length()>6000){toast("单条消息最多 6000 个字符");return;}
        String thread=active;Transport local=pc;
        boolean smart=tools.assistant.prepare(thread);
        String seat=tools.state==null?"":tools.state.optString("seat");
        boolean wake=tools.autoWake(thread)&&tools.state!=null&&"desktop".equals(tools.state.optString("role"))&&
            (tools.pending==null||tools.pending.length()==0);
        StringBuilder tag=new StringBuilder(thread);if(doc!=null)tag.append(doc.id);
        for(Pictures file:files)tag.append(':').append(file.id);
        String key=tag+"\n"+text;
        String ticket=tickets.computeIfAbsent(key,k->UUID.randomUUID().toString());
        sending=true;controls();queueStatus.setText(files.isEmpty()?"正在提交…":"正在发送 "+files.size()+" 张图片…");
        remember();
        pool.execute(()->{
            try{
                JSONObject payload=new JSONObject().put("thread",thread).put("id",ticket).put("text",text);
                if(!seat.isEmpty())payload.put("seat",seat);
                if(wake)payload.put("autoWake",true);
                if(smart)payload.put("phoneQuestions",true);
                if(!files.isEmpty()){
                    JSONArray urls=new JSONArray();
                    for(Pictures file:files)urls.put(file.url());
                    payload.put("images",urls);
                }
                if(doc!=null)payload.put("file",doc.json());
                JSONObject r=local.post(doc!=null?"/document":files.isEmpty()?"/send":"/send-images",payload);
                if(!r.getBoolean("queued"))throw new java.io.IOException();
                ui.post(()->{
                    sending=false;tickets.remove(key);if(doc!=null&&doc==tools.files.docs.get(thread))tools.files.docs.remove(thread);
                    if(text.equals(drafts.getOrDefault(thread,"").trim())){drafts.put(thread,"");Store.saveDraft(this,thread,"");}
                    if(files.equals(pictures.get(thread)))pictures.remove(thread);
                    if(pc==local){
                        queuedThreads.add(thread);
                        if(page==1){drawList();checkQueues(threads);}
                    }
                    controls();if(page!=2||!thread.equals(active)||!authorized)return;
                    if(text.equals(compose.getText().toString().trim()))compose.setText("");drawStrip();controls();
                    historyGeneration++;revision="";tools.synced=false;queueStatus.setText("已发到电脑");reader.bottom();later(250);
                });
            }catch(Exception e){ui.post(()->{
                sending=false;controls();if(page!=2||!thread.equals(active)||!authorized)return;
                queueStatus.setText(error(e,false));toast("未确认送达，草稿已保留。请核对会话再重试。");
            });}
        });
    }
}
