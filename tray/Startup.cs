using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Pocket {
    // The shortcut belongs to the current user only. Never replace an unrelated file.
    internal sealed class Startup {
        readonly string path, executable;
        public Startup():this(Environment.GetFolderPath(Environment.SpecialFolder.Startup),Application.ExecutablePath){}
        internal Startup(string folder,string exe){
            if(String.IsNullOrEmpty(folder)||!Path.IsPathRooted(folder))throw new DirectoryNotFoundException();
            // Reuse existing 1.x links. New installs use a version-independent name.
            var legacy=Path.Combine(folder,"Codex Pocket 1.0.lnk");
            path=File.Exists(legacy)?legacy:Path.Combine(folder,"Codex Pocket 1.x.lnk");
            executable=Path.GetFullPath(exe);
        }
        bool Link(bool save){
            dynamic shell=null,shortcut=null;
            try{
                shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
                shortcut=shell.CreateShortcut(path);
                if(save){
                    shortcut.TargetPath=executable;
                    shortcut.Arguments="--autostart";
                    shortcut.WorkingDirectory=Path.GetDirectoryName(executable);
                    shortcut.Description="登录 Windows 后在托盘运行 Codex Pocket";
                    shortcut.IconLocation=executable+",0";
                    shortcut.Save();
                }
                return String.Equals((string)shortcut.TargetPath,executable,StringComparison.OrdinalIgnoreCase)
                    && (string)shortcut.Arguments=="--autostart";
            }finally{
                if(shortcut!=null)Marshal.FinalReleaseComObject(shortcut);
                if(shell!=null)Marshal.FinalReleaseComObject(shell);
            }
        }
        public bool Enabled { get{return File.Exists(path)&&Link(false);} }
        public void Set(bool enabled){
            if(File.Exists(path)&&!Enabled)throw new IOException("已有同名的启动快捷方式。");
            if(enabled&&!Enabled)Link(true);
            if(!enabled&&Enabled)File.Delete(path);
            if(Enabled!=enabled)throw new IOException("未能更新启动快捷方式。");
        }
    }
}
