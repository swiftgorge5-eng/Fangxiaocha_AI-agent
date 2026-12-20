import test from "node:test";
import assert from "node:assert/strict";
import { looksResidential, isResidentialPoi } from "./reverse.ts";

test("真实小区名带期数/方位/地块/括号尾巴也算住宅", () => {
  for (const n of ["中远两湾城三期", "粤秀名邸", "金华苑南区", "宝林六村西块", "馨家园C1（七）", "公园世家", "盛世宝邸", "海尚明城", "玉兰香苑二期 A 块", "莱茵半岛"]) {
    assert.equal(looksResidential(n), true, n);
  }
});

test("商场/政府/停车场/商城/公园本体/通用工程名仍然不算住宅", () => {
  for (const n of ["金桥国际商城", "中山公园", "浦东新区人民政府", "某某停车场", "美丽家园", "上海某某广场", "南京东路步行街商业中心"]) {
    assert.equal(looksResidential(n), false, n);
  }
});

test("以小区结尾的“XX路1455弄小区”是真小区，裸门牌仍被挡", () => {
  assert.equal(isResidentialPoi({ name: "中山北路2185弄小区", distance: 10, type: "商务住宅;住宅区;住宅小区" }), true);
  assert.equal(isResidentialPoi({ name: "潮州路536号", distance: 10, type: "商务住宅;住宅区;住宅小区" }), false);
  assert.equal(isResidentialPoi({ name: "礼尚路88弄", distance: 10, type: "商务住宅;住宅区;住宅小区" }), false);
});
