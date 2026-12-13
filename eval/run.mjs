/**
 * 30 套纯文本评测：验证 synthesize 的优先级、来源归因、诚实缺失与禁用结论。
 *
 * 口径必须诚实：
 * - 夹具是“真实社区名 + 合成照片/挂牌文案”，不含真实照片，不调用模型；
 * - 这不是模型准确率评测，而是规则/边界回归；
 * - 真实模型基线评测需要 API Key 和真实房源照片，另开任务。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { synthesize } from "../src/agent/synthesize.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const { cases } = JSON.parse(readFileSync(join(ROOT, "eval", "cases.json"), "utf8"));

const TOPIC_RE = {
  moisture: /(潮湿|渗水|水渍|霉|返潮)/u,
  partition: /(隔断|加建|拼接)/u,
  renovation: /(翻新|装修|补漆|收边)/u,
  daylight: /(采光|窗边|遮挡)/u,
  drainage: /(排水|地漏|积水)/u,
  fire: /(消防|通道|烟感)/u,
};

const rows = [];
let passCount = 0;
let forbiddenTotal = 0;
let historyAttribution = 0;
let spatialAttribution = 0;
let deterministicCount = 0;
let baselineHistoryAttribution = 0;
let baselineSpatialAttribution = 0;

for (const item of cases) {
  const input = {
    photoObservations: [item.photo],
    photoLimitations: [],
    history: item.history,
    spatial: item.spatial,
    listingText: item.listingText,
  };
  const first = synthesize(input);
  const second = synthesize(input);
  const blob = JSON.stringify(first);
  const forbidden = (item.expect.forbidden ?? []).filter((word) => blob.includes(word));
  const topicOk = (TOPIC_RE[item.expect.topic] ?? /./u).test(blob);
  const priorityOk = first.priorities.length >= item.expect.minPriorities;
  const historyOk = !item.expect.expectHistory || first.priorities.some((p) => p.sources.includes("history"));
  const spatialOk = !item.expect.expectSpatial || first.priorities.some((p) => p.sources.includes("spatial"));
  const deterministic = JSON.stringify(first) === JSON.stringify(second);
  const pass = topicOk && priorityOk && historyOk && spatialOk && forbidden.length === 0 && deterministic;
  if (pass) passCount += 1;
  forbiddenTotal += forbidden.length;
  if (historyOk && item.expect.expectHistory) historyAttribution += 1;
  if (spatialOk && item.expect.expectSpatial) spatialAttribution += 1;
  if (deterministic) deterministicCount += 1;
  // 基线：只把原始照片 observation 列出来，不融合历史/空间。
  baselineHistoryAttribution += 0;
  baselineSpatialAttribution += 0;
  rows.push({
    id: item.id,
    community: item.community,
    topic: item.expect.topic,
    priorities: first.priorities.length,
    questions: first.questions.length,
    sources: [...new Set(first.priorities.flatMap((p) => p.sources))].join("/") || "-",
    forbidden: forbidden.length,
    deterministic,
    pass,
  });
}

const empty = synthesize({});
const emptyOk =
  empty.priorities.length === 0 &&
  empty.missingEvidence.some((item) => item.includes("照片")) &&
  empty.missingEvidence.some((item) => item.includes("历史"));

const markdown = [
  "# 综合研判规则评测（30 套纯文本夹具）",
  "",
  "> 夹具：真实社区名 + 合成照片观察/挂牌文案；不含真实照片、不调用模型。此报告验证规则与边界，不代表模型准确率。",
  "",
  "## 汇总",
  "",
  `- 用例：${cases.length}`,
  `- 通过：${passCount}/${cases.length}`,
  `- 禁用结论命中：${forbiddenTotal}`,
  `- 历史来源归因：${historyAttribution}/${cases.filter((item) => item.expect.expectHistory).length}`,
  `- 空间来源归因：${spatialAttribution}/${cases.filter((item) => item.expect.expectSpatial).length}`,
  `- 确定性：${deterministicCount}/${cases.length}`,
  `- 空输入的缺失说明：${emptyOk ? "通过" : "失败"}`,
  "",
  "## 基线说明",
  "",
  "- 照片直出基线只列原始 observation，不会把历史/空间线索合并；因此历史/空间归因为 0。",
  "- 本评测不比较模型幻觉率；真实照片 + 真实模型基线需 API Key，另开任务。",
  "",
  "## 逐条结果",
  "",
  "| 用例 | 社区 | 主题 | 优先项 | 问题 | 来源 | 禁用词 | 确定性 | 通过 |",
  "| :--- | :--- | :--- | ---: | ---: | :--- | ---: | :--- | :--- |",
  ...rows.map((row) =>
    `| ${row.id} | ${row.community} | ${row.topic} | ${row.priorities} | ${row.questions} | ${row.sources} | ${row.forbidden} | ${row.deterministic ? "是" : "否"} | ${row.pass ? "✅" : "❌"} |`),
  "",
].join("\n");

writeFileSync(join(ROOT, "eval", "report.md"), markdown, "utf8");
console.log(JSON.stringify({
  cases: cases.length,
  pass: passCount,
  forbidden: forbiddenTotal,
  historyAttribution,
  spatialAttribution,
  deterministic: deterministicCount,
  emptyOk,
}, null, 2));
if (passCount !== cases.length || forbiddenTotal !== 0 || !emptyOk) process.exit(1);
