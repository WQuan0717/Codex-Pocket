using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly:AssemblyTitle("Codex Pocket 安装程序")]
[assembly:AssemblyProduct("Codex Pocket")]
[assembly:AssemblyCompany("WQuan")]

namespace Pocket {
    static class Installer {
        [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern uint MsiInstallProduct(string package, string options);
        [DllImport("msi.dll")] static extern uint MsiSetInternalUI(uint level,IntPtr hwnd);
        [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern int MsiQueryProductState(string id);
        [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern int MsiQueryFeatureState(string id,string feature);
        [DllImport("user32.dll")] internal static extern bool SetProcessDPIAware();

        internal static readonly string DefaultFolder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Codex Pocket");
        const string InstallerKey=@"HKEY_CURRENT_USER\Software\WQuan\CodexPocket\Installer";
        internal static string ExistingFolder(){
            // The first 1.1.1 package wrote only the PocketDir version marker.
            if(!Installed&&Microsoft.Win32.Registry.GetValue(InstallerKey,"PocketDir",null)==null)return null;
            var saved=Microsoft.Win32.Registry.GetValue(InstallerKey,"InstallDir",null) as string;
            return String.IsNullOrEmpty(saved)?DefaultFolder:Path.GetFullPath(saved).TrimEnd('\\');
        }
        internal static string TargetFor(string selected){
            string full=Path.GetFullPath(selected);
            if(!String.Equals(Path.GetFileName(full.TrimEnd('\\')),"Codex Pocket",StringComparison.OrdinalIgnoreCase))
                return Path.Combine(full,"Codex Pocket");
            return full.TrimEnd('\\');
        }
        internal static void ValidateFolder(string folder,bool existing){
            if(!Path.IsPathRooted(folder)||folder.IndexOf('"')>=0||folder==Path.GetPathRoot(folder))
                throw new IOException("请选择有效的安装目录。");
            if(folder.Length+1+Product.LongestFile>=260)
                throw new IOException("路径过长，请选择层级较少的文件夹。");
            if(File.Exists(folder))throw new IOException("已有同名文件，请选择其他位置。");
            if(!Directory.Exists(folder))return;
            if((File.GetAttributes(folder)&FileAttributes.ReparsePoint)!=0)
                throw new IOException("安装目录指向了其他位置，请选择普通文件夹。");
            if(!existing&&Directory.GetFileSystemEntries(folder).Length!=0)
                throw new IOException("这个安装目录已有其他文件，请选择其他位置，或先将原文件夹改名。");
        }
        internal static readonly string Login=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
        internal static readonly string Sid=WindowsIdentity.GetCurrent().User.Value;
        internal static bool Installed {get{return MsiQueryProductState(Product.Id)==5;}}
        internal static bool Desktop {get{return MsiQueryFeatureState(Product.Id,"DesktopIcon")==3;}}
        internal static bool Running(){
            Mutex tray;
            if(!Mutex.TryOpenExisting(@"Local\CodexPocket1-"+Sid,out tray))return false;
            tray.Dispose();return true;
        }
        internal static string Hash(Stream stream){
            using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
        }
        internal static void Extract(string path){
            using(var source=Assembly.GetExecutingAssembly().GetManifestResourceStream("Pocket.msi"))
            using(var file=new FileStream(path,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None)){
                source.CopyTo(file);file.Position=0;
                if(Hash(file)!=Product.Hash)throw new InvalidDataException("安装包校验失败，请重新获取安装程序。");
            }
        }
        internal static string Options(bool repair,bool hadDesktop,bool desktop,string folder){
            if(folder.IndexOf('"')>=0)throw new ArgumentException("安装路径无效。");
            string options="REBOOT=ReallySuppress CP_INSTALLDIR=\""+folder+"\"";
            if(!repair)return options+" ADDLOCAL=Core"+(desktop?",DesktopIcon":"");
            options+=" REINSTALLMODE=vamus REINSTALL=Core";
            if(hadDesktop&&desktop)options+=",DesktopIcon";
            if(!hadDesktop&&desktop)options+=" ADDLOCAL=DesktopIcon";
            if(hadDesktop&&!desktop)options+=" REMOVE=DesktopIcon";
            return options;
        }
        internal static uint Apply(string options){
            var dir=Directory.CreateDirectory(Path.Combine(Path.GetTempPath(),"PocketSetup-"+Guid.NewGuid().ToString("N")));
            string path=Path.Combine(dir.FullName,Product.Package);
            try{
                Extract(path);
                uint prior=MsiSetInternalUI(2,IntPtr.Zero);
                try{return MsiInstallProduct(path,options);}
                finally{MsiSetInternalUI(prior,IntPtr.Zero);}
            }finally{
                try{File.Delete(path);dir.Delete(false);}catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
        internal static string Error(uint code){
            switch(code){
                case 1602:return "安装已取消。";
                case 1603:return "安装未完成。请退出 Pocket 托盘，检查文件夹权限后重试。";
                case 1618:return "另一个安装程序正在运行，请稍后再试。";
                case 1625:return "Windows 策略阻止了本次安装，请联系电脑管理员。";
                case 1638:return "已安装其他版本，请在 Windows 设置中检查版本。";
                default:return "Windows Installer 未能完成安装，请检查安装包和系统服务。";
            }
        }
        [STAThread] static void Main(){
            SetProcessDPIAware();
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            try{
                bool owner;
                using(var single=new Mutex(true,@"Local\CodexPocketSetup-"+Sid,out owner)){
                    if(!owner){MessageBox.Show("安装程序已打开。","Codex Pocket");return;}
                    using(var view=new SetupForm())Application.Run(view);
                }
            }catch(Exception e){MessageBox.Show("安装程序无法继续。\n"+e.Message,"Codex Pocket",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        }
    }

    sealed class SoftButton:Button {
        readonly bool accent;readonly float scale;
        bool hover,held;
        public SoftButton(bool primary,float factor){
            accent=primary;scale=factor;
            SetStyle(ControlStyles.UserPaint|ControlStyles.OptimizedDoubleBuffer|ControlStyles.ResizeRedraw,true);
            FlatStyle=FlatStyle.Flat;FlatAppearance.BorderSize=0;
            BackColor=Color.White;Cursor=Cursors.Hand;
        }
        protected override void OnMouseEnter(EventArgs e){base.OnMouseEnter(e);hover=true;Invalidate();}
        protected override void OnMouseLeave(EventArgs e){base.OnMouseLeave(e);hover=false;held=false;Invalidate();}
        protected override void OnMouseDown(MouseEventArgs e){base.OnMouseDown(e);held=true;Invalidate();}
        protected override void OnMouseUp(MouseEventArgs e){base.OnMouseUp(e);held=false;Invalidate();}
        protected override void OnPaint(PaintEventArgs e){
            var g=e.Graphics;g.Clear(BackColor);g.SmoothingMode=SmoothingMode.AntiAlias;
            Color fill=accent?(held?Art.C(0x16453E):hover?Art.C(0x29786C):Art.Sea):(hover?Art.C(0xE3F0EB):Art.C(0xF1F5F3));
            Art.DrawBox(g,Enabled?fill:Art.Line,0,0,Width,Height,11*scale);
            TextRenderer.DrawText(g,Text,Font,ClientRectangle,Enabled&&accent?Color.White:Art.Ink,
                TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine);
            if(Focused&&ShowFocusCues)ControlPaint.DrawFocusRectangle(g,Rectangle.Inflate(ClientRectangle,-6,-6));
        }
    }

    sealed class SetupForm:Form {
        readonly float scale;
        readonly bool repair,hadDesktop;
        readonly string existingFolder;
        string folder;
        string Exe {get{return Path.Combine(folder,"Codex Pocket.exe");}}
        Startup startup;
        readonly Label heading,sub,notice,path,caption,completion;
        readonly CheckBox desktop,automatic;
        readonly SoftButton ok,cancel,change;
        readonly LinkLabel reset;
        readonly ProgressBar progress;
        readonly ToolTip tip=new ToolTip();
        bool busy,done,loginConflict;
        int D(float n){return (int)Math.Round(n*scale);}
        Font Face(float px,bool bold=false){return new Font("Microsoft YaHei UI",px*scale,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel);}
        T Place<T>(T c,int x,int y,int w,int h) where T:Control{
            Controls.Add(c);c.SetBounds(D(x),D(y),D(w),D(h));return c;
        }
        Label Copy(string text,int x,int y,int w,int h,int size,Color color,bool bold=false){
            return Place(new Label{Text=text,AutoSize=false,BackColor=Color.Transparent,TextAlign=ContentAlignment.MiddleLeft,
                Font=Face(size,bold),ForeColor=color,UseMnemonic=false},x,y,w,h);
        }
        CheckBox Choice(string text,int y){
            return Place(new CheckBox{Text=text,Font=Face(14),ForeColor=Art.Ink,AutoSize=false,
                Cursor=Cursors.Hand,FlatStyle=FlatStyle.Standard,BackColor=Color.White},34,y,449,30);
        }
        internal SetupForm(){
            using(var g=CreateGraphics())scale=Math.Max(1,g.DpiX/96f);
            AutoScaleMode=AutoScaleMode.None;Text="Codex Pocket 安装程序";
            Icon=Art.MakeIcon(48,0);BackColor=Color.White;DoubleBuffered=true;
            FormBorderStyle=FormBorderStyle.FixedSingle;MaximizeBox=false;MinimizeBox=true;
            StartPosition=FormStartPosition.CenterScreen;
            ClientSize=new Size(D(520),D(426));
            repair=Installer.Installed;hadDesktop=Installer.Desktop;existingFolder=Installer.ExistingFolder();
            heading=Copy(repair?"修复 Codex Pocket":"安装 Codex Pocket",109,26,310,36,24,Art.Ink,true);
            sub=Copy("Windows 版    ·    "+Product.Version+"    ·    仅当前用户",110,65,318,24,13,Art.Soft);
            caption=Copy(existingFolder==null?"安装位置":"安装位置（沿用已安装的目录）",32,128,342,24,14,Art.Ink,true);
            path=Copy("",68,161,332,42,12,Art.Soft);path.AutoEllipsis=true;
            path.Font=new Font("Segoe UI",12*scale,GraphicsUnit.Pixel);
            change=Place(new SoftButton(false,scale){Text="更改",Font=Face(13,true),AccessibleName="更改安装位置"},412,158,76,48);
            change.Click+=ChangeFolder;
            reset=Place(new LinkLabel{Text="恢复默认",Font=Face(12),LinkColor=Art.Sea,ActiveLinkColor=Art.Ink,
                LinkBehavior=LinkBehavior.HoverUnderline,TextAlign=ContentAlignment.MiddleCenter},412,128,76,24);
            reset.LinkClicked+=(s,e)=>SelectFolder(Installer.DefaultFolder);
            desktop=Choice("在桌面创建快捷方式",218);
            automatic=Choice("登录 Windows 后在托盘启动",253);
            desktop.Checked=repair?hadDesktop:File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"Codex Pocket.lnk"));
            notice=Copy("",33,291,456,42,13,Art.Soft);
            SelectFolder(existingFolder??Installer.DefaultFolder);
            completion=Copy("",32,210,452,91,15,Art.Ink);completion.Visible=false;
            progress=Place(new ProgressBar{Style=ProgressBarStyle.Marquee,MarqueeAnimationSpeed=25,Visible=false},33,308,453,9);
            cancel=Place(new SoftButton(false,scale){Text="取消",Font=Face(14)},251,363,91,42);
            ok=Place(new SoftButton(true,scale){Text=repair?"修复":"安装",Font=Face(14,true)},354,363,134,42);
            AcceptButton=ok;CancelButton=cancel;cancel.Click+=(s,e)=>Close();
            ok.Click+=Proceed;
            FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
        }
        void ShowLocation(){
            bool canChange=existingFolder==null&&!busy&&!done;
            change.Visible=canChange;
            reset.Visible=canChange&&!String.Equals(folder,Installer.DefaultFolder,StringComparison.OrdinalIgnoreCase);
            path.Width=D(canChange?332:408);
            Invalidate();
        }
        void SelectFolder(string target){
            bool keepChoice=folder!=null&&!loginConflict&&automatic.Checked;
            folder=target;path.Text=target;tip.SetToolTip(path,target);
            startup=new Startup(Installer.Login,Exe);
            bool enabled=startup.Enabled;
            loginConflict=!enabled&&(File.Exists(Path.Combine(Installer.Login,"Codex Pocket 1.0.lnk"))||
                File.Exists(Path.Combine(Installer.Login,"Codex Pocket 1.x.lnk")));
            automatic.Enabled=!loginConflict;
            automatic.Checked=enabled||(!loginConflict&&keepChoice);
            notice.Text=loginConflict?"已有其他版本的自启动项，请先在原托盘关闭。":"可从开始菜单打开。安装和卸载都会保留配对与会话文件。";
            ShowLocation();
        }
        void ChangeFolder(object sender,EventArgs e){
            if(existingFolder!=null||busy||done)return;
            try{
                string chosen=FolderPicker.Choose(Handle,Path.GetDirectoryName(folder));
                if(chosen==null)return;
                string target=Installer.TargetFor(chosen);
                Installer.ValidateFolder(target,false);
                SelectFolder(target);
            }catch(Exception ex){Warn(ex.Message);}
        }
        protected override void Dispose(bool disposing){if(disposing)tip.Dispose();base.Dispose(disposing);}
        protected override void OnPaint(PaintEventArgs e){
            base.OnPaint(e);
            var g=e.Graphics;g.SmoothingMode=SmoothingMode.AntiAlias;g.ScaleTransform(scale,scale);
            using(var grad=new LinearGradientBrush(new Rectangle(0,0,520,112),Art.C(0xF0F8F2),Art.C(0xD8EDE9),0f))
                g.FillRectangle(grad,0,0,520,112);
            using(var logo=Art.Logo(D(62),0))g.DrawImage(logo,31,25,62,62);
            using(var line=Art.Stroke(Art.C(0x80ADA4),2)){
                Art.DrawBox(g,Art.C(0x86B7AC),405,38,57,37,6);
                Art.DrawBox(g,Art.C(0xF1FAF6),408,41,51,30,4);
                g.DrawLine(line,434,75,434,81);g.DrawLine(line,423,82,443,82);
                g.DrawLines(line,new[]{new Point(418,51),new Point(425,56),new Point(418,61)});
                g.DrawLine(line,429,62,436,62);
                Art.DrawBox(g,Art.Sea,450,50,26,42,6);
                Art.DrawBox(g,Color.White,453,53,20,35,4);
                g.DrawLine(line,461,84,465,84);
                using(var b=new SolidBrush(Art.Gold))g.FillEllipse(b,469,42,12,12);
                g.DrawArc(line,456,23,25,15,211,113);g.DrawArc(line,459,29,19,13,220,103);
            }
            Art.DrawBox(g,Art.C(0xF3F7F5),32,158,change!=null&&change.Visible?372:456,48,11);
            using(var pen=Art.Stroke(Art.Sea,1.7f)){
                g.DrawPolygon(pen,new[]{new Point(46,175),new Point(53,175),new Point(56,178),
                    new Point(63,178),new Point(63,189),new Point(46,189)});
                g.DrawLine(pen,46,180,63,180);
            }
            using(var pen=new Pen(Art.Line,1))g.DrawLine(pen,32,343,488,343);
        }
        void DisplayBusy(){
            busy=true;ShowLocation();ok.Enabled=cancel.Enabled=false;desktop.Visible=automatic.Visible=notice.Visible=false;
            heading.Text=repair?"正在修复":"正在安装";completion.Visible=progress.Visible=true;
            completion.Text="正在校验并安装程序文件，请稍候。";
        }
        void DisplayDone(string extra,bool reboot){
            busy=false;done=true;ok.Enabled=cancel.Enabled=true;progress.Visible=false;
            desktop.Visible=automatic.Visible=notice.Visible=false;completion.Visible=true;
            heading.Text="安装完成";caption.Text="程序位置";
            completion.Text=(reboot?"请重新启动 Windows 后从开始菜单打开 Codex Pocket。":
                "打开管理页，选择自建中转、Tailscale 或局域网，再用手机扫码。已配对的设备可继续使用。")+
                (String.IsNullOrEmpty(extra)?"":"\n"+extra);
            ok.Text="打开管理页";ok.Visible=!reboot;cancel.Text="完成";
            if(reboot){cancel.Left=ok.Right-cancel.Width;AcceptButton=cancel;}
        }
        void Warn(string text){MessageBox.Show(this,text,"Codex Pocket",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        bool OtherLink(Environment.SpecialFolder folder){
            string file=Path.Combine(Environment.GetFolderPath(folder),"Codex Pocket.lnk");
            if(!File.Exists(file))return false;
            dynamic shell=null,link=null;
            try{
                shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
                link=shell.CreateShortcut(file);
                return !String.Equals((string)link.TargetPath,Exe,StringComparison.OrdinalIgnoreCase)||
                    !String.IsNullOrEmpty((string)link.Arguments);
            }finally{
                if(link!=null)Marshal.FinalReleaseComObject(link);
                if(shell!=null)Marshal.FinalReleaseComObject(shell);
            }
        }
        async void Proceed(object sender,EventArgs e){
            if(busy)return;
            if(done){
                try{
                    Process.Start(new ProcessStartInfo(Exe){WorkingDirectory=folder,UseShellExecute=true});
                    Close();
                }catch{Warn("无法打开管理页，请从开始菜单启动 Codex Pocket。");}
                return;
            }
            try{
                if(Installer.Running()){
                    Warn("请等任务和文件传输结束，再从托盘菜单退出 Codex Pocket 后重试。无需退出 Codex 桌面版。");return;
                }
                if(OtherLink(Environment.SpecialFolder.Programs)||
                    ((desktop.Checked||hadDesktop)&&OtherLink(Environment.SpecialFolder.DesktopDirectory))){
                    Warn("开始菜单或桌面已有同名快捷方式。请先将原快捷方式改名。");return;
                }
                Installer.ValidateFolder(folder,existingFolder!=null);
                string options=Installer.Options(repair,hadDesktop,desktop.Checked,folder);
                DisplayBusy();
                uint result=await Task.Run(()=>Installer.Apply(options));
                if(result!=0&&result!=3010)throw new InvalidOperationException(Installer.Error(result)+"\n错误码 "+result);
                string note="";
                try{if(!loginConflict&&automatic.Checked!=startup.Enabled)startup.Set(automatic.Checked);}
                catch{note="未能更新自启动，可在托盘菜单中重新设置。";}
                DisplayDone(note,result==3010);
            }catch(Exception ex){
                busy=false;ShowLocation();progress.Visible=completion.Visible=false;
                desktop.Visible=automatic.Visible=notice.Visible=true;cancel.Enabled=ok.Enabled=true;
                heading.Text=repair?"修复 Codex Pocket":"安装 Codex Pocket";
                Warn(ex.Message);
            }
        }
#if TEST
        internal bool CheckCustomFolder(string chosen,string preview){
            if(existingFolder!=null)return !change.Visible;
            bool prior=automatic.Checked;
            if(automatic.Enabled)automatic.Checked=true;
            SelectFolder(Installer.TargetFor(chosen));
            bool ok=change.Visible&&reset.Visible&&(!automatic.Enabled||automatic.Checked)
                &&Exe==Path.Combine(chosen,"Codex Pocket","Codex Pocket.exe")&&tip.GetToolTip(path)==folder;
            SavePreview(preview,"custom.png");
            SelectFolder(Installer.DefaultFolder);
            automatic.Checked=prior;
            return ok&&!reset.Visible&&path.Text==Installer.DefaultFolder;
        }
        internal void SavePreview(string folder,string filename="setup.png"){
            Directory.CreateDirectory(folder);
            using(var shot=new Bitmap(ClientSize.Width,ClientSize.Height)){
                using(var surface=Graphics.FromImage(shot))surface.Clear(Color.White);
                using(var surface=Graphics.FromImage(shot))OnPaint(new PaintEventArgs(surface,ClientRectangle));
                foreach(Control child in Controls){
                    if(!child.Visible)continue;
                    child.DrawToBitmap(shot,child.Bounds);
                }
                shot.Save(Path.Combine(folder,filename));
            }
        }
#endif
    }
}
