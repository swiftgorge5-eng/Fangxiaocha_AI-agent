import test from "node:test";
import assert from "node:assert/strict";
import { consentText, replyScroll, statusText } from "./interaction.ts";

test("first request discloses future history without claiming to include it", () => {
  const text = consentText(0);
  assert.match(text,/必要的近期对话.*DeepSeek.*本次不含历史/);
  assert.doesNotMatch(text,/报告摘要/);
});
test("property consent includes actual history length and one property only", () => {
  assert.match(consentText(2,"房源甲"),/近期对话.*房源甲.*脱敏报告摘要.*不会重新发送原始房源照片.*2 轮/);
  assert.doesNotMatch(consentText(1,"房源乙"),/房源甲/);
  assert.doesNotMatch(consentText(6),/房源乙/);
});
test("short exchange stays fully visible", () => {
  const target = replyScroll(100,400,10,80,380);
  assert.ok(110-target >= 0 && 480-target <= 400);
});
test("oversized exchange starts at reply without a user bubble sliver", () => {
  assert.equal(replyScroll(104,409,-48,16,385),114);
  assert.equal(replyScroll(0,400,10,74,1500),68);
});
test("incomplete observations do not imply safety or invent statistics", () => {
  for (const state of ["legacy","partial","unverified","complete"]) {
    const text = statusText(state,true);
    assert.match(text,/无法判断/);
    assert.doesNotMatch(text,/undefined|安全|无风险|%|槽位/);
  }
  assert.match(statusText("partial",false,1),/1 项内容未能完成分析/);
});
