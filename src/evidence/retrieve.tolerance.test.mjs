/**
 * FR-2.2 / FR-2.3：拼音与编辑距离容错、500 米空间关联。
 *
 * 硬约束：容错结果只能是 related / possible，绝不能把近似命中升级成 confirmed。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHistoricalRag, haversineMeters } from "./retrieve.ts";

const markdown = readFileSync(new URL("../../RAG/小区历史问题.md", import.meta.url), "utf8");

// 构建期本应由 pinyin-pro 生成；测试注入固定词表，保证结果可复现。
const PINYIN = {
  中远两湾城: { initials: "zylwc", full: "zhongyuanliangwancheng" },
};
// 构建期本应由高德地理编码补齐；这里只给两条，验证距离与覆盖统计。
const COORDINATES = {
  SH043: [121.4425, 31.2462], // 中远两湾城
  SH044: [121.4, 31.24],      // 金纺苑（普陀区）
};

const rag = createHistoricalRag(markdown, {
  pinyin: (name) => PINYIN[name] ?? null,
  coordinates: COORDINATES,
});

const query = (city, district, communityName) => rag.retrieveEvidence({ city, district, communityName });

test("精确名称不受容错层影响，仍是 matched", async () => {
  const result = await query("上海", "普陀区", "中远两湾城");
  assert.equal(result.status, "matched");
  assert.ok(result.items.some((item) => item.id === "SH043" && item.matchStatus === "confirmed"));
});

test("缺字错字进入 related：状态为 ambiguous 且只给 possible", async () => {
  const result = await query("上海", "普陀区", "中远湾城");
  assert.equal(result.status, "ambiguous");
  assert.ok(result.items.length > 0);
  assert.ok(result.items.every((item) => item.matchStatus === "possible"));
  assert.ok(result.items.some((item) => item.id === "SH043"));
  assert.match(result.items[0].summary, /近似纠错命中/);
});

test("同音字错字（两弯城）也能召回同一条记录", async () => {
  const result = await query("上海", "普陀区", "中远两弯城");
  assert.equal(result.status, "ambiguous");
  assert.ok(result.items.some((item) => item.id === "SH043" && item.matchStatus === "possible"));
});

test("拼音首字母命中，且不得升级为 confirmed", async () => {
  const result = await rag.retrieveEvidence({ communityName: "zylwc" });
  assert.equal(result.status, "ambiguous");
  assert.ok(result.items.some((item) => item.id === "SH043" && item.matchStatus === "possible"));
});

test("拼音全拼同样只到 possible", async () => {
  const result = await rag.retrieveEvidence({ communityName: "zhongyuanliangwancheng" });
  assert.equal(result.status, "ambiguous");
  assert.ok(result.items.every((item) => item.matchStatus === "possible"));
});

test("容错层不跨行政区", async () => {
  const result = await query("上海", "徐汇区", "中远湾城");
  assert.equal(result.status, "no_match");
  assert.deepEqual(result.items, []);
});

test("无关名称不会被编辑距离误召回", async () => {
  const result = await query("上海", "普陀区", "不存在的楼盘");
  assert.equal(result.status, "no_match");
  assert.deepEqual(result.items, []);
});

test("两字以内不启用编辑距离，避免过度召回", async () => {
  const result = await query("上海", "普陀区", "金纺");
  // 两字仍可走子串候选，但不允许出现确认态
  assert.notEqual(result.status, "matched");
});

test("选点 180 米内召回并标注距离", () => {
  const hits = rag.nearby({ lng: 121.4425, lat: 31.2462 + 0.0016 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "SH043");
  assert.ok(hits[0].distanceM > 150 && hits[0].distanceM < 210, `实得 ${hits[0].distanceM} 米`);
});

test("默认 500 米半径外不召回", () => {
  const hits = rag.nearby({ lng: 121.4425, lat: 31.2462 + 0.00557 });
  assert.equal(hits.length, 0);
});

test("可显式放大半径", () => {
  const hits = rag.nearby({ lng: 121.4425, lat: 31.2462 + 0.00557 }, 2_000);
  assert.ok(hits.some((hit) => hit.id === "SH043"));
});

test("坐标覆盖数如实反映数据现状", () => {
  assert.equal(rag.coordinateCoverage, 2);
});

test("Haversine 基线：相距 0.0016 度纬度约 178 米", () => {
  const distance = haversineMeters(121.4425, 31.2462, 121.4425, 31.2478);
  assert.ok(distance > 170 && distance < 185, `实得 ${distance.toFixed(1)} 米`);
});

test("同一小区多条记录只返回一次，并保留全部记录编号", () => {
  // 虹城公寓在真实库中有 SH049 / SH506 两条记录
  const dup = createHistoricalRag(markdown, {
    coordinates: { SH049: [121.42, 31.22], SH506: [121.4204, 31.2204] },
  });
  const hits = dup.nearby({ lng: 121.42, lat: 31.22 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].communityName, "虹城公寓");
  assert.equal(hits[0].recordCount, 2);
  assert.deepEqual([...hits[0].recordIds].sort(), ["SH049", "SH506"]);
});

test("不同小区按距离升序排列，最近的记录编号作为锚点", () => {
  const mixed = createHistoricalRag(markdown, {
    coordinates: { SH049: [121.4202, 31.2202], SH043: [121.4225, 31.2225] },
  });
  const hits = mixed.nearby({ lng: 121.42, lat: 31.22 });
  assert.equal(hits.length, 2);
  assert.ok(hits[0].distanceM <= hits[1].distanceM);
  assert.equal(hits[0].communityName, "虹城公寓");
});
