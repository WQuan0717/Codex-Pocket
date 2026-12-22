package top.wquan0717.codexpocket;

import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.view.*;
import android.widget.ImageView;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.*;

final class Pictures {
    static final int MAX=4;
    private static final int LIMIT=1200000;
    final String id=UUID.randomUUID().toString();
    final Bitmap thumb;
    private final String prefix;
    private final byte[] bytes;
    private Pictures(String kind,byte[] pixels,Bitmap icon){prefix="data:image/"+kind+";base64,";bytes=pixels;thumb=icon;}
    String url(){return prefix+Base64.getEncoder().encodeToString(bytes);}
    Bitmap preview()throws IOException{return decode(ImageDecoder.createSource(ByteBuffer.wrap(bytes)),2048);}
    static Bitmap fromUrl(String url)throws IOException{
        int split=url.indexOf(',');
        if(split<0||split>32||url.length()>4000100||!url.substring(0,split).matches("data:image/(jpeg|png|webp);base64"))throw new IOException();
        return decode(ImageDecoder.createSource(ByteBuffer.wrap(Base64.getDecoder().decode(url.substring(split+1)))),2560);
    }
    static Bitmap decode(ImageDecoder.Source source,int max)throws IOException{
        return ImageDecoder.decodeBitmap(source,(decoder,info,s)->{
            int w=info.getSize().getWidth(),h=info.getSize().getHeight();
            if(w<1||h<1||(long)w*h>145000000L||Math.max(w,h)>60000)throw new IllegalArgumentException();
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB));
            float scale=Math.min(1f,max/(float)Math.max(w,h));
            if(scale<1)decoder.setTargetSize(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
        });
    }
    // Decode the selected document, not its metadata. Keep sharp text when a
    // screenshot fits losslessly. Flatten transparency on white for JPEG.
    static Pictures prepare(ContentResolver resolver,Uri uri)throws IOException{
        if(uri==null||!"content".equals(uri.getScheme()))throw new IOException();
        Bitmap src=decode(ImageDecoder.createSource(resolver,uri),2048);
        try{
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            boolean png=src.compress(Bitmap.CompressFormat.PNG,100,data)&&data.size()<=LIMIT;
            if(!png){
                if(src.hasAlpha()){
                    Bitmap flat=Bitmap.createBitmap(src.getWidth(),src.getHeight(),Bitmap.Config.ARGB_8888);
                    Canvas canvas=new Canvas(flat);canvas.drawColor(Color.WHITE);canvas.drawBitmap(src,0,0,null);
                    src.recycle();src=flat;
                }
                for(int q:new int[]{90,82,72,60,48}){
                    data.reset();if(!src.compress(Bitmap.CompressFormat.JPEG,q,data))throw new IOException();
                    if(data.size()<=LIMIT)break;
                }
            }
            if(data.size()==0||data.size()>LIMIT)throw new IOException();
            int edge=Math.min(src.getWidth(),src.getHeight());
            Bitmap square=Bitmap.createBitmap(src,(src.getWidth()-edge)/2,(src.getHeight()-edge)/2,edge,edge);
            Bitmap icon=Bitmap.createScaledBitmap(square,144,144,true);
            if(icon==src)icon=src.copy(Bitmap.Config.ARGB_8888,false);
            if(square!=src&&square!=icon)square.recycle();
            return new Pictures(png?"png":"jpeg",data.toByteArray(),icon);
        }finally{src.recycle();}
    }

    static final class Zoom extends ImageView {
        private final Matrix matrix=new Matrix();
        private final ScaleGestureDetector pinch;
        private final GestureDetector taps;
        private final Bitmap pixels;
        private float min;
        Zoom(Context c,Bitmap image){
            super(c);pixels=image;setImageBitmap(image);setScaleType(ScaleType.MATRIX);
            setContentDescription("图片预览，双指缩放，双击放大或还原");
            pinch=new ScaleGestureDetector(c,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
                @Override public boolean onScale(ScaleGestureDetector d){
                    zoom(d.getScaleFactor(),d.getFocusX(),d.getFocusY());return true;
                }
            });
            taps=new GestureDetector(c,new GestureDetector.SimpleOnGestureListener(){
                @Override public boolean onDown(MotionEvent e){return true;}
                @Override public boolean onDoubleTap(MotionEvent e){if(scale()>min*1.05f)reset();else zoom(2.7f,e.getX(),e.getY());return true;}
                @Override public boolean onScroll(MotionEvent a,MotionEvent b,float x,float y){
                    if(!pinch.isInProgress()&&b.getPointerCount()==1){matrix.postTranslate(-x,-y);bound();}return true;
                }
            });
        }
        private float scale(){float[] v=new float[9];matrix.getValues(v);return v[0];}
        private void zoom(float f,float x,float y){
            float s=scale();float next=Math.max(min,Math.min(s*f,min*8));
            matrix.postScale(next/s,next/s,x,y);bound();
        }
        private void bound(){
            RectF box=new RectF(0,0,pixels.getWidth(),pixels.getHeight());matrix.mapRect(box);
            float dx=box.width()<=getWidth()?getWidth()/2f-box.centerX():Math.min(0,-box.left)+Math.max(0,getWidth()-box.right);
            float dy=box.height()<=getHeight()?getHeight()/2f-box.centerY():Math.min(0,-box.top)+Math.max(0,getHeight()-box.bottom);
            matrix.postTranslate(dx,dy);setImageMatrix(matrix);
        }
        private void reset(){
            min=Math.min(getWidth()/(float)pixels.getWidth(),getHeight()/(float)pixels.getHeight());
            matrix.setScale(min,min);bound();
        }
        @Override protected void onSizeChanged(int w,int h,int oldw,int oldh){super.onSizeChanged(w,h,oldw,oldh);if(w>0&&h>0)reset();}
        @Override public boolean onTouchEvent(MotionEvent e){pinch.onTouchEvent(e);taps.onTouchEvent(e);return true;}
    }
}
