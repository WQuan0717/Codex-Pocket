using System;
using System.IO;
using System.Drawing.Imaging;
namespace Pocket {
    static class BuildIcon {
        public static void Main(string[] args){
            var sizes=new int[]{16,20,24,32,40,48,64,96,128,256};
            using(var w=new BinaryWriter(File.Create(args[0]))){
                w.Write((short)0);w.Write((short)1);w.Write((short)sizes.Length);
                int offset=6+16*sizes.Length;
                var images=new byte[sizes.Length][];
                for(int n=0;n<sizes.Length;n++){
                    int s=sizes[n];
                    using(var ms=new MemoryStream())using(var i=Art.Logo(s,0)){
                        i.Save(ms,ImageFormat.Png);images[n]=ms.ToArray();
                    }
                    w.Write((byte)s);w.Write((byte)s);w.Write((short)0);
                    w.Write((short)1);w.Write((short)32);w.Write(images[n].Length);w.Write(offset);
                    offset+=images[n].Length;
                }
                foreach(var data in images)w.Write(data);
            }
        }
    }
}
