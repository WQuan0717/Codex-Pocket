package top.wquan0717.codexpocket;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.MimeTypeMap;
import android.widget.Toast;
import java.util.Locale;

// Private activity, reached only through an immutable notification action.
// No installation or viewer is launched until the user taps the completed file.
public final class OpenDownload extends Activity {
    static boolean update(String name){
        return name.matches("Codex-Pocket-[0-9]+\\.[0-9]+\\.[0-9]+(-Parallel)?\\.apk");
    }
    static String mime(String name){
        if(update(name))return "application/vnd.android.package-archive";
        String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        if(ext.equals("apk"))return "application/octet-stream";
        if(ext.matches("md|log|py|ipynb|txt"))return "text/plain";
        String type=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return type==null?"application/octet-stream":type;
    }
    static Intent view(Uri uri,String name){
        Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,mime(name));
        intent.setClipData(ClipData.newRawUri("file",uri));
        return intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }
    static void open(Activity a,Uri uri,String name){
        if(uri==null||!"content".equals(uri.getScheme())||name==null)return;
        try{
            a.startActivity(view(uri,name));
        }catch(ActivityNotFoundException e){
            if(!update(name)){
                try{a.startActivity(Intent.createChooser(view(uri,name).setDataAndType(uri,"*/*"),"选择打开方式"));return;}
                catch(RuntimeException ignored){}
            }
            Toast.makeText(a,"没有可用的打开方式，请在文件管理器中打开 "+name,Toast.LENGTH_LONG).show();
        }catch(RuntimeException e){
            Toast.makeText(a,"文件已移动或无法读取，请在文件管理器中打开 "+name,Toast.LENGTH_LONG).show();
        }
    }
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        if(state==null)open(this,getIntent().getData(),getIntent().getStringExtra("name"));
        finish();
    }
}
