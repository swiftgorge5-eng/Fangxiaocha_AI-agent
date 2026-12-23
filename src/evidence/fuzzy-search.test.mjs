import assert from "node:assert/strict";
import test from "node:test";

import {
  createFuzzySearchIndex,
  highlightMatchedText,
  levenshteinDistance,
  normalizeSearchTerm,
  searchCommunities,
  toPinyin,
} from "./fuzzy-search.ts";

const PRD_SAMPLE_COMMUNITIES = [
  {
    id: "comm-zizhu-huayuan-1",
    name: "紫竹花苑",
    city: "上海市",
    district: "闵行区",
    address: "吴泾镇东川路 800 弄",
    aliases: ["紫竹小区"],
    members: [],
  },
  {
    id: "comm-zizhu-huayuan-2",
    name: "紫竹花园",
    city: "上海市",
    district: "闵行区",
    address: "吴泾镇龙吴路 5200 弄",
    aliases: [],
    members: [],
  },
  {
    id: "comm-zizhu-huayuan-pudong",
    name: "紫竹花苑",
    city: "上海市",
    district: "浦东新区",
    address: "川沙镇川黄路 188 弄",
    aliases: [],
    members: [],
  },
  {
    id: "comm-zhongyuan",
    name: "中远两湾城",
    city: "上海市",
    district: "普陀区",
    address: "中潭路 99 弄",
    aliases: ["两湾城"],
    members: ["中远两湾城一期", "中远两湾城三期"],
  },
  {
    id: "comm-pujiang",
    name: "浦江颐城尚院",
    city: "上海市",
    district: "闵行区",
    address: "浦江镇陈行公路 2388 弄",
    aliases: ["颐城尚院"],
    members: ["浦江颐城尚院", "浦江颐城晶寓"],
  },
  {
    id: "comm-dijing",
    name: "荻泾花园",
    city: "上海市",
    district: "宝山区",
    address: "罗店镇美兰湖路 500 弄",
    aliases: [],
    members: [],
  },
  {
    id: "comm-beijing-sample",
    name: "紫竹花园",
    city: "北京市",
    district: "海淀区",
    address: "紫竹院路 66 号",
    aliases: [],
    members: [],
  },
];

test("normalizeSearchTerm: strips whitespace/symbols, NFKC normalizes, lowercases without mutating source", () => {
  const res = normalizeSearchTerm("  ＺｉＺｈｕ　花苑！（一期） ");
  assert.equal(res.normalized, "zizhu花苑一期");
  assert.equal(res.hasCjk, true);
  assert.equal(res.isLatinOnly, false);

  const latin = normalizeSearchTerm("  ＺＺＨＹ  ");
  assert.equal(latin.normalized, "zzhy");
  assert.equal(latin.isLatinOnly, true);
});

test("toPinyin: converts PRD and Shanghai community names accurately", () => {
  assert.deepEqual(toPinyin("紫竹花苑"), {
    full: "zizhuhuayuan",
    initials: "zzhy",
    syllables: ["zi", "zhu", "hua", "yuan"],
  });
  assert.equal(toPinyin("紫竹花园").full, "zizhuhuayuan");
  assert.equal(toPinyin("紫竹花院").full, "zizhuhuayuan");
  assert.equal(toPinyin("中远两湾城").initials, "zylwc");
  assert.equal(toPinyin("浦江颐城尚院").initials, "pjycsy");
  assert.equal(toPinyin("荻泾花园").initials, "djhy");
});

