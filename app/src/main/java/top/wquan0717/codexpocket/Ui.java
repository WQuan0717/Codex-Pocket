package top.wquan0717.codexpocket;

import android.app.Activity;
import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.*;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.*;
import android.widget.*;

class Ui extends Activity {
    static int BG=0xfff5f7f4, PAPER=0xffffffff, INK=0xff18393b, SEA=0xff20675f, MUTE=0xff607877,
        LIGHT=0xffdff0e9, LINE=0xffe2eae5, BLUE=0xffe8edf7, GOLD=0xfff8ecd7, WARN=0xff9a4b36;
    boolean night;
    void palette(){
        night=(getResources().getConfiguration().uiMode&48)==32;
        if(night){
            BG=0xff121c1c;PAPER=0xff1c2929;INK=0xffe1eeea;SEA=0xff90d3c0;MUTE=0xffa5bbb7;
            LIGHT=0xff233f3b;LINE=0xff2c403f;BLUE=0xff2a3b4a;GOLD=0xff483929;WARN=0xffffbb9e;
        }else{
            BG=0xfff5f7f4;PAPER=0xffffffff;INK=0xff18393b;SEA=0xff20675f;MUTE=0xff607877;
            LIGHT=0xffdff0e9;LINE=0xffe2eae5;BLUE=0xffe8edf7;GOLD=0xfff8ecd7;WARN=0xff9a4b36;
        }
        getWindow().setStatusBarColor(BG);getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(night?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    }
    int dp(float v){return Math.round(v*getResources().getDisplayMetrics().density);}
    GradientDrawable box(int color,int r){
        GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(r));return d;
    }
    void pad(View v,int h,int vert){v.setPadding(dp(h),dp(vert),dp(h),dp(vert));}
    void press(View v,int color,int radius,View.OnClickListener action){
        v.setBackground(new RippleDrawable(android.content.res.ColorStateList.valueOf(0x22426964),box(color,radius),box(PAPER,radius)));
        v.setOnClickListener(action);
    }
    LinearLayout layout(boolean vertical){
        LinearLayout l=new LinearLayout(this);l.setOrientation(vertical?1:0);
        if(!vertical)l.setGravity(Gravity.CENTER_VERTICAL);return l;
    }
    LinearLayout col(){return layout(true);}
    LinearLayout row(){return layout(false);}
    <T extends View>T put(LinearLayout parent,T v,int w,int h,float weight){
        parent.addView(v,new LinearLayout.LayoutParams(w,h,weight));return v;
    }
    <T extends View>T add(LinearLayout p,T v){return put(p,v,-1,-2,0);}
    <T extends View>T fit(LinearLayout p,T v){return put(p,v,-2,-2,0);}
    <T extends View>T flex(LinearLayout p,T v){
        return p.getOrientation()==1?put(p,v,-1,0,1):put(p,v,0,-2,1);
    }
    void gap(LinearLayout p,int size){put(p,new Space(this),dp(size),dp(size),0);}
    TextView txt(String s,float size,int color,boolean bold){
        TextView v=new TextView(this);v.setText(s);v.setTextSize(TypedValue.COMPLEX_UNIT_SP,size);v.setTextColor(color);
        if(bold)v.setTypeface(Typeface.create("sans-serif-medium",Typeface.BOLD));
        v.setLineSpacing(dp(2),1);v.setIncludeFontPadding(false);return v;
    }
    TextView label(String s){return txt(s,13,MUTE,false);}
    TextView line(String s,int size,int color,boolean bold){
        TextView v=txt(s,size,color,bold);v.setSingleLine();v.setEllipsize(TextUtils.TruncateAt.END);return v;
    }
    TextView button(String s,boolean primary,View.OnClickListener action){
        TextView v=txt(s,16,primary?PAPER:SEA,true);v.setGravity(Gravity.CENTER);pad(v,14,12);
        v.setMinHeight(dp(50));press(v,primary?SEA:LIGHT,17,action);return v;
    }
    TextView chip(String s,int fg,int bg){
        TextView v=txt(s,12,fg,true);v.setBackground(box(bg,16));pad(v,11,6);return v;
    }
    LinearLayout card(LinearLayout p){LinearLayout l=add(p,col());l.setBackground(box(PAPER,21));pad(l,18,17);return l;}
    View glyph(String type,int color){
        View v=new View(this){
            final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
            protected void onDraw(Canvas c){
                c.scale(getWidth()/24f,getHeight()/24f);pen.setColor(color);pen.setStyle(Paint.Style.STROKE);
                pen.setStrokeCap(Paint.Cap.ROUND);pen.setStrokeJoin(Paint.Join.ROUND);pen.setStrokeWidth(1.9f);
                Path p=new Path();
                switch(type){
                case "bell":
                    p.moveTo(12,3.5f);p.cubicTo(8.3f,3.5f,6,6.2f,6,10);
                    p.cubicTo(6,14,4,15,4,16.5f);p.quadTo(4,17.5f,5,17.5f);
                    p.lineTo(19,17.5f);p.quadTo(20,17.5f,20,16.5f);
                    p.cubicTo(20,15,18,14,18,10);p.cubicTo(18,6.2f,15.7f,3.5f,12,3.5f);p.close();
                    c.drawLine(12,2,12,3.5f,pen);
                    p.moveTo(10,20.5f);p.quadTo(12,22.8f,14,20.5f);break;
                case "plus":c.drawLine(5,12,19,12,pen);c.drawLine(12,5,12,19,pen);break;
                case "more":pen.setStyle(Paint.Style.FILL);for(int x=5;x<=19;x+=7)c.drawCircle(x,12,1.8f,pen);break;
                case "image":
                    c.drawRoundRect(2.5f,3,21.5f,21,4,4,pen);c.drawCircle(8.3f,8.8f,1.7f,pen);
                    p.moveTo(3,17);p.lineTo(8.3f,12.5f);p.lineTo(12,16);p.lineTo(16.5f,10.8f);p.lineTo(21,15.6f);break;
                case "scan":
                    for(int i=0;i<4;i++){c.drawLine(4,4,9,4,pen);c.drawLine(4,4,4,9,pen);c.rotate(90,12,12);}
                    c.drawLine(7,12,17,12,pen);break;
                case "pc":
                    c.drawRoundRect(2.5f,4,21.5f,17,2,2,pen);c.drawLine(12,17,12,20,pen);c.drawLine(7,20,17,20,pen);break;
                case "back":p.moveTo(15,5);p.lineTo(8,12);p.lineTo(15,19);break;
                case "go":p.moveTo(9,7);p.lineTo(14,12);p.lineTo(9,17);break;
                case "refresh":c.drawArc(3,3,21,21,12,300,false,pen);p.moveTo(17.98f,5.31f);p.lineTo(21,8);p.lineTo(21,2);p.moveTo(21,8);p.lineTo(15,8);break;
                case "send":p.moveTo(12,20);p.lineTo(12,4);p.moveTo(5,11);p.lineTo(12,4);p.lineTo(19,11);break;
                case "search":c.drawCircle(10,10,6.8f,pen);c.drawLine(15,15,21,21,pen);break;
                default:p.moveTo(4,4);p.lineTo(20,4);p.quadTo(22,4,22,6);p.lineTo(22,15);p.quadTo(22,17,20,17);p.lineTo(9,17);p.lineTo(4,21);p.lineTo(4,17);p.quadTo(2,17,2,15);p.lineTo(2,6);p.quadTo(2,4,4,4);c.drawLine(7,9,16,9,pen);c.drawLine(7,13,12,13,pen);
                }c.drawPath(p,pen);
            }
        };return v;
    }
    View icon(LinearLayout p,String type,int color,int size){return put(p,glyph(type,color),dp(size),dp(size),0);}
    LinearLayout action(LinearLayout p,String type,String description,int color,int bg,View.OnClickListener hit){
        LinearLayout b=put(p,row(),dp(44),dp(44),0);b.setGravity(Gravity.CENTER);icon(b,type,color,22);b.setContentDescription(description);
        press(b,bg,16,hit);return b;
    }
    View art(){
        View v=new View(this){
            final Paint b=new Paint(Paint.ANTI_ALIAS_FLAG);
            void rect(Canvas c,int l,int t,int r,int bottom,int radius,int color){
                b.setStyle(Paint.Style.FILL);b.setColor(color);c.drawRoundRect(l,t,r,bottom,radius,radius,b);
            }
            protected void onDraw(Canvas c){
                float s=Math.min(getWidth()/322f,getHeight()/194f);
                c.translate((getWidth()-322*s)/2f,(getHeight()-194*s)/2f);c.scale(s,s);
                rect(c,0,0,322,194,26,0xffdfefe8);
                b.setColor(0xfff4cf8a);c.drawCircle(248,49,26,b);
                b.setColor(0xffc7e2d9);c.drawOval(-20,93,284,278,b);
                b.setColor(0xffb7dace);c.drawOval(122,116,382,254,b);
                rect(c,52,42,230,149,12,0xff2b5556);rect(c,59,49,223,142,7,0xfffcfdfb);
                rect(c,38,147,245,157,6,0xff729f99);
                rect(c,75,65,111,73,4,0xffadccc2);rect(c,75,82,171,88,3,0xffdceae4);
                rect(c,75,101,153,123,11,0xffd8eee4);rect(c,83,109,132,114,3,0xff5c9d8e);
                rect(c,183,74,249,174,12,0xff285856);rect(c,188,80,244,169,8,0xffeff8f3);
                rect(c,196,103,235,141,10,SEA);
                b.setColor(PAPER);b.setStyle(Paint.Style.STROKE);b.setStrokeWidth(3f);b.setStrokeCap(Paint.Cap.ROUND);
                c.drawLine(204,115,211,122,b);c.drawLine(211,122,204,129,b);c.drawLine(216,129,227,129,b);
                c.drawArc(249,82,284,117,220,80,false,b);c.drawArc(255,88,278,111,220,80,false,b);
                rect(c,208,156,224,159,2,0xff90b9ae);
            }
        };v.setBackground(box(LIGHT,25));v.setClipToOutline(true);return v;
    }
}
