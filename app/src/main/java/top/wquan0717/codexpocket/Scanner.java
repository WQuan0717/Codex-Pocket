package top.wquan0717.codexpocket;
import android.app.Activity;
import android.content.*;
import android.graphics.*;
import android.hardware.Camera;
import android.net.Uri;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import java.util.*;
import java.io.*;
import java.util.function.Consumer;

@SuppressWarnings("deprecation")
final class Scanner extends FrameLayout implements SurfaceHolder.Callback,Camera.PreviewCallback {
    private Camera camera;
    private final Activity activity;
    private final SurfaceView preview;
    private final Consumer<String> done;
    private final Runnable quit;
    private volatile boolean decoding=false,closed=false;
    private final int w,h;
    private long last;
    Scanner(Activity a,Consumer<String> found,Runnable back){
        super(a);activity=a;done=found;quit=back;
        setBackgroundColor(0xff1b4546);setClickable(true);
        w=getResources().getDisplayMetrics().widthPixels;h=getResources().getDisplayMetrics().heightPixels;
        preview=new SurfaceView(a);addView(preview);preview.getHolder().addCallback(this);
        View overlay=new View(a){
            protected void onDraw(Canvas canvas){
                float side=Math.min(getWidth()*.76f,getHeight()*.56f),left=(getWidth()-side)/2,top=(getHeight()-side)*.46f;
                Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);p.setColor(0xa11d3433);
                canvas.drawRect(0,0,getWidth(),top,p);canvas.drawRect(0,top+side,getWidth(),getHeight(),p);
                canvas.drawRect(0,top,left,top+side,p);canvas.drawRect(left+side,top,getWidth(),top+side,p);
                p.setColor(0xffd7efdc);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(dp(3));
                canvas.drawRoundRect(left,top,left+side,top+side,dp(22),dp(22),p);
            }
        };addView(overlay,new LayoutParams(-1,-1));
        TextView label=button("将二维码对准取景框\n\n扫描电脑上的 Codex Pocket 配对码");
        addView(label,new LayoutParams(-1,dp(122),Gravity.TOP));
        LinearLayout bar=new LinearLayout(a);bar.setGravity(Gravity.CENTER);
        TextView cancel=button("取消"),light=button("手电筒");
        cancel.setOnClickListener(v->quit.run());
        light.setOnClickListener(v->{try{
            Camera.Parameters p=camera.getParameters();boolean on=!"torch".equals(p.getFlashMode());
            p.setFlashMode(on?"torch":"off");camera.setParameters(p);light.setText(on?"关闭手电筒":"手电筒");
        }catch(Exception e){Toast.makeText(a,"此相机暂不支持补光",Toast.LENGTH_SHORT).show();}});
        for(TextView action:new TextView[]{cancel,light}){
            android.graphics.drawable.GradientDrawable bg=new android.graphics.drawable.GradientDrawable();
            bg.setColor(0xffeef5ee);bg.setCornerRadius(dp(24));action.setBackground(bg);
            action.setTextColor(0xff335b53);action.setPadding(dp(19),dp(12),dp(19),dp(12));
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-2,dp(48));lp.setMargins(dp(8),0,dp(8),0);
            bar.addView(action,lp);
        }
        addView(bar,new LayoutParams(-1,dp(120),Gravity.BOTTOM));
        setOnClickListener(v->{try{camera.autoFocus(null);}catch(Exception ignored){}});
    }
    private int dp(int x){return (int)(x*getResources().getDisplayMetrics().density);}
    private TextView button(String s){
        TextView t=new TextView(activity);t.setText(s);t.setTextSize(16);t.setTextColor(Color.WHITE);
        t.setGravity(Gravity.CENTER);t.setPadding(dp(24),dp(16),dp(24),dp(16));return t;
    }
    public void surfaceCreated(SurfaceHolder holder){
        try{
            camera=Camera.open();
            Camera.Parameters p=camera.getParameters();
            Camera.Size best=Collections.min(p.getSupportedPreviewSizes(),Comparator.comparingInt(s->Math.abs(s.width-1280)+Math.abs(s.height-720)));
            p.setPreviewSize(best.width,best.height);p.setPreviewFormat(ImageFormat.NV21);
            if(p.getSupportedFocusModes().contains("continuous-picture"))p.setFocusMode("continuous-picture");
            camera.setParameters(p);Camera.CameraInfo info=new Camera.CameraInfo();Camera.getCameraInfo(0,info);
            camera.setDisplayOrientation(info.orientation);
            float scale=Math.max((float)h/best.width,(float)w/best.height);
            preview.setLayoutParams(new LayoutParams((int)(best.height*scale),(int)(best.width*scale),Gravity.CENTER));
            camera.setPreviewDisplay(holder);camera.setPreviewCallback(this);camera.startPreview();
        }catch(Exception e){post(()->{if(!closed){quit.run();Toast.makeText(activity,"相机无法启动，可从图片识别二维码",Toast.LENGTH_LONG).show();}});}
    }
    static String image(ContentResolver cr,Uri uri)throws Exception{
        BitmapFactory.Options o=new BitmapFactory.Options();o.inJustDecodeBounds=true;
        try(InputStream s=cr.openInputStream(uri)){BitmapFactory.decodeStream(s,null,o);}
        if(o.outWidth<=0||o.outHeight<=0)throw new IOException();
        o.inJustDecodeBounds=false;o.inSampleSize=1;
        while(Math.max(o.outWidth,o.outHeight)/o.inSampleSize>2100)o.inSampleSize*=2;
        Bitmap bmp;try(InputStream s=cr.openInputStream(uri)){bmp=BitmapFactory.decodeStream(s,null,o);}
        if(bmp==null)throw new IOException();
        int w=bmp.getWidth(),h=bmp.getHeight();int[] rgb=new int[w*h];
        bmp.getPixels(rgb,0,w,0,0,w,h);bmp.recycle();
        return QrReader.read(new RGBLuminanceSource(w,h,rgb));
    }
    public void onPreviewFrame(byte[] data,Camera c){
        if(data==null||closed||decoding||System.currentTimeMillis()-last<230)return;
        last=System.currentTimeMillis();decoding=true;Camera.Size size=c.getParameters().getPreviewSize();
        final byte[] luminance=Arrays.copyOf(data,size.width*size.height);
        new Thread(()->{
            try{
                String text=QrReader.read(new PlanarYUVLuminanceSource(luminance,size.width,size.height,0,0,size.width,size.height,false));
                activity.runOnUiThread(()->{if(!closed)done.accept(text);});
            }catch(Exception ignored){}finally{decoding=false;}
        }).start();
    }
    public void surfaceChanged(SurfaceHolder h,int f,int w,int height){}
    public void surfaceDestroyed(SurfaceHolder h){release();}
    void release(){
        closed=true;
        if(camera!=null){try{camera.setPreviewCallback(null);camera.stopPreview();}catch(Exception ignored){}camera.release();camera=null;}
    }
}
