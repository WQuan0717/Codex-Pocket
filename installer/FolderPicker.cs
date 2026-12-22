using System;
using System.IO;
using System.Runtime.InteropServices;

namespace Pocket {
    // The .NET Framework FolderBrowserDialog uses the old tree view. Use the
    // system folder picker so users can paste a path into its address bar.
    static class FolderPicker {
        [ComImport,Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        class FileOpenDialog {}
        [ComImport,Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem {
            void BindToHandler(); void GetParent();
            void GetDisplayName(uint type,[MarshalAs(UnmanagedType.LPWStr)]out string value);
        }
        [ComImport,Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileDialog {
            [PreserveSig] int Show(IntPtr owner);
            void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
            void SetOptions(uint options); void GetOptions(out uint options); void SetDefaultFolder();
            void SetFolder(IShellItem folder); void GetFolder(); void GetCurrentSelection();
            void SetFileName(); void GetFileName();
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)]string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)]string caption);
            void SetFileNameLabel(); void GetResult(out IShellItem item);
        }
        [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true,PreserveSig=false)]
        static extern void SHCreateItemFromParsingName(string path,IntPtr context,ref Guid id,out IShellItem item);

        internal static string Choose(IntPtr owner,string start){
            var dialog=(IFileDialog)new FileOpenDialog();
            IShellItem first=null,result=null;
            try{
                const uint pickFolders=0x20,forceFileSystem=0x40,noChangeDir=8,pathMustExist=0x800,noRecent=0x02000000;
                uint options;dialog.GetOptions(out options);
                dialog.SetOptions(options|pickFolders|forceFileSystem|noChangeDir|pathMustExist|noRecent);
                dialog.SetTitle("选择安装位置，将在这里使用 Codex Pocket 文件夹");
                dialog.SetOkButtonLabel("选择文件夹");
                if(Directory.Exists(start)){
                    var id=typeof(IShellItem).GUID;
                    SHCreateItemFromParsingName(start,IntPtr.Zero,ref id,out first);
                    dialog.SetFolder(first);
                }
#if TEST
                if(owner==IntPtr.Zero){
                    string current;first.GetDisplayName(0x80058000,out current);return current;
                }
#endif
                int status=dialog.Show(owner);
                if(status==unchecked((int)0x800704C7))return null;
                Marshal.ThrowExceptionForHR(status);
                dialog.GetResult(out result);
                string path;result.GetDisplayName(0x80058000,out path);
                return path;
            }finally{
                if(result!=null)Marshal.ReleaseComObject(result);
                if(first!=null)Marshal.ReleaseComObject(first);
                Marshal.ReleaseComObject(dialog);
            }
        }
    }
}
