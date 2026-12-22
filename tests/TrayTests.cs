using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Drawing.Imaging;
using System.Diagnostics;

namespace Pocket {
    static class Tests {
        static void Check(bool result,string label){if(!result)throw new Exception(label);}
        static void Capture(TrayMenu menu,string path){
            menu.CreateControl();menu.PerformLayout();
            menu.Size=menu.GetPreferredSize(Size.Empty);
            using(var bmp=new Bitmap(menu.Width,menu.Height)){
                menu.DrawToBitmap(bmp,new Rectangle(Point.Empty,menu.Size));
                bmp.Save(path,ImageFormat.Png);
            }
        }
        [STAThread]public static int Main(string[] args){
            Program.SetProcessDPIAware();Application.EnableVisualStyles();
            var root=args[0];
            try{
                float dpi;using(var g=Graphics.FromHwnd(IntPtr.Zero))dpi=Math.Max(1f,g.DpiX/96f);
                foreach(var scale in new[]{1f,1.25f,1.5f,1.75f,2f}){
                    var status=new Status{Ready=true,Paired=true,Count=4,AutoStart=true};
                    int hits=0;Action act=delegate{hits++;};
                    using(var menu=new TrayMenu(scale,status,act,act,act,act,act)){
                        var dir=Path.Combine(root,"scale-"+(int)(100*scale));
                        Directory.CreateDirectory(dir);
                        Capture(menu,Path.Combine(dir,"active.png"));
                        TrayMenu.Dark=true;Capture(menu,Path.Combine(dir,"dark.png"));TrayMenu.Dark=false;
                        Check(menu.OpenWeb.Enabled&&menu.Startup.Checked&&menu.Pause.Text=="暂停手机访问","active");
                        menu.OpenWeb.PerformClick();menu.Pause.PerformClick();menu.Startup.PerformClick();
                        status.Ready=false;status.Paused=true;status.AutoStart=false;menu.Sync();
                        Capture(menu,Path.Combine(dir,"paused.png"));
                        Check(!menu.OpenWeb.Enabled&&!menu.Restart.Enabled&&!menu.Startup.Checked&&menu.Pause.Text=="恢复手机访问","paused");
                        menu.Pause.PerformClick();status.Paused=false;status.Detail="等待 Tailscale 上线";menu.Sync();
                        Capture(menu,Path.Combine(dir,"waiting.png"));
                        Check(menu.Restart.Enabled&&!menu.OpenWeb.Enabled,"waiting");
                        menu.Restart.PerformClick();menu.Quit.PerformClick();Check(hits==6,"callbacks");
                    }
                }
                using(var bmp=Art.Logo(128,0))bmp.Save(Path.Combine(root,"mark.png"),ImageFormat.Png);
                var exe=Path.Combine(root,"Codex Pocket.exe");
                string dirName=Path.Combine(root,"Startup test "+Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(dirName);
                var prefs=new Startup(dirName,exe);
                Check(!prefs.Enabled,"off before first enable");
                prefs.Set(true);Check(prefs.Enabled,"enable");
                prefs.Set(true);Check(Directory.GetFiles(dirName).Length==1,"idempotent");
                bool rejected=false;try{new Startup(dirName,Application.ExecutablePath).Set(false);}catch(IOException){rejected=true;}
                Check(rejected&&prefs.Enabled,"do not replace another target");
                string legacy=Path.Combine(dirName,"Codex Pocket 1.0.lnk");
                File.Move(Path.Combine(dirName,"Codex Pocket 1.x.lnk"),legacy);
                var old=new Startup(dirName,exe);Check(old.Enabled,"old shortcut detected");
                old.Set(true);Check(Directory.GetFiles(dirName).Length==1,"no duplicate after upgrade");
                old.Set(false);Check(!old.Enabled&&Directory.GetFiles(dirName).Length==0,"disable");Directory.Delete(dirName);
                var psi=Runtime.Hidden("node.exe","--version");
                Check(psi.CreateNoWindow&&!psi.UseShellExecute&&psi.WindowStyle==ProcessWindowStyle.Hidden&&psi.RedirectStandardOutput,"hidden child");
                var token=new string('a',43);
                Check(new Notice{url="http://127.0.0.1:39287/#"+token}.Valid(),"local management URL");
                Check(!new Notice{url="https://example.com:39287/#"+token}.Valid(),"reject nonlocal URL");
                using(var reader=new BinaryReader(File.OpenRead(exe))){
                    reader.BaseStream.Position=60;int pe=reader.ReadInt32();
                    reader.BaseStream.Position=pe+24+68;Check(reader.ReadUInt16()==2,"no console subsystem");
                }
                Console.WriteLine("PASS: tray actions, DPI (100%, 125%, 150%, 175%, 200% · native {0}%), current-user startup shortcut with isolated folder, GUI executable and hidden worker flags.",dpi*100);
                return 0;
            }catch(Exception e){Console.Error.WriteLine(e);return 1;}
        }
    }
}
