package top.wquan0717.codexpocket;
import org.json.*;
import java.util.*;
public final class SyncSelectionTest {
    static void require(boolean pass,String why){if(!pass)throw new AssertionError(why);}
    static JSONObject row(String id,String p,String title,long updated,boolean locked)throws Exception{
        return new JSONObject().put("id",id).put("project",p).put("title",title).put("updated",updated).put("locked",locked).put("messages","secret");
    }
    static JSONObject catalog(JSONArray rows,JSONArray ids)throws Exception{
        return new JSONObject().put("rows",rows).put("ids",ids).put("revision","abc-123");
    }
    private static void selection()throws Exception{
        SyncSelection empty=new SyncSelection(catalog(new JSONArray(),new JSONArray()));
        require(empty.count()==0&&!empty.changed()&&empty.rows.isEmpty(),"empty");
        JSONArray rows=new JSONArray().put(row("3","Z","read",3,true)).put(row("2","A","apple",2,false)).put(row("1","A","Android",8,false));
        SyncSelection s=new SyncSelection(catalog(rows,new JSONArray(Arrays.asList("hidden","3","1"))));
        require(s.hidden==1&&s.count()==3&&!s.changed(),"hidden id");
        require(s.rows.get(0).id.equals("1")&&s.rows.get(1).id.equals("2")&&s.rows.get(2).id.equals("3"),"group and time");
        require(s.rows.get(0).matches("android")&&s.rows.get(2).matches("z")&&!s.rows.get(0).matches("secret"),"search title and project only");
        require(s.checked(s.rows.get(2))&&!s.toggle(s.rows.get(2))&&!s.changed(),"locked");
        require(s.toggle(s.rows.get(0))&&s.count()==2&&s.changed(),"deselect");
        require(s.toggle(s.rows.get(1))&&s.count()==3&&s.changed(),"select");
        JSONObject payload=s.payload();
        require(payload.length()==2&&payload.getString("revision").equals("abc-123"),"exact revision");
        require(SyncSelection.ids(payload.getJSONArray("ids")).equals(new HashSet<>(Arrays.asList("hidden","2","3"))),"preserve hidden and locked");
        require(s.toggle(s.rows.get(1))&&s.toggle(s.rows.get(0))&&!s.changed(),"restore without ordering dependency");
    }
    private static void capacity()throws Exception{
        JSONArray rows=new JSONArray(),ids=new JSONArray();
        for(int i=0;i<25;i++){
            rows.put(row("id"+i,"X","a",25-i,false));if(i<24)ids.put("id"+i);
        }
        SyncSelection s=new SyncSelection(catalog(rows,ids));
        require(s.count()==24&&!s.toggle(s.rows.get(24))&&!s.changed(),"cap");
        require(s.toggle(s.rows.get(2))&&s.toggle(s.rows.get(24))&&s.count()==24&&s.changed(),"replace one at cap");
        for(SyncSelection.Row r:s.rows)if(s.checked(r))s.toggle(r);
        require(s.count()==0&&s.payload().getJSONArray("ids").length()==0,"clear all");
        try{new SyncSelection(catalog(rows,ids).put("revision",""));throw new AssertionError("empty revision");}catch(JSONException expected){}
        try{new SyncSelection(catalog(rows,ids.put("overflow")));throw new AssertionError("bad count");}catch(JSONException expected){}
        try{SyncSelection.ids(new JSONArray().put("id").put(JSONObject.NULL));throw new AssertionError("bad id");}catch(JSONException expected){}
    }
    public static void main(String[] args)throws Exception{
        selection();
        capacity();
        System.out.println("PASS sync: empty, hidden, locked, grouping, time, search, toggles, save, 24 cap, malformed");
    }
}
