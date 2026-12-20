import test from "node:test";
import assert from "node:assert/strict";
import { createFuzzySearchIndex } from "./fuzzy-search.ts";

const COMMUNITIES = [
  { id: "shangjing", name: "尚景园", city: "上海市", district: "闵行区" },
  { id: "hetai", name: "和泰苑", city: "上海市", district: "闵行区" },
  { id: "haitai", name: "海泰苑小区", city: "上海市", district: "浦东新区" },
  { id: "jingan", name: "静安新城", city: "上海市", district: "静安区" },
  { id: "xincheng", name: "新城小区", city: "上海市", district: "静安区" },
  { id: "dongyuan", name: "东园新村", city: "上海市", district: "杨浦区" },
  { id: "dongyuan-dasha", name: "东源大厦", city: "上海市", district: "杨浦区" },
  { id: "jichang", name: "机场新村", city: "上海市", district: "长宁区" },
];

const idx = createFuzzySearchIndex(COMMUNITIES);
const topId = (query, options) => idx.search(query, options)[0]?.entry.id ?? null;

test("查询末尾多写小区/花园等后缀：可回退到本名，且优先于弱编辑距离结果", () => {
  assert.equal(topId("尚景园小区", { city: "上海" }), "shangjing");
  // 「和泰苑小区」原始查询会命中编辑距离 1 的「海泰苑小区」，回退到 exact「和泰苑」应胜出
  assert.equal(topId("和泰苑小区", { city: "上海" }), "hetai");
  assert.equal(topId("静安新城小区", { city: "上海" }), "jingan");
  // 新城小区 也存在，但不能因为区名「静安」拆成「新城小区」而抢走「静安新城」
  assert.notEqual(topId("静安新城小区", { city: "上海" }), "xincheng");
});

test("查询带城市/区县前缀：上海尚景园 / 上海市闵行区尚景园 / 闵行区尚景园 均可命中", () => {
  assert.equal(topId("上海尚景园", { city: "上海" }), "shangjing");
  assert.equal(topId("上海市尚景园", { city: "上海" }), "shangjing");
  assert.equal(topId("上海市闵行区尚景园", { city: "上海" }), "shangjing");
  assert.equal(topId("闵行区尚景园", { city: "上海" }), "shangjing");
  assert.equal(topId("浦东新区尚景园", { city: "上海" }), "shangjing");
});

test("原始查询已有弱匹配时，回退的 contains 不覆盖原结果", () => {
  // 「东源新村」原始命中 edit_distance_1「东园新村」；剥离「新村」后的「东源」会 contains「东源大厦」
  // 但 contains(80) 不应覆盖原始的直接弱匹配。
  const top = idx.search("东源新村", { city: "上海" })[0];
  assert.equal(top?.entry.id, "dongyuan");
  assert.equal(top?.reason, "edit_distance_1");
});

test("回退不会把行政区/通用词单独当查询：上海小区、上海花园、浦东机场 不误召回", () => {
  assert.deepEqual(idx.search("上海小区", { city: "上海" }), []);
  assert.deepEqual(idx.search("上海花园", { city: "上海" }), []);
  assert.deepEqual(idx.search("浦东机场", { city: "上海" }), []);
  // 「上海尚景园小区」需要同时去城市前缀和小区后缀，仍应命中
  assert.equal(topId("上海尚景园小区", { city: "上海" }), "shangjing");
});

test("原始命中路径不受回退影响：exact / contains / 别名排序保持", () => {
  const exact = idx.search("静安新城", { city: "上海" })[0];
  assert.equal(exact?.entry.id, "jingan");
  assert.equal(exact?.score, 100);
  const contains = idx.search("尚景", { city: "上海" })[0];
  assert.equal(contains?.entry.id, "shangjing");
  assert.equal(contains?.score, 80);
  const aliasIdx = createFuzzySearchIndex([
    { id: "a", name: "中远两湾城", city: "上海市", district: "普陀区", aliases: ["两湾城"] },
  ]);
  assert.equal(aliasIdx.search("两湾城")[0]?.score, 95);
  assert.equal(aliasIdx.search("两湾城小区")[0]?.entry.id, "a");
});
