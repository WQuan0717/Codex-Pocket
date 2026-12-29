package top.wquan0717.codexpocket;

import java.util.*;
import org.json.*;

// A short-lived snapshot, separate from the authorized conversations in /list.
final class SyncSelection {
    static final int LIMIT=24;
    static final class Row {
        final String id,project,title;
        final long updated;
        final boolean locked;

        Row(JSONObject r)throws JSONException{
            id=required(r.get("id"));
            String name=r.optString("title","").trim(),group=r.optString("project","").trim();
            title=name.isEmpty()?"未命名会话":name;
            project=group.isEmpty()?"其他项目":group;
            updated=r.optLong("updated");
            locked=r.optBoolean("locked");
        }
        boolean matches(String term){
            return term.isEmpty()||project.toLowerCase(Locale.ROOT).contains(term)||title.toLowerCase(Locale.ROOT).contains(term);
        }
    }
    final String revision;
    final List<Row> rows=new ArrayList<>();
    final int hidden;
    private final Set<String> original,selected;

    SyncSelection(JSONObject response)throws JSONException{
        revision=required(response.get("revision"));
        original=ids(response.getJSONArray("ids"));
        // Some authorized conversations may be outside the current catalog window.
        // Seed from the complete set and only change ids explicitly tapped by the user.
        selected=new LinkedHashSet<>(original);
        JSONArray entries=response.getJSONArray("rows");
        Set<String> visible=new HashSet<>();
        for(int i=0;i<entries.length();i++){
            Row row=new Row(entries.getJSONObject(i));
            if(visible.add(row.id))rows.add(row);
        }
        visible.retainAll(original);
        hidden=original.size()-visible.size();
        rows.sort(Comparator.comparing((Row r)->r.project).thenComparing(Comparator.comparingLong((Row r)->r.updated).reversed()));
    }
    private static String required(Object value)throws JSONException{
        if(!(value instanceof String)||((String)value).isEmpty())throw new JSONException("Missing field");
        return (String)value;
    }
    static Set<String> ids(JSONArray array)throws JSONException{
        Set<String> result=new LinkedHashSet<>();
        if(array.length()>LIMIT)throw new JSONException("Invalid selection size");
        for(int i=0;i<array.length();i++)result.add(required(array.get(i)));
        return result;
    }
    boolean checked(Row row){return selected.contains(row.id);}
    boolean changed(){return !selected.equals(original);}
    int count(){return selected.size();}
    boolean toggle(Row row){
        if(row.locked)return false;
        if(selected.remove(row.id))return true;
        return count()<LIMIT&&selected.add(row.id);
    }
    JSONObject payload()throws JSONException{
        return new JSONObject().put("revision",revision).put("ids",new JSONArray(selected));
    }
}
