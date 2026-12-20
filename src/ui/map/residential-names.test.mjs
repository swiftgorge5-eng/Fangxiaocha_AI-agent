import test from "node:test";
import assert from "node:assert/strict";
import { looksResidential, isResidentialPoi } from "./reverse.ts";

test("真实小区名带期数/方位/地块/括号尾巴也算住宅", () => {
  for (const n of ["中远两湾城三期", "粤秀名邸", "金华苑南区", "宝林六村西块", "馨家园C1（七）", "公园世家", "盛世宝邸", "海尚明城", "玉兰香苑二期 A 块", "莱茵半岛"]) {
    assert.equal(looksResidential(n), true, n);
  }
});

test("两个方位字的地块与楼栋形态（西南块/多层/大楼）也能识别为住宅", () => {
  for (const n of [
    "呼玛一村西南块", "呼玛一村东北块", "呼玛一村东南块", "呼玛一村西北块",
    "宝钢十村多层", "通河二村大楼", "宝钢五村大楼",
  ]) {
    assert.equal(looksResidential(n), true, n);
  }
  // 只有裸「大楼」、没有村/苑等住宅主体时仍不擅自认定
  assert.equal(looksResidential("友谊大楼"), false);
  assert.equal(looksResidential("农机大楼"), false);
});

test("商场/政府/停车场/商城/公园本体/通用工程名仍然不算住宅", () => {
  for (const n of ["金桥国际商城", "中山公园", "浦东新区人民政府", "某某停车场", "美丽家园", "上海某某广场", "南京东路步行街商业中心"]) {
    assert.equal(looksResidential(n), false, n);
  }
});

test("只有通用后缀的空名（小区/花园/公寓/苑…）不能当小区名", () => {
  for (const n of ["小区", "花园", "花苑", "家园", "新村", "公寓", "苑", "园", "院", "城", "村"]) {
    assert.equal(looksResidential(n), false, n);
  }
});

test("以小区结尾的“XX路1455弄小区”是真小区，裸门牌仍被挡", () => {
  assert.equal(isResidentialPoi({ name: "中山北路2185弄小区", distance: 10, type: "商务住宅;住宅区;住宅小区" }), true);
  assert.equal(isResidentialPoi({ name: "潮州路536号", distance: 10, type: "商务住宅;住宅区;住宅小区" }), false);
  assert.equal(isResidentialPoi({ name: "礼尚路88弄", distance: 10, type: "商务住宅;住宅区;住宅小区" }), false);
});

test("高德「小区名+门牌」复合 AOI 能识别，纯路名/门牌仍被挡", () => {
  for (const n of [
    "大桥小区长宁支路133弄", "银河小区南码头路240弄", "侨鑫公寓环城东路260弄", "临沂七村浦三路277弄", "华浜新村长江路410弄",
  ]) {
    assert.equal(looksResidential(n), true, n);
    assert.equal(isResidentialPoi({ name: n, distance: 10, type: "商务住宅;住宅区;住宅小区" }), true, n);
  }
  for (const n of [
    "梅园东路100弄", "潍坊路16弄2号", "潮州路536号", "礼尚路88弄",
    "淞滨路一、二街坊、淞滨路140、150、160号",
  ]) {
    assert.equal(looksResidential(n), false, n);
    assert.equal(isResidentialPoi({ name: n, distance: 10, type: "商务住宅;住宅区;住宅小区" }), false, n);
  }
});
