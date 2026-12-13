import assert from "node:assert/strict";
import test from "node:test";
import { buildReportSynthesis, renderSynthesisCard } from "./report-synthesis.ts";

const escape = (value) => String(value).replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");

test("报告综合研判：照片 + 关联历史合并来源", () => {
  const report = {
    type: "photo",
    communityLabel: "测试小区",
    observations: [{
      title: "卧室 · 潮湿",
      phenomenon: "窗台下沿有水渍",
      advice: "现场摸墙面是否返潮",
    }],
    limitations: [],
  };
  const corpus = [{
    entity_name: "测试小区",
    entity_aliases: [],
    issue_summary: "公开材料记载外墙渗水",
    tags: ["渗漏"],
    record_date: "2024-01-01",
  }];
  const result = buildReportSynthesis(report, corpus);
  const photoItem = result.priorities.find((item) => item.sources.includes("photo"));
  assert.ok(photoItem);
  assert.ok(photoItem.sources.includes("history"));
  assert.equal(report.synthesis, undefined);
});

test("综合研判：挂牌文案生成要问的问题", () => {
  const result = buildReportSynthesis({
    type: "photo",
    listingText: "首次出租，零甲醛，4500元/月",
    observations: [],
    limitations: [],
  }, []);
  assert.ok(result.questions.some((item) => item.includes("检测报告")));
  assert.ok(result.questions.some((item) => item.includes("月租")));
});

test("综合研判卡片：转义用户/模型文本", () => {
  const result = {
    priorities: [{
      id: "p1",
      title: "<script>alert(1)</script>",
      reason: "窗台有水渍",
      action: "现场核实",
      severity: "high",
      sources: ["photo"],
    }],
    questions: ["是否首次出租？"],
    missingEvidence: ["补拍厨房"],
    summary: "共 1 项",
  };
  const html = renderSynthesisCard(result, escape);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("synthesis-card"));
  assert.ok(html.includes("report-note"));
});
