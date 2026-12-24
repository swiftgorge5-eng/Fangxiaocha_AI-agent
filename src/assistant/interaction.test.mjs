import test from "node:test";
import assert from "node:assert/strict";
import { sendsOnEnter, anchor, citationTitle, statusText, errorNotice, localGreeting } from "./interaction.ts";
import { createClient } from "./client.ts";
import { createReportSessions } from "./report-context.ts";

test("Enter submits only outside IME composition", () => {
  const key = { key: "Enter" };
  assert.equal(sendsOnEnter(key,false),true);
  for (const extra of [{shiftKey:true},{isComposing:true},{keyCode:229},{key:"a"}]) {
    assert.equal(sendsOnEnter({...key,...extra},false),false);
  }
  assert.equal(sendsOnEnter(key,true),false);
});
test("anchors preserve section, zero member and original array index", () => {
  const t = { section:"crossRoomObservations", index:3, member:0, photoIndex:1, room:"卧室" };
  assert.equal(anchor(t),"xc-crossRoomObservations-3-0");
  assert.equal(citationTitle(t),"第 2 张 · 卧室 · 空间对照");
  assert.equal(anchor({section:"visible",index:0}),"xc-visible-0");
});
test("two observations on one image remain distinct", () => {
  const t = { section:"observations", index:0, photoIndex:0, room:"客厅",category:"moisture_trace" };
  const other = {...t, index:1, category:"partition_trace"};
  assert.notEqual(anchor(t),anchor(other));
  assert.notEqual(citationTitle(t),citationTitle(other));
});
test("partial and unknown preserve limitations", () => {
  assert.match(statusText("partial",true,2),/有 2 项内容未能完成分析.*信息不足/);
  assert.match(statusText("legacy",false),/部分信息无法确认/);
  assert.match(statusText("complete",true),/无法判断/);
  assert.doesNotMatch(statusText("unverified",true),/安全|无风险/);
});
for (const [status,mime,notice] of [[503,"application/json",/尚未配置/],[404,"text/html",/没有助手接口/],
  [200,"text/html",/没有助手接口/],[429,"application/json",/过于频繁/],[504,"application/json",/超时/],
  [502,"application/json",/在线问答服务/],[200,"application/json",/格式异常/]]) {
  test("controlled error "+status+" "+mime,async()=>{
    let count=0;
    const chat=createReportSessions(createClient(async()=>{
      count++;
      return new Response("internal error",{status,headers:{"Content-Type":mime}});
    }));
    const preview=chat.prepare("请核实");
    assert.equal(count,0);
    await chat.submit(preview);
    const v=chat.view();
    assert.match(errorNotice(v.error,v.reason),notice);
    assert.doesNotMatch(JSON.stringify(v),/internal error/);
    assert.equal(count,1);
    assert.deepEqual(chat.prepareRetry().body.history,[]);
  });
}
test("failure then manual retry emits one display turn and no preset history",async()=>{
  let count=0;
  const chat=createReportSessions(createClient(async(_url,init)=>{
    if(++count===1) return new Response(null,{status:503});
    const {scope,epoch,requestId}=JSON.parse(init.body);
    return Response.json({scope,epoch,requestId,mode:"model",answer:"核实",citations:[]});
  }));
  await chat.submit(chat.prepare("怎么看"));
  assert.equal(chat.view().reason,"not-configured");
  await chat.submit(chat.prepareRetry());
  assert.equal(chat.view().reason,undefined);
  assert.equal(chat.view().turns.length,1);
  assert.equal(count,2);
});

test("standalone greeting stays local, never swallows a rental question", async () => {
  for (const text of ["你好", "您好！", " hi ", "你好呀～"]) assert.match(localGreeting(text), /小查/);
  for (const text of ["你好，怎么查渗水？", "你好！看房", "hi there", "这套呢？"]) {
    assert.equal(localGreeting(text), undefined);
  }
  let calls = 0;
  const chat = createReportSessions(createClient(async (_url, init) => {
    calls++;
    const {requestId,scope,epoch,history} = JSON.parse(init.body);
    assert.deepEqual(history, []);
    return Response.json({requestId,scope,epoch,mode:"model",answer:"请查看窗框。",citations:[]});
  }));
  chat.preset("你好",localGreeting("你好"));
  assert.equal(calls,0);
  assert.equal(await chat.submit(chat.prepare("你好，怎么查渗水？")),"model");
  assert.equal(calls,1);
});

for (const [code, expected] of [
  ["INVALID_COMPLETION", /未通过校验/], ["UPSTREAM_FAILED", /在线问答服务/],
  ["ANDROID_CONNECTION_FAILED", /检查网络/], ["ANDROID_NON_JSON", /预期的数据/],
]) test("distinguish 502 errors without echoing server content: "+code, async () => {
  const chat = createReportSessions(createClient(async () =>
    Response.json({code,message:"internal error"},{status:502})));
  await chat.submit(chat.prepare("怎么检查窗框？"));
  assert.match(errorNotice(chat.view().error),expected);
  assert.doesNotMatch(JSON.stringify(chat.view()), /internal error/);
  assert.deepEqual(chat.prepareRetry().body.history,[]);
});
