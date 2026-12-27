using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly:System.Reflection.AssemblyTitle("Codex Pocket")]
[assembly:System.Reflection.AssemblyProduct("Codex Pocket")]
[assembly:System.Reflection.AssemblyVersion("1.2.0.0")]
[assembly:System.Reflection.AssemblyFileVersion("1.2.0.0")]

namespace Pocket {
    static class Program {
        [DllImport("user32.dll")]internal static extern bool SetProcessDPIAware();
        [STAThread] static int Main(string[] args){
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string arg=args.Length==0?"":args[0];
            if(args.Length>1)return 64;
            if(arg=="--enable-startup"||arg=="--disable-startup"||arg=="--check-startup"){
                try{
                    var item=new Startup();
                    if(arg=="--check-startup")return item.Enabled?0:1;
                    item.Set(arg=="--enable-startup");return 0;
                }catch{return 2;}
            }
            if(arg!=""&&arg!="--autostart")return 64;
            string name=@"Local\CodexPocket1-"+WindowsIdentity.GetCurrent().User.Value;
            bool owner;
            using(var activate=new EventWaitHandle(false,EventResetMode.AutoReset,name+"-open"))
            using(var single=new Mutex(true,name,out owner)){
                if(!owner){if(arg=="")activate.Set();return 0;}
                try{using(var tray=new TrayApp(activate,arg==""))Application.Run(tray);}
                finally{single.ReleaseMutex();}
            }
            return 0;
        }
    }