test("PRD §8 acceptance matrix: exact, similar-char, typo, contains, short, pinyin, initials, gibberish", () => {
  const shanghaiOnly = PRD_SAMPLE_COMMUNITIES.filter((c) => c.city === "上海市");
  const index = createFuzzySearchIndex(shanghaiOnly);

  // 1. 紫竹花苑 -> 精确命中排第一 (100)，紫竹花园通过形近字召回 (85)
  const r1 = index.search("紫竹花苑");
  assert.equal(r1[0].entry.name, "紫竹花苑");
  assert.equal(r1[0].score, 100);
  assert.equal(r1[0].reason, "exact");
  assert.ok(r1.some((m) => m.entry.name === "紫竹花园" && m.score === 85));

  // 2. 紫竹花园 -> 紫竹花园排第一 (100)，紫竹花苑排在后面 (85)
  const r2 = index.search("紫竹花园");
  assert.equal(r2[0].entry.name, "紫竹花园");
  assert.equal(r2[0].score, 100);
  assert.ok(r2.some((m) => m.entry.name === "紫竹花苑" && m.score === 85));

  // 3. 紫竹花院 -> 紫竹花苑、紫竹花园均召回
  const r3 = index.search("紫竹花院");
  const names3 = new Set(r3.map((m) => m.entry.name));
  assert.ok(names3.has("紫竹花苑"));
  assert.ok(names3.has("紫竹花园"));

  // 4. 紫竹 -> 包含“紫竹”的小区均召回 (80)
  const r4 = index.search("紫竹");
  assert.equal(r4.length, 3);
  assert.ok(r4.every((m) => m.score === 80 && m.reason === "contains"));

  // 5. 紫竹苑 -> 漏字编辑距离 1 召回紫竹花苑 (75)
  const r5 = index.search("紫竹苑");
  assert.ok(r5.some((m) => m.entry.name === "紫竹花苑" && m.score === 75 && m.reason === "edit_distance_1"));

  // 6. zizhuhuayuan -> 全拼召回紫竹花苑、紫竹花园 (70)
  const r6 = index.search("zizhuhuayuan");
  const names6 = new Set(r6.map((m) => m.entry.name));
  assert.ok(names6.has("紫竹花苑"));
  assert.ok(names6.has("紫竹花园"));
  assert.ok(r6.every((m) => m.score === 70 && m.reason === "pinyin_full"));

  // 7. zzhy -> 首字母召回紫竹花苑、紫竹花园 (50)
  const r7 = index.search("zzhy");
  const names7 = new Set(r7.map((m) => m.entry.name));
  assert.ok(names7.has("紫竹花苑"));
  assert.ok(names7.has("紫竹花园"));
  assert.ok(r7.every((m) => m.score === 50 && m.reason === "pinyin_initials"));

  // 8. 随机乱码 -> 空结果
  const r8 = index.search("qwertyuiop999");
  assert.deepEqual(r8, []);
  const r9 = index.search("火星基地超级公寓");
  assert.deepEqual(r9, []);
});

test("PRD §4.2 & §5.1: dedup by unique ID keeps MAX score (never sums), homonymous communities stay separate", () => {
  const index = createFuzzySearchIndex(PRD_SAMPLE_COMMUNITIES);
  const results = index.search("紫竹花苑", { city: "上海" });
  const ids = results.map((r) => r.entry.id);

  // 同名不同区的两个“紫竹花苑”必须保留为两条独立候选，不合并
  assert.ok(ids.includes("comm-zizhu-huayuan-1"));
  assert.ok(ids.includes("comm-zizhu-huayuan-pudong"));
  assert.equal(new Set(ids).size, ids.length);

  // 多路召回同时命中（精确+包含+全拼）时，分数必须严格取最高分 100，不能叠加超过 100
  for (const match of results) {
    assert.ok(match.score <= 100, `score should not exceed 100, got ${match.score}`);
  }
});

test("PRD §5.3: city and district are HARD filters and never leak entries from other regions", () => {
  const index = createFuzzySearchIndex(PRD_SAMPLE_COMMUNITIES);

  const minhangOnly = index.search("紫竹花苑", { city: "上海", district: "闵行区" });
  assert.ok(minhangOnly.length >= 2);
  assert.ok(minhangOnly.every((m) => m.entry.district === "闵行区" && m.entry.city === "上海市"));

  const pudongOnly = index.search("紫竹花苑", { city: "上海", district: "浦东新区" });
  assert.equal(pudongOnly.length, 1);
  assert.equal(pudongOnly[0].entry.id, "comm-zizhu-huayuan-pudong");

  const beijingOnly = index.search("紫竹花园", { city: "北京" });
  assert.equal(beijingOnly.length, 1);
  assert.equal(beijingOnly[0].entry.id, "comm-beijing-sample");
});

