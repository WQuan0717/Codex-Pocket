using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace Pocket {
    internal static class Art {
        public static Color C(int value){return Color.FromArgb(value>>16,(value>>8)&255,value&255);}
        public static readonly Color Ink=C(0x173D3D), Sea=C(0x236960), Soft=C(0x50736F),
            Mint=C(0xE8F4EE), Sky=C(0xE9F2F9), Gold=C(0xEFB864), Line=C(0xE0EBE5);
        public static void DrawBox(Graphics g,Color c,float x,float y,float w,float h,float r){
            using(var path=new GraphicsPath())using(var brush=new SolidBrush(c)){
                float d=Math.Min(Math.Min(w,h),r*2);
                path.AddArc(x,y,d,d,180,90);path.AddArc(x+w-d,y,d,d,270,90);
                path.AddArc(x+w-d,y+h-d,d,d,0,90);path.AddArc(x,y+h-d,d,d,90,90);
                path.CloseFigure();g.FillPath(brush,path);
            }
        }
        public static Pen Stroke(Color c,float width){
            return new Pen(c,width){LineJoin=LineJoin.Round,StartCap=LineCap.Round,EndCap=LineCap.Round};
        }
        public static Bitmap Logo(int size,int mode){
            int n=Math.Max(size*3,192);
            using(var hi=new Bitmap(n,n,PixelFormat.Format32bppArgb)){
                using(var g=Graphics.FromImage(hi)){
                    g.SmoothingMode=SmoothingMode.AntiAlias;
                    g.ScaleTransform(n/108f,n/108f);
                    bool small=size<=32;
                    var body=mode==2?C(0x667A85):mode==1?C(0x80663D):Sea;
                    DrawBox(g,C(0xD9EEE6),1,1,106,106,26);
                    if(small){g.TranslateTransform(54,54);g.ScaleTransform(1.12f,1.12f);g.TranslateTransform(-54,-54);}
                    DrawBox(g,C(0x8DB9AE),15,18,78,50,12);
                    DrawBox(g,Color.White,23,25,62,28,6);
                    using(var b=new SolidBrush(mode==1?C(0xE88A56):Gold))g.FillEllipse(b,small?61:65,9,small?29:25,small?29:25);
                    using(var p=new GraphicsPath())using(var b=new SolidBrush(body)){
                        p.AddBezier(11,39,11,35,13,34,18,35);
                        p.AddBezier(18,35,38,41,70,41,90,35);
                        p.AddBezier(90,35,95,34,97,35,97,39);
                        p.AddLine(97,39,97,61);
                        p.AddBezier(97,61,97,80,73,91,54,97);
                        p.AddBezier(54,97,35,91,11,80,11,61);
                        p.CloseFigure();g.FillPath(b,p);
                    }
                    if(mode==2){
                        DrawBox(g,Color.White,36,51,12,29,4);DrawBox(g,Color.White,60,51,12,29,4);
                    }else using(var p=Stroke(Color.White,small?9.5f:6.5f)){
                        g.DrawLines(p,new[]{new Point(33,53),new Point(46,64),new Point(33,75)});
                        g.DrawLine(p,56,75,75,75);
                    }
                }
                var result=new Bitmap(size,size,PixelFormat.Format32bppArgb);
                using(var g=Graphics.FromImage(result)){
                    g.CompositingMode=CompositingMode.SourceCopy;
                    g.InterpolationMode=InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode=PixelOffsetMode.Half;
                    g.DrawImage(hi,0,0,size,size);
                }
                return result;
            }
        }
        [DllImport("user32.dll")]static extern bool DestroyIcon(IntPtr hIcon);
        public static Icon MakeIcon(int size,int mode){
            using(var bmp=Logo(size,mode)){
                var h=bmp.GetHicon();
                try{using(var icon=Icon.FromHandle(h))return (Icon)icon.Clone();}
                finally{DestroyIcon(h);}
            }
        }
    }
}
