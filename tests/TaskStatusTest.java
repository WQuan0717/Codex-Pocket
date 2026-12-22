package top.wquan0717.codexpocket;

import org.json.JSONObject;

public final class TaskStatusTest {
    static void eq(Object expected,Object actual){
        if(!expected.equals(actual))throw new AssertionError(expected+" != "+actual);
    }
    static JSONObject state(String code)throws Exception{
        return new JSONObject().put("state",code).put("role","desktop");
    }
    public static void main(String[] args)throws Exception{
        JSONObject done=state("completed").put("duration",437000L).put("turn","old");
        eq("已完成",TaskStatus.label(TaskStatus.phase(done)));
        eq("已完成 · 用时 7 分 17 秒",TaskStatus.summary(done,1000));
        eq("queued",TaskStatus.listPhase(done,true));
        eq("completed",TaskStatus.listPhase(done,false));
        eq(false,TaskStatus.refreshQueue(done,state("completed").put("queued",true)));
        eq(false,TaskStatus.refreshQueue(done,state("unknown")));
        eq(true,TaskStatus.refreshQueue(done,state("executing").put("turn","new").put("started",1000)));
        eq("new",done.optString("turn"));
        eq("正在执行 · 1 分 01 秒",TaskStatus.summary(done,1061));
        eq("正在执行",TaskStatus.summary(done,999));
        eq("思考中",TaskStatus.summary(state("thinking"),1000));
        eq("状态待确认",TaskStatus.summary(state("desktop"),1000));
        eq("状态暂不可用",TaskStatus.summary(null,1000));
        eq("状态暂不可用",TaskStatus.summary(state("future"),1000));
        eq("空闲",TaskStatus.summary(state("idle"),1000));
        eq("已停止",TaskStatus.summary(state("interrupted"),1000));
        eq("执行异常",TaskStatus.summary(state("failed"),1000));
        eq("question",TaskStatus.listPhase(state("completed").put("asyncKey","ask"),true));
        eq("question",TaskStatus.phase(state("completed").put("asyncQuestion",new JSONObject())));
        eq("approval",TaskStatus.phase(state("completed").put("prompt",new JSONObject().put("kind","permission"))));
        eq("stalled",TaskStatus.phase(state("completed").put("queued",true).put("stalled","id")));
        eq("approval",TaskStatus.listPhase(state("approval"),true));
        eq(false,TaskStatus.checkQueue(state("completed").put("role","phone")));
        eq(false,TaskStatus.checkQueue(null));
        eq("1 小时 02 分",TaskStatus.elapsed(3720));
        System.out.println("TaskStatus OK: turn states, timing, desktop queue transitions, pending questions and approvals");
    }
}
