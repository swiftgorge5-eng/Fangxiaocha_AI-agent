import test from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "./photo-service.ts";
import { verificationObservations } from "./verification.ts";
import { normalizeObservations, SAFE_UNKNOWN_REASON } from "../photo/validate.ts";

const photos = [{ id: "p1", name: "客厅照片", room: "客厅" }];
const result = (observations) => ({ schema_version: 1, observations });
const row = (category, state, evidence) => ({ photoId: "p1", category, state, evidence });

test("纯遮挡：详情保留位置和现象，待核实为 0 且没有现场建议", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "unknown", ["右侧白色窗帘遮住窗框下沿，窗框下沿不可见"]),
  ]));

  assert.equal(verificationObservations(report).length, 0);
  assert.equal(report.observations.length, 0);
  assert.equal(report.limitations.length, 1);
  assert.equal(report.limitations[0].type, "unassessable");
  assert.match(report.limitations[0].title, /客厅/);
  assert.match(report.limitations[0].phenomenon, /右侧白色窗帘遮住窗框下沿/);
  assert.equal(report.limitations[0].advice, "");
  assert.match(report.summary, /其中 0 项需要到现场核实/);
});

test("可见变色但原因未知：计 1 项并保留核查动作，正面采光照常展示", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"]),
    row("daylight_cue", "present", ["左侧窗边可见光斑"]),
  ]));

  assert.equal(verificationObservations(report).length, 1);
  assert.equal(report.observations[0].type, "pending");
  assert.match(report.observations[0].phenomenon, /窗框下沿可见一片浅褐色变色/);
  assert.ok(report.observations[0].advice.length > 0);
  assert.equal(report.visible.length, 1);
  assert.match(report.visible[0].text, /左侧窗边可见光斑/);
  assert.match(report.summary, /其中 1 项需要到现场核实/);
});

test("同一房间遮挡与可见变色并存：仍只计 1 项，遮挡说明独立保留", () => {
  const report = buildReport(photos, result([
    row("partition_trace", "unknown", ["衣柜遮住左侧墙角，墙角不可见"]),
    row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"]),
  ]));

  assert.equal(verificationObservations(report).length, 1);
  assert.equal(report.limitations.length, 1);
  assert.match(report.limitations[0].phenomenon, /衣柜遮住左侧墙角/);
  assert.match(report.summary, /其中 1 项需要到现场核实/);
});

test("模型漏类别时自动补齐 unknown 同样计 0；旧报告沿用原 observations", () => {
  const normalized = normalizeObservations({ observations: [] }, ["p1"]);
  const report = buildReport(photos, normalized);
  assert.equal(report.observations.length, 0);
  assert.equal(report.limitations.length, 4);
  assert.ok(report.limitations.every((item) => item.phenomenon === SAFE_UNKNOWN_REASON));
  assert.equal(verificationObservations(report).length, 0);

  const oldReport = {
    observations: [
      { type: "risk", title: "旧风险" },
      { type: "pending", title: "旧待核实" },
      { title: "无类型示例" },
    ],
  };
  assert.deepEqual(verificationObservations(oldReport).map((item) => item.title), ["旧风险", "旧待核实", "无类型示例"]);
});