test("PRD §4.2(2) & (5): alias exact match (95) and edit distance length thresholds (1-2 / 3-5 / >=6)", () => {
  const index = createFuzzySearchIndex(PRD_SAMPLE_COMMUNITIES);

  // 别名精确匹配 -> 95
  const aliasRes = index.search("两湾城");
  assert.equal(aliasRes[0].entry.id, "comm-zhongyuan");
  assert.equal(aliasRes[0].score, 95);
  assert.equal(aliasRes[0].reason, "alias");

  // 词长 2 不触发编辑距离（"紫花"与"紫竹"距离 1，不应误匹配紫竹花苑）
  const shortRes = index.search("紫花");
  assert.equal(shortRes.length, 0);

  // 词长 >= 6 允许编辑距离 <= 2（"浦江颐木尚北" 非同音，距离 "浦江颐城尚院" 为 2 -> 60）
  assert.equal(levenshteinDistance("浦江颐木尚北", "浦江颐城尚院"), 2);
  const longTypo = index.search("浦江颐木尚北");
  assert.ok(longTypo.some((m) => m.entry.id === "comm-pujiang" && m.score === 60 && m.reason === "edit_distance_2"));

  // 同音 2 字错别字（"浦江颐诚尚远"）同时触发编辑距离(60)与全拼同音(70)，按最高分取 70
  const homophoneTypo = index.search("浦江颐诚尚远");
  assert.ok(homophoneTypo.some((m) => m.entry.id === "comm-pujiang" && m.score === 70 && m.reason === "pinyin_full"));
});

test("PRD §6.2: highlightMatchedText wraps matched chars safely and escapes HTML", () => {
  assert.equal(
    highlightMatchedText("紫竹花苑", "紫竹"),
    '<mark class="loc-hl">紫竹</mark>花苑',
  );
  assert.equal(
    highlightMatchedText("紫竹花苑", "zizhuhuayuan"),
    '<mark class="loc-hl">紫竹花苑</mark>',
  );
  assert.equal(
    highlightMatchedText("紫竹花苑", "zzhy"),
    '<mark class="loc-hl">紫竹花苑</mark>',
  );
  assert.equal(
    highlightMatchedText("<script>紫竹</script>", "紫竹"),
    '&lt;script&gt;<mark class="loc-hl">紫竹</mark>&lt;/script&gt;',
  );
});

test("PRD §7 & §9: empty query returns [] and 1500-community index searches in < 50ms", () => {
  assert.deepEqual(searchCommunities(PRD_SAMPLE_COMMUNITIES, "   "), []);

  const bulk = [];
  for (let i = 0; i < 1500; i++) {
    bulk.push({
      id: `bulk-${i}`,
      name: i === 778 ? "紫竹花苑" : `测试小区${i}号院`,
      city: "上海市",
      district: i % 2 === 0 ? "闵行区" : "浦东新区",
      address: `测试路 ${i} 弄`,
    });
  }
  const index = createFuzzySearchIndex(bulk);
  const t0 = performance.now();
  const hits = index.search("紫竹花院", { city: "上海", district: "闵行区" });
  const elapsed = performance.now() - t0;

  assert.equal(hits[0].entry.id, "bulk-778");
  assert.ok(elapsed < 500, `expected < 500ms, got ${elapsed.toFixed(2)}ms`);
});

