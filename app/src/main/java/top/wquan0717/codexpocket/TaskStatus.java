package top.wquan0717.codexpocket;

import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

// Derive presentation only. Never change the turn state used for handover or approvals.
final class TaskStatus {
    private TaskStatus(){}

    static String phase(JSONObject meta){
        if(meta==null)return "unknown";
        String code=meta.optString("state");
        JSONObject prompt=meta.optJSONObject("prompt");
        if(prompt!=null)return "question".equals(prompt.optString("kind"))?"question":"approval";
        if("approval".equals(code)||"failed".equals(code))return code;
        if(meta.optJSONObject("asyncQuestion")!=null||!meta.optString("asyncKey").isEmpty())return "question";
        if("question".equals(code))return code;
        if(meta.has("stalled"))return "stalled";
        if(meta.optBoolean("queued"))return "queued";
        return code;
    }

    static String label(String code){
        switch(code){
            case "failed":return "执行异常";
            case "completed":return "已完成";
            case "executing":return "正在执行";
            case "thinking":return "思考中";
            case "question":return "等待回答";
            case "approval":return "等待确认";
            case "queued":return "排队中";
            case "stalled":return "等待电脑接收";
            case "desktop":return "状态待确认";
            case "interrupted":return "已停止";
            case "idle":return "空闲";
            default:return "状态暂不可用";
        }
    }

    static boolean attention(String code){
        return "approval".equals(code)||"question".equals(code)||"failed".equals(code)||"stalled".equals(code);
    }

    static boolean checkQueue(JSONObject meta){
        String code=phase(meta);
        return ("completed".equals(code)||"idle".equals(code))&&"desktop".equals(meta.optString("role"));
    }

    static String listPhase(JSONObject meta,boolean waiting){
        String code=phase(meta);
        if(waiting&&checkQueue(meta))return "queued";
        return code;
    }

    static boolean refreshQueue(JSONObject meta,JSONObject row){
        if(!checkQueue(meta)||row.optBoolean("queued")||row.optString("state").isEmpty()
           ||"unknown".equals(row.optString("state")))return false;
        // Keep the seat and role from /list, but don't display an old completion
        // if the queued message has already started a new turn.
        try{
            for(String field:new String[]{"state","turn","started","ended","duration","asyncKey"})
                meta.put(field,row.opt(field));
            return true;
        }catch(JSONException ignored){return false;}
    }

    static String summary(JSONObject s,long nowSeconds){
        String code=phase(s),text=label(code);
        if("executing".equals(code)||"thinking".equals(code)){
            long start=s.optLong("started");
            if(start>0&&nowSeconds>=start)text+=" · "+elapsed(nowSeconds-start);
        }else if("completed".equals(code)){
            long seconds=s.optLong("duration")/1000;
            if(seconds>0)text+=" · 用时 "+elapsed(seconds);
        }
        return text;
    }

    static String elapsed(long seconds){
        if(seconds<60)return seconds+" 秒";
        if(seconds<3600)return String.format(Locale.ROOT,"%d 分 %02d 秒",seconds/60,seconds%60);
        return String.format(Locale.ROOT,"%d 小时 %02d 分",seconds/3600,seconds/60%60);
    }
}
