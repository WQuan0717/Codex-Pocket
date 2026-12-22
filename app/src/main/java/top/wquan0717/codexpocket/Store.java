package top.wquan0717.codexpocket;

import android.content.Context;
import android.security.keystore.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.security.KeyStore;
import java.util.Base64;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
final class Store {
    static final String alias="pocket.auth.v1";
    static SecretKey key(boolean create)throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(store.containsAlias(alias))return (SecretKey)store.getKey(alias,null);
        if(!create)throw new IllegalStateException();
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return g.generateKey();
    }
    static void write(Context c,JSONObject v)throws Exception{
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key(true));
        String enc=Base64.getEncoder().encodeToString(cipher.getIV())+"."+Base64.getEncoder().encodeToString(cipher.doFinal(v.toString().getBytes(StandardCharsets.UTF_8)));
        if(!c.getSharedPreferences("pc",0).edit().putString("v1",enc).commit())throw new IllegalStateException();
    }
    static boolean saved(Context c){return c.getSharedPreferences("pc",0).contains("v1");}
    static Transport load(Context c)throws Exception{
        String[] segments=c.getSharedPreferences("pc",0).getString("v1","").split("\\.");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(segments[0])));
        byte[] data=cipher.doFinal(Base64.getDecoder().decode(segments[1]));
        return new Transport(new JSONObject(new String(data,StandardCharsets.UTF_8)));
    }
    // AAD keeps sealed drafts bound to one conversation. Queued writes from a
    // forgotten pairing may never recreate data after a re-pair.
    private static final java.util.concurrent.ExecutorService disk=java.util.concurrent.Executors.newSingleThreadExecutor();
    private static volatile int generation;
    static boolean hasDraft(Context c,String id){return c.getSharedPreferences("pc",0).contains("draft."+id);}
    static String draft(Context c,String id){
        String raw=c.getSharedPreferences("pc",0).getString("draft."+id,null);
        if(raw==null)return "";
        try{
            String[] parts=raw.split("\\.");
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.getDecoder().decode(parts[0])));
            cipher.updateAAD(("draft."+id).getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(Base64.getDecoder().decode(parts[1])),StandardCharsets.UTF_8);
        }catch(Exception invalid){return "";}
    }
    static void saveDraft(Context c,String id,String text){
        Context app=c.getApplicationContext();int gen=generation;
        disk.execute(()->{
            try{
                String encoded=null;
                if(!text.isEmpty()){
                    Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.ENCRYPT_MODE,key(false));
                    cipher.updateAAD(("draft."+id).getBytes(StandardCharsets.UTF_8));
                    encoded=Base64.getEncoder().encodeToString(cipher.getIV())+"."+Base64.getEncoder().encodeToString(cipher.doFinal(text.getBytes(StandardCharsets.UTF_8)));
                }
                synchronized(Store.class){
                    if(gen==generation&&saved(app))app.getSharedPreferences("pc",0).edit().putString("draft."+id,encoded).commit();
                }
            }catch(Exception failure){android.util.Log.w("Pocket","Draft storage unavailable");}
        });
    }
    static synchronized void clear(Context c){
        generation++;
        c.getSharedPreferences("pc",0).edit().clear().commit();
        try{KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);store.deleteEntry(alias);}catch(Exception ignored){}
    }
}
