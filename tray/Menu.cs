using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Windows.Forms;

namespace Pocket {
    internal sealed class Status {
        public string Detail="正在启动…",Phase;
        public bool Ready, Paused, AutoStart, Paired;
        public int Count;
        public int Mode { get {return Paused?2:Ready&&(Phase==null||Phase=="online")?0:1;} }
        public string Summary {
            get {
                if(Paused)return "已暂停手机访问";
                if(!Ready)return Detail;
                if(Phase=="new")return "打开管理页选择连接方式";
                if(Phase=="unavailable")return "等待直连网卡恢复";
                if(Phase=="revoked")return "设备已停用 · 请重新登记";
                if(Phase=="connecting")return "正在重连中转";
                return Paired?"运行中  ·  已授权 "+Count+" 个会话":"运行中  ·  等待手机配对";
            }
        }
    }
    internal sealed class TrayMenu:ContextMenuStrip {
        internal static bool Dark;
        internal static Color Surface{get{return Dark?Art.C(0x192A28):Color.White;}}
        static void Theme(){
            try{Dark=Convert.ToInt32(Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize","AppsUseLightTheme",1))==0;}catch{Dark=false;}
        }
        readonly float scale;
        readonly Status status;
        internal readonly ToolStripMenuItem OpenWeb, Pause, Restart, Startup, Quit;
        int D(float value){return (int)Math.Round(value*scale);}
        ToolStripMenuItem Entry(string text,string tag,int height,Action action){
            var item=new ToolStripMenuItem(text,null,delegate{action();});
            item.AutoSize=false;item.Size=new Size(D(257),D(height));item.Tag=tag;
            Items.Add(item);return item;
        }
        public TrayMenu(float scale,Status status,Action show,Action pause,Action restart,Action startup,Action quit){
            this.scale=scale;this.status=status;
            MinimumSize=new Size(D(264),0);BackColor=Color.White;
            Padding=new Padding(D(6));ShowImageMargin=false;ShowCheckMargin=false;
            Renderer=new Painter(scale,status);
            Entry("Codex Pocket 1.3","head",76,show);
            OpenWeb=Entry("打开管理页","open",42,show);
            Pause=Entry("暂停手机访问","pause",42,pause);
            Restart=Entry("重新连接","refresh",42,restart);
            Items.Add(new ToolStripSeparator());
            Startup=Entry("登录时自动启动","startup",42,startup);
            Items.Add(new ToolStripSeparator());
            Quit=Entry("退出本次运行","exit",42,quit);
            Opening+=delegate{Theme();BackColor=Surface;Sync();};Sync();
        }
        public void Sync(){
            Items[0].AccessibleName="Codex Pocket，"+status.Summary;
            Pause.Text=status.Paused?"恢复手机访问":"暂停手机访问";
            Pause.Tag=status.Paused?"play":"pause";
            OpenWeb.Enabled=status.Ready;
            Startup.Checked=status.AutoStart;
            Startup.AccessibleName=Startup.Text+(status.AutoStart?"，已开启":"，已关闭");
            Restart.Enabled=!status.Paused;
            Invalidate();
        }
        sealed class Painter:ToolStripRenderer {
            readonly float scale;
            readonly Status status;
            public Painter(float scale,Status status){this.scale=scale;this.status=status;}
            static void Label(Graphics g,string text,float x,float y,float w,float h,float size,Color color,bool bold){
                using(var brush=new SolidBrush(color))
                using(var font=new Font("Microsoft YaHei UI",size,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel))
                using(var layout=new StringFormat{LineAlignment=StringAlignment.Center,Trimming=StringTrimming.EllipsisCharacter,FormatFlags=StringFormatFlags.NoWrap}){
                    g.DrawString(text,font,brush,new RectangleF(x,y,w,h),layout);
                }
            }
            static void Glyph(Graphics g,string name,Color c){
                using(var pen=Art.Stroke(c,2.1f))using(var fill=new SolidBrush(c)){
                    switch(name){
                        case "open":
                            g.DrawLine(pen,14,3,21,3);g.DrawLine(pen,21,3,21,10);g.DrawLine(pen,21,3,10,14);
                            g.DrawLines(pen,new[]{new Point(10,5),new Point(4,5),new Point(4,20),new Point(19,20),new Point(19,14)});
                            break;
                        case "pause":
                            Art.DrawBox(g,c,5,4,5,16,1.7f);Art.DrawBox(g,c,14,4,5,16,1.7f);break;
                        case "play":g.FillPolygon(fill,new[]{new Point(6,3),new Point(21,12),new Point(6,21)});break;
                        case "refresh":
                            using(var path=new GraphicsPath()){
                                path.AddArc(3,3,18,18,10,305);
                                path.AddLine(path.GetLastPoint(),new PointF(21,8.27f));
                                g.DrawPath(pen,path);
                            }
                            g.DrawLines(pen,new[]{new PointF(15,8.27f),new PointF(21,8.27f),new PointF(21,2.27f)});break;
                        case "startup":
                            g.DrawRectangle(pen,3,4,18,13);g.DrawLine(pen,12,17,12,21);g.DrawLine(pen,8,21,16,21);
                            g.DrawLines(pen,new[]{new Point(8,11),new Point(11,14),new Point(16,8)});break;
                        case "exit":
                            g.DrawArc(pen,3,3,18,18,-53,286);g.DrawLine(pen,12,2,12,11);break;
                    }
                }
            }
            protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e){e.Graphics.Clear(Surface);}
            protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e){
                using(var p=new Pen(Dark?Art.C(0x344A46):Art.Line))e.Graphics.DrawRectangle(p,0,0,e.ToolStrip.Width-1,e.ToolStrip.Height-1);
            }
            protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e){
                using(var p=new Pen(Dark?Art.C(0x344A46):Art.Line))e.Graphics.DrawLine(p,14*scale,e.Item.Height/2,e.Item.Width-14*scale,e.Item.Height/2);
            }
            protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e){}
            protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e){}
            protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e){
                var g=e.Graphics;var saved=g.Save();var item=e.Item;
                g.ScaleTransform(scale,scale);
                g.SmoothingMode=SmoothingMode.AntiAlias;g.TextRenderingHint=TextRenderingHint.ClearTypeGridFit;
                // WinForms gives fixed items and separators different widths. Center the drawing on the menu.
                int inset=Math.Max(item.Bounds.Left,e.ToolStrip.ClientSize.Width-item.Bounds.Right);
                float w=(e.ToolStrip.ClientSize.Width-2*inset)/scale,h=item.Height/scale;
                g.TranslateTransform((inset-item.Bounds.Left)/scale,0);
                string name=item.Tag as string;
                if(name=="head"){
                    var bg=Dark?Art.C(status.Paused?0x233942:status.Ready?0x23433D:0x463B2C):status.Paused?Art.Sky:status.Ready?Art.Mint:Art.C(0xFCF3DD);
                    Art.DrawBox(g,bg,3,3,w-6,h-7,14);
                    using(var icon=Art.Logo((int)(42*scale),status.Mode))g.DrawImage(icon,14,17,42,42);
                    Label(g,item.Text,65,12,w-69,28,16,Dark?Art.C(0xE0EFEB):Art.Ink,true);
                    Label(g,status.Summary,65,38,w-69,26,12,Dark?Art.C(0xABC7BF):Art.Soft,false);
                }else{
                    if(item.Selected&&item.Enabled)Art.DrawBox(g,Dark?Art.C(0x25423C):Art.Mint,3,1,w-6,h-2,9);
                    Color fg=item.Enabled?(Dark?Art.C(0xE0EFEB):Art.Ink):Art.C(0x94AAA5),ic=item.Enabled?(Dark?Art.C(0x93D6C1):Art.Sea):fg;
                    Label(g,item.Text,49,0,w-105,h,14,fg,false);
                    if(name=="startup"){
                        bool on=status.AutoStart;
                        Art.DrawBox(g,on?(Dark?Art.C(0x408B79):Art.Sea):Art.C(Dark?0x607670:0xBCC9C7),w-51,(h-20)/2,36,20,10);
                        g.FillEllipse(Brushes.White,w-(on?32:48),(h-14)/2,14,14);
                    }
                    g.TranslateTransform(15,(h-21)/2);g.ScaleTransform(.875f,.875f);
                    Glyph(g,name,ic);
                }
                g.Restore(saved);
            }
        }
    }
}