    internal sealed class Runtime {
        public string node {get;set;}
        public string codex {get;set;}
        public string pwsh {get;set;}
        public bool Valid {get{return File.Exists(node)&&File.Exists(codex)&&File.Exists(pwsh);}}
        static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
        internal static ProcessStartInfo Hidden(string file,string args){
            var info=new ProcessStartInfo(file,args){
                WorkingDirectory=Root,CreateNoWindow=true,UseShellExecute=false,
                WindowStyle=ProcessWindowStyle.Hidden,RedirectStandardInput=true,
                RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
            return info;
        }
        public static Runtime Resolve(){
            var ps=Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
            var script=Path.Combine(Root,@"windows\runtime.ps1");
            using(var p=Process.Start(Hidden(ps,"-NoLogo -NonInteractive -NoProfile -File \""+script+"\""))){
                p.StandardInput.Close();
                var output=p.StandardOutput.ReadToEndAsync();
                p.BeginErrorReadLine();
                if(!p.WaitForExit(25000)){p.Kill();throw new TimeoutException();}
                if(p.ExitCode!=0||!output.Wait(2000))throw new InvalidDataException();
                var r=new JavaScriptSerializer().Deserialize<Runtime>(output.Result.TrimStart('\uFEFF'));
                if(!r.Valid)throw new FileNotFoundException();
                return r;
            }
        }
        public ProcessStartInfo Command(){
            var info=Hidden(node,"\""+Path.Combine(Root,@"windows\start.mjs")+"\" --tray");
            info.EnvironmentVariables["PATH"]=Path.GetDirectoryName(codex)+";"+Path.GetDirectoryName(pwsh)+";"+info.EnvironmentVariables["PATH"];
            return info;
        }
    }
    internal sealed class Notice {
        public string type {get;set;}
        public string url {get;set;}
        public string phase {get;set;}
        public bool paired {get;set;}
        public int count {get;set;}
        public bool Valid(){
            Uri address;
            return Uri.TryCreate(url,UriKind.Absolute,out address)&&address.Scheme=="http"&&
                address.Host=="127.0.0.1"&&address.Port>1024&&address.UserInfo.Length==0&&
                address.AbsolutePath=="/"&&address.Query.Length==0&&
                System.Text.RegularExpressions.Regex.IsMatch(address.Fragment,@"^#[a-zA-Z0-9_-]{43}$");
        }
    }
    internal sealed class TrayApp:Form {
        readonly Status state=new Status();
        readonly Startup shortcut=new Startup();
        readonly NotifyIcon tray;
        readonly TrayMenu menu;
        readonly Icon[] icons=new Icon[3];
        readonly EventWaitHandle activate;
        readonly System.Windows.Forms.Timer clock=new System.Windows.Forms.Timer();
        readonly string pauseFile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CodexPocket1","paused.flag");
        Process child;
        Runtime runtime;
        bool quitting,resolving,stopping,openPending;
        DateTime nextStart=DateTime.UtcNow,heartbeat,stopBy,openedAt;
        int failures;
        string page,lastProblem;
        public TrayApp(EventWaitHandle activate,bool show){
            this.activate=activate;
            ShowInTaskbar=false;Opacity=0;FormBorderStyle=FormBorderStyle.FixedToolWindow;
            var handle=Handle;
            float scale;
            using(var g=Graphics.FromHwnd(IntPtr.Zero))scale=Math.Max(1f,g.DpiX/96f);
            for(int i=0;i<icons.Length;i++)icons[i]=Art.MakeIcon((int)Math.Round(16*scale),i);
            state.Paused=File.Exists(pauseFile);openPending=show&&!state.Paused;
            RefreshStartup();
            menu=new TrayMenu(scale,state,OpenPage,TogglePause,Restart,ToggleStartup,Quit);
            menu.Opening+=delegate{RefreshStartup();menu.Sync();};
            tray=new NotifyIcon{Text="Codex Pocket",Icon=icons[state.Mode],ContextMenuStrip=menu};
            tray.MouseClick+=delegate(object sender,MouseEventArgs e){if(e.Button==MouseButtons.Left)OpenPage();};
            tray.Visible=true;
            clock.Interval=750;clock.Tick+=delegate{TickService();};clock.Start();
            Sync();
            if(show&&state.Paused)Inform("已暂停手机访问","右键托盘图标，选择「恢复手机访问」。");
            Microsoft.Win32.SystemEvents.PowerModeChanged+=Power;
        }
        protected override void SetVisibleCore(bool value){base.SetVisibleCore(false);}
        void Post(Action action){
            try{if(!quitting&&IsHandleCreated)BeginInvoke(action);}catch(InvalidOperationException){}
        }
        void Power(object sender,Microsoft.Win32.PowerModeChangedEventArgs e){
            if(e.Mode==Microsoft.Win32.PowerModes.Resume)Post(delegate{
                if(state.Paused)return;
                heartbeat=DateTime.UtcNow;nextStart=DateTime.UtcNow;
                if(child!=null&&!stopping)Command("check");
            });
        }
        void RefreshStartup(){try{state.AutoStart=shortcut.Enabled;}catch{state.AutoStart=false;}}
        void Sync(){
            tray.Icon=icons[state.Mode];
            tray.Text="Codex Pocket 1.2 · "+state.Summary;
            menu.Sync();
        }
        void Inform(string heading,string body){tray.ShowBalloonTip(3500,heading,body,ToolTipIcon.Info);}
        void OpenPage(){
            if(state.Paused){Inform("手机访问已暂停","右键托盘图标，选择「恢复手机访问」。");return;}
            if(page==null){
                openPending=true;
                if(child==null)nextStart=DateTime.UtcNow;
                Inform("Codex Pocket",state.Detail+"，就绪后将打开管理页。");return;
            }
            openPending=false;
            if((DateTime.UtcNow-openedAt).TotalMilliseconds<1200)return;
            try{Process.Start(new ProcessStartInfo(page){UseShellExecute=true});openedAt=DateTime.UtcNow;}
            catch{Inform("无法打开管理页","请检查 Windows 默认浏览器。");}
        }
        void ToggleStartup(){
            try{shortcut.Set(!state.AutoStart);RefreshStartup();Sync();}
            catch{Inform("自启动设置未更改","请检查启动文件夹的权限或是否已有同名快捷方式。");}
        }
        void TogglePause(){
            try{
                if(state.Paused)File.Delete(pauseFile);
                else{Directory.CreateDirectory(Path.GetDirectoryName(pauseFile));File.WriteAllText(pauseFile,"paused");}
            }catch{Inform("无法保存暂停状态","请检查当前用户的应用数据目录。");return;}
            state.Paused=!state.Paused;openPending=false;
            Restart();
        }
        void Restart(){
            failures=0;nextStart=DateTime.UtcNow;lastProblem=null;
            state.Ready=false;state.Detail="正在重新连接";page=null;
            if(child!=null&&!stopping){
                stopping=true;stopBy=DateTime.UtcNow.AddSeconds(5);Command("stop");
            }
            Sync();
        }
        void Command(string message){
            try{if(child!=null&&!child.HasExited){child.StandardInput.WriteLine(message);child.StandardInput.Flush();}}
            catch(IOException){}catch(InvalidOperationException){}
        }
        void Failure(string message){
            failures=Math.Min(5,failures+1);
            nextStart=DateTime.UtcNow.AddSeconds(2<<failures);
            state.Ready=false;state.Detail=message;page=null;Sync();
        }
        async void Launch(){
            resolving=true;
            try{
                if(runtime==null||!runtime.Valid)runtime=await Task.Run<Runtime>(()=>Runtime.Resolve());
                if(quitting||state.Paused)return;
                var p=new Process{StartInfo=runtime.Command()};
                p.OutputDataReceived+=delegate(object sender,DataReceivedEventArgs e){
                    if(e.Data!=null&&e.Data.Length<2048)Post(delegate{Receive(p,e.Data);});
                };
                p.ErrorDataReceived+=delegate{};
                try{
                    p.Start();child=p;heartbeat=DateTime.UtcNow;lastProblem=null;
                    p.BeginOutputReadLine();p.BeginErrorReadLine();
                }catch{if(child==p)DropChild();else p.Dispose();throw;}
            }catch{
                if(!quitting&&!state.Paused){runtime=null;Failure("检查运行环境 · 将重试");}
            }finally{resolving=false;}
        }
        void Receive(Process from,string data){
            if(from!=child||quitting||stopping)return;
            Notice msg;
            try{msg=new JavaScriptSerializer().Deserialize<Notice>(data);}catch{return;}
            if(msg==null)return;
            heartbeat=DateTime.UtcNow;
            switch(msg.type){
                case "ready":
                    if(!msg.Valid())return;
                    failures=0;page=msg.url;state.Ready=true;state.Paired=msg.paired;state.Count=msg.count;state.Phase=msg.phase;Sync();
                    if(openPending)OpenPage();
                    return;
                case "waiting":
                    state.Detail="等待网络连接";failures=0;break;
                case "occupied":lastProblem=state.Detail="端口已占用 · 将重试";break;
                case "error":lastProblem=state.Detail="服务异常 · 将重试";runtime=null;break;
                default:return;
            }
            page=null;state.Ready=false;Sync();
        }
        void DropChild(){
            var p=child;child=null;
            if(p==null)return;
            try{if(!p.HasExited){p.Kill();p.WaitForExit(1500);}}catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){}
            p.Dispose();
        }
        void TickService(){
            if(quitting)return;
            if(activate.WaitOne(0))OpenPage();
            DateTime now=DateTime.UtcNow;
            if(child!=null){
                bool lost=(now-heartbeat).TotalSeconds>50;
                bool expired=stopping?now>stopBy:lost;
                if(!child.HasExited&&!expired)return;
                DropChild();
                if(!stopping)Failure(lastProblem??"服务断开 · 将重试");
                stopping=false;
            }
            if(!state.Paused&&!resolving&&now>=nextStart)Launch();
        }
        void Quit(){
            string tip=state.AutoStart?"下次登录 Windows 时会自动启动。":"可随时双击 Codex Pocket.exe 再次启动。";
            if(MessageBox.Show("退出后手机将无法连接这台电脑。\n"+tip,"退出 Codex Pocket？",
                MessageBoxButtons.OKCancel,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.OK)Close();
        }
        protected override void OnFormClosing(FormClosingEventArgs e){
            if(!quitting){
                quitting=true;clock.Stop();
                Microsoft.Win32.SystemEvents.PowerModeChanged-=Power;
                tray.Visible=false;
                Command("stop");
                if(child!=null)child.WaitForExit(2600);
                DropChild();
            }
            base.OnFormClosing(e);
        }
        protected override void Dispose(bool disposing){
            if(disposing&&tray!=null){tray.Dispose();menu.Dispose();clock.Dispose();foreach(var icon in icons)icon.Dispose();}
            base.Dispose(disposing);
        }
    }
}
