import test from "node:test";
import assert from "node:assert/strict";
import { createFuzzySearchIndex } from "./fuzzy-search.ts";

const entries = [
  { id: "th2", name: "通河二村", city: "上海市", district: "宝山区", address: "长江西路，爱辉路西" },
  { id: "th1", name: "通河一村6-7 （长江西路，爱辉路西）", city: "上海市", district: "宝山区", address: "长江西路通河一村大门走到底右转通河一村7号楼西侧" },
  { id: "huma", name: "呼玛三村", city: "上海市", district: "宝山区", address: "呼玛路，共和新路东" },
  { id: "yinhe", name: "银河家园（银河小区）", city: "上海市", district: "宝山区", address: "共和新路东" },
  { id: "xhy", name: "新华路一号", city: "上海市", district: "长宁区", address: "新华路一号" },
  { id: "yydl", name: "友谊大楼", city: "上海市", district: "长宁区", address: "新华路" },
  { id: "sh3", name: "沿河泾北路水上新村 （3-8号）", city: "上海市", district: "浦东新区", address: "沿河泾北路水上新村" },
  { id: "sh1", name: "沿河泾北路水上新村 （1-2号）", city: "上海市", district: "浦东新区", address: "沿河泾北路" },
];
const index = createFuzzySearchIndex(entries);
const top = (query) => index.search(query, { city: "上海", limit: 10 })[0];

test("地址型查询：完整地址精确命中优先于「名称包含」与「地址部分包含」", () => {
  const th = top("长江西路，爱辉路西");
  assert.equal(th?.entry.id, "th2");
  assert.equal(th?.reason, "contains");
  assert.equal(th?.score, 80);

  const yh = top("共和新路东");
  assert.equal(yh?.entry.id, "yinhe");

  const sh = top("沿河泾北路水上新村");
  assert.equal(sh?.entry.id, "sh3");
});

test("短道路名不启用精确地址优先：新华路 仍优先名称/更具体地址", () => {
  // 「新华路」只有 3 字，不因「友谊大楼」地址恰好是新华路而把「新华路一号」挤掉。
  const hit = top("新华路");
  assert.equal(hit?.entry.id, "xhy");
});

test("地址型查询仍受城市/区县硬过滤，且不影响普通名称查询排序", () => {
  assert.deepEqual(
    index.search("共和新路东", { city: "上海", district: "浦东新区" }),
    [],
  );
  // 名称精确/包含路径保持原分数与原因
  const exact = index.search("银河家园", { city: "上海" })[0];
  assert.equal(exact?.entry.id, "yinhe");
  assert.equal(exact?.score, 80);
  assert.equal(exact?.reason, "contains");
});

test("2 字查询不启用地址包含兜底，避免地址碎片压过名称命中", () => {
  const idx = createFuzzySearchIndex([
    { id: "jincheng", name: "金城公寓", city: "上海市", district: "浦东新区" },
    { id: "yucui", name: "御翠豪庭", city: "上海市", district: "浦东新区", address: "金城路123弄" },
  ]);
  const hit = idx.search("金城", { city: "上海" })[0];
  assert.equal(hit?.entry.id, "jincheng");
  assert.equal(hit?.reason, "contains");
});

test("小区名+门牌号（号/弄）回退到小区本名，纯路名不拆", () => {
  const idx = createFuzzySearchIndex([
    { id: "zy", name: "中远两湾城", city: "上海市", district: "普陀区" },
    { id: "zy2", name: "中远两湾城二期", city: "上海市", district: "普陀区" },
    { id: "zhang", name: "张园", city: "上海市", district: "静安区" },
    { id: "baolin", name: "宝林六村", city: "上海市", district: "宝山区" },
    { id: "huma", name: "呼玛三村", city: "上海市", district: "宝山区" },
    { id: "huma-range", name: "呼玛三村73-76", city: "上海市", district: "宝山区" },
    { id: "th-range", name: "通河二村1-6号", city: "上海市", district: "宝山区" },
    { id: "road", name: "控江路1455弄", city: "上海市", district: "杨浦区" },
    { id: "farm-road", name: "农场路", city: "上海市", district: "浦东新区" },
    { id: "airport", name: "机场新村", city: "上海市", district: "长宁区" },
  ]);
  const top = (query) => idx.search(query, { city: "上海", limit: 10 })[0];

  assert.equal(top("中远两湾城241号")?.entry.id, "zy");
  assert.equal(top("中远两湾城241号")?.reason, "exact");
  assert.equal(top("中远两湾城12号802室")?.entry.id, "zy");
  assert.equal(top("宝林六村12号")?.entry.id, "baolin");
  assert.equal(top("张园12号")?.entry.id, "zhang");
  assert.equal(top("张园小区12号")?.entry.id, "zhang");
  assert.equal(top("上海市长宁区中远两湾城241号")?.entry.id, "zy");
  // 真实门牌记录「控江路1455弄」+ 号：应回到该记录本身（exact 优于 edit_distance_2）
  assert.equal(top("控江路1455弄2号")?.entry.id, "road");
  assert.equal(top("控江路1455弄2号")?.reason, "exact");
  // 呼玛三村73号：去尾巴得到真实小区本名，优先于仅编辑距离命中的号段记录
  assert.equal(top("呼玛三村73号")?.entry.id, "huma");
  // 但原查询已有编辑距离1命中的号段记录时保留（如「通河二村-6号」→「通河二村1-6号」）
  const rangeHit = top("通河二村-6号");
  assert.equal(rangeHit?.entry.id, "th-range");
  assert.equal(rangeHit?.reason, "edit_distance_1");

  // 纯路名（农场路）不能被剥成路名误命中；浦东机场也不拆成机场
  assert.deepEqual(idx.search("农场路12号", { city: "上海" }), []);
  assert.deepEqual(idx.search("浦东机场12号", { city: "上海" }), []);
});