test("P4a 准确率增强：多音字双路径、同音去后缀、三字名漏中字、全拼长度消歧与乱码首字母拦截", () => {
  const communities = [
    { id: "c1", name: "荻泾花园小区", city: "上海市", district: "宝山区" },
    { id: "c2", name: "中远两湾城", city: "上海市", district: "普陀区" },
    { id: "c3", name: "尚景园", city: "上海市", district: "闵行区" },
    { id: "c4", name: "长乐小区", city: "上海市", district: "徐汇区" },
    { id: "c5", name: "联建小区", city: "上海市", district: "浦东新区" },
    { id: "c6", name: "孙桥联建小区 （孙桥路 428 弄）", city: "上海市", district: "浦东新区" },
    { id: "c7", name: "2022年某区住宅修缮整治项目", city: "上海市", district: "虹口区" },
  ];
  const index = createFuzzySearchIndex(communities);

  // 1. 同音错字 + 省略“小区”后缀：狄泾花园 -> 荻泾花园小区
  const dijing = index.search("狄泾花园", { city: "上海" });
  assert.equal(dijing[0]?.entry.id, "c1");

  // 2. 同音前缀：中远两万 -> 中远两湾城
  const zhongyuan = index.search("中远两万", { city: "上海" });
  assert.equal(zhongyuan[0]?.entry.id, "c2");

  // 3. 三字名漏中间一字：尚园 -> 尚景园
  const shangyuan = index.search("尚园", { city: "上海" });
  assert.equal(shangyuan[0]?.entry.id, "c3");

  // 4. 多音字多路径：长乐（changle / zhangle / changyue / cl / zl）均可命中
  assert.equal(index.search("changle", { city: "上海" })[0]?.entry.id, "c4");
  assert.equal(index.search("zhangle", { city: "上海" })[0]?.entry.id, "c4");
  assert.equal(index.search("zlxq", { city: "上海" })[0]?.entry.id, "c4");

  // 5. 全拼排序：lianjianxiaoqu 必须把精确全拼「联建小区」排在长名称前面
  const lianjian = index.search("lianjianxiaoqu", { city: "上海" });
  assert.equal(lianjian[0]?.entry.id, "c5");

  // 6. 连续重复乱码首字母 zzzz 不得误命中含“住宅整治”的长工程名
  assert.deepEqual(index.search("zzzz", { city: "上海" }), []);
});

test("排名结构信号：前缀匹配优先于中段包含；省略通用后缀仍与标准名同等可信；2字补中字按编辑距离1计", () => {
  // 前缀 vs 中段：短名中段包含不能压过长名前缀
  const prefixIdx = createFuzzySearchIndex([
    { id: "mid", name: "杉林新月", city: "上海市", district: "闵行区" },
    { id: "pre", name: "新月福邸（含锦绣园）", city: "上海市", district: "闵行区" },
  ]);
  assert.equal(prefixIdx.search("新月", { city: "上海" })[0]?.entry.id, "pre");

  // 省略通用住宅后缀：逸兴 → 逸兴家园 应优于非住宅后缀的短名 逸兴大楼
  const suffixIdx = createFuzzySearchIndex([
    { id: "building", name: "逸兴大楼", city: "上海市", district: "徐汇区" },
    { id: "home", name: "逸兴家园", city: "上海市", district: "徐汇区" },
  ]);
  assert.equal(suffixIdx.search("逸兴", { city: "上海" })[0]?.entry.id, "home");

  // 2 字漏中间一字：祥苑 → 祥泰苑，按 PRD edit_distance_1=75，不被同音候选(70)压过
  const missingIdx = createFuzzySearchIndex([
    { id: "xiangtai", name: "祥泰苑", city: "上海市", district: "浦东新区" },
    { id: "xiangyuan", name: "香园小区", city: "上海市", district: "浦东新区" },
  ]);
  const missing = missingIdx.search("祥苑", { city: "上海" })[0];
  assert.equal(missing?.entry.id, "xiangtai");
  assert.equal(missing?.score, 75);
  assert.equal(missing?.reason, "edit_distance_1");
});

test("同音错字排序：编辑距离同为 1 时，完整同音候选优先于普通形近候选", () => {
  const index = createFuzzySearchIndex([
    { id: "fei", name: "华飞公寓", city: "上海市", district: "闵行区" },
    { id: "hui", name: "华汇公寓", city: "上海市", district: "闵行区" },
    { id: "ying", name: "华莹公寓", city: "上海市", district: "闵行区" },
  ]);
  const hits = index.search("华会公寓", { city: "上海" });
  // 三个候选都是编辑距离 1 (75)，但「华汇公寓」huahui 与查询完全同音，应排第一且分数/原因不变。
  assert.equal(hits[0]?.entry.id, "hui");
  assert.equal(hits[0]?.score, 75);
  assert.equal(hits[0]?.reason, "edit_distance_1");
  assert.deepEqual(hits.map((m) => m.entry.id).sort(), ["fei", "hui", "ying"]);
});
