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

test("已有 contains 命中时：去后缀的 exact 可覆盖，去城市前缀的 exact 不覆盖", () => {
  const project = createFuzzySearchIndex([
    { id: "base", name: "榴云新村", city: "上海市", district: "浦东新区" },
    { id: "project", name: "张江镇联建小区、榴云新村小区屋面及相关设施改造项目", city: "上海市", district: "浦东新区" },
  ]);
  // 原始查询 contains 长工程名(80)；去掉「小区」后 exact「榴云新村」(100) 应胜出
  assert.equal(project.search("榴云新村小区", { city: "上海" })[0]?.entry.id, "base");

  const garden = createFuzzySearchIndex([
    { id: "full", name: "上海大花园小区", city: "上海市", district: "杨浦区" },
    { id: "short", name: "大花园", city: "上海市", district: "杨浦区" },
  ]);
  // «上海大花园» 本来就是「上海大花园小区」的 contains(80)，不能因为剥掉「上海」后命中「大花园」而被抢走
  const top = garden.search("上海大花园", { city: "上海" })[0];
  assert.equal(top?.entry.id, "full");
  assert.equal(top?.reason, "contains");
});

test("带楼栋/楼层/房间噪音的标签可回退到小区名，但纯门牌地址不剥", () => {
  const noisy = createFuzzySearchIndex([
    { id: "zy", name: "中远两湾城", city: "上海市", district: "普陀区" },
    { id: "renmei", name: "仁美里", city: "上海市", district: "黄浦区" },
    { id: "road", name: "控江路1455弄", city: "上海市", district: "杨浦区" },
  ]);
  assert.equal(noisy.search("中远两湾城241号楼802室", { city: "上海" })[0]?.entry.id, "zy");
  assert.equal(noisy.search("中远两湾城3号楼2单元301", { city: "上海" })[0]?.entry.id, "zy");
  assert.equal(noisy.search("仁美里三楼朝南", { city: "上海" })[0]?.entry.id, "renmei");
  // 纯门牌地址本身是收录名，不能被剥成「控江路」
  const exact = noisy.search("控江路1455弄", { city: "上海" })[0];
  assert.equal(exact?.entry.id, "road");
  assert.equal(exact?.reason, "exact");
  const addrOnly = createFuzzySearchIndex([
    { id: "road-base", name: "控江路", city: "上海市", district: "杨浦区" },
  ]);
  assert.deepEqual(addrOnly.search("控江路1455弄2号", { city: "上海" }), []);
});

test("全拼末尾多写 xiaoqu 等通用后缀：可回退到小区全拼", () => {
  const py = createFuzzySearchIndex([
    { id: "shangjing", name: "尚景园", city: "上海市", district: "闵行区" },
    { id: "jingyu", name: "晶寓小区", city: "上海市", district: "浦东新区" },
  ]);
  assert.equal(py.search("shangjingyuanxiaoqu", { city: "上海" })[0]?.entry.id, "shangjing");
  assert.equal(py.search("jingyuxiaoquxiaoqu", { city: "上海" })[0]?.entry.id, "jingyu");
  // base 本身就是精确全拼时保持原命中
  assert.equal(py.search("jingyuxiaoqu", { city: "上海" })[0]?.entry.id, "jingyu");
  // 纯后缀「yayuan（雅苑）」无主体，不误召回
  assert.deepEqual(py.search("yayuan", { city: "上海" }), []);

  // 回退时不能被更激进的剥离（xincheng）用同分结果盖掉「xinchenghuayuan」的首个回退
  const mixed = createFuzzySearchIndex([
    { id: "garden", name: "新城花园", city: "上海市", district: "松江区" },
    { id: "no62", name: "新城62号", city: "上海市", district: "松江区" },
  ]);
  assert.equal(mixed.search("xinchenghuayuanxiaoqu", { city: "上海" })[0]?.entry.id, "garden");

  // 全拼城市/区县前缀回退：shanghai / shanghaishi / pudong / minhang
  assert.equal(py.search("shanghaishangjingyuan", { city: "上海" })[0]?.entry.id, "shangjing");
  assert.equal(py.search("shanghaishangjingyuanxiaoqu", { city: "上海" })[0]?.entry.id, "shangjing");
  assert.equal(py.search("pudongshangjingyuan", { city: "上海" })[0]?.entry.id, "shangjing");
  assert.deepEqual(py.search("shanghaixiaoqu", { city: "上海" }), []);
  assert.deepEqual(py.search("pudongxiaoqu", { city: "上海" }), []);

  // 没有此小区时，不能把 huijiayuan 剥成 hui 后误召回汇/惠系小区
  const noHui = createFuzzySearchIndex([
    { id: "hui", name: "汇成花园", city: "上海市", district: "徐汇区" },
  ]);
  assert.deepEqual(noHui.search("huijiayuan", { city: "上海" }), []);

  // shanghai + 市京一村 vs shanghaishi + 境一村：优先完整全拼「市京一村 shijingyicun」
  const ambiguity = createFuzzySearchIndex([
    { id: "shijing", name: "市京一村", city: "上海市", district: "杨浦区" },
    { id: "gaojing", name: "高境一村", city: "上海市", district: "宝山区" },
  ]);
  assert.equal(ambiguity.search("shanghaishijingyicun", { city: "上海" })[0]?.entry.id, "shijing");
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
