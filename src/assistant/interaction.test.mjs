import test from "node:test";
import assert from "node:assert/strict";
import { sendsOnEnter, anchor, citationTitle, statusText, errorNotice } from "./interaction.ts";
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
  [502,"application/json",/未通过校验/],[200,"application/json",/格式异常/]]) {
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

test("daily allowance and temporary upstream throttling are distinct", async () => {
  for (const [code, expected] of [["DAILY_LIMIT", "daily-limit"], ["RATE_LIMITED", "rate-limited"]]) {
    const chat = createReportSessions(createClient(async()=>Response.json({code},{status:429})));
    await chat.submit(chat.prepare("你好"));
    assert.equal(chat.view().error,expected);
    assert.equal(errorNotice(chat.view().error).includes("额度已用完"),code==="DAILY_LIMIT");
  }
});
