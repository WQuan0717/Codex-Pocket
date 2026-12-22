using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
namespace Pocket {
    class SetupTests {
        static void Require(bool condition){if(!condition)throw new InvalidOperationException("Setup verification failed");}
        [STAThread] static void Main(string[] args){
            Installer.SetProcessDPIAware();Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            string dir=args[0],exe=args[1];
            string parent=Path.Combine(dir,"软件 测试");
            Directory.CreateDirectory(parent);
            string target=Path.Combine(parent,"Codex Pocket");
            Require(FolderPicker.Choose(IntPtr.Zero,parent)==parent);
            Require(Installer.TargetFor(parent)==target&&Installer.TargetFor(target+"\\")==target);
            Require(Installer.TargetFor(@"D:\")==@"D:\Codex Pocket");
            Require(Installer.TargetFor(@"D:\软件\codex pocket")==@"D:\软件\codex pocket");
            Installer.ValidateFolder(target,false);
            Directory.CreateDirectory(target);
            Installer.ValidateFolder(target,false);
            File.WriteAllText(Path.Combine(target,"保留.txt"),"sample");
            bool blocked=false;
            try{Installer.ValidateFolder(target,false);}catch(IOException){blocked=true;}
            Require(blocked&&File.ReadAllText(Path.Combine(target,"保留.txt"))=="sample");
            Installer.ValidateFolder(target,true);
            Require(Installer.Options(false,false,true,target).Contains("ADDLOCAL=Core,DesktopIcon"));
            Require(Installer.Options(false,false,false,Installer.DefaultFolder).EndsWith("ADDLOCAL=Core"));
            Require(Installer.Options(true,true,false,target).Contains("REMOVE=DesktopIcon"));
            Require(Installer.Options(true,false,true,target).Contains("ADDLOCAL=DesktopIcon"));
            Require(Installer.Options(true,true,true,target).Contains("REINSTALL=Core,DesktopIcon"));
            Require(Installer.Options(false,false,true,target).Contains("CP_INSTALLDIR=\""+target+"\""));
            var startup=new Startup(parent,Path.Combine(target,"Codex Pocket.exe"));
            startup.Set(true);Require(startup.Enabled);
            Require(!new Startup(parent,Path.Combine(Installer.DefaultFolder,"Codex Pocket.exe")).Enabled);
            startup.Set(false);Require(!startup.Enabled);
            using(var file=Assembly.LoadFile(exe).GetManifestResourceStream("Pocket.msi")){
                Require(Installer.Hash(file)==Product.Hash);
            }
            Installer.Extract(Path.Combine(dir,"extracted.msi"));
            using(var view=new SetupForm()){
                view.Opacity=0;view.ShowInTaskbar=false;view.StartPosition=FormStartPosition.Manual;
                view.Location=new Point(-12000,-12000);view.Show();view.PerformLayout();
                view.SavePreview(dir);
                Require(view.CheckCustomFolder(@"D:\应用 软件",dir));
                view.Close();
            }
            Console.WriteLine("PASS installer UI, shell picker initialization, path selection, restore default, occupied folder and repair choices");
        }
    }
}
