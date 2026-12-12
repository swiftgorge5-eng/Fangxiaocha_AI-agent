import assert from "node:assert/strict";
import test from "node:test";
import {
  detectOutOfShanghaiCity,
  diagnoseEmptySearch,
  extractCoreCommunityQuery,
} from "./empty-search-guidance.ts";

test("跨城识别：覆盖显式外地城市与括号标注，豁免上海道路名及本地通用楼宇名", () => {
  // 显式跨城查询（含词首与“我/在/查/搜/找/看/问”等短引导词前缀）
  assert.equal(detectOutOfShanghaiCity("北京天通苑"), "北京");
  assert.equal(detectOutOfShanghaiCity("我在北京天通苑"), "北京");
  assert.equal(detectOutOfShanghaiCity("在北京天通苑"), "北京");
  assert.equal(detectOutOfShanghaiCity("查杭州滨江某小区"), "杭州");
  assert.equal(detectOutOfShanghaiCity("搜深圳南山花园"), "深圳");
  assert.equal(detectOutOfShanghaiCity("找广州珠江新城"), "广州");
  assert.equal(detectOutOfShanghaiCity("看武汉光谷某苑"), "武汉");
  assert.equal(detectOutOfShanghaiCity("问南京鼓楼某小区"), "南京");
  assert.equal(detectOutOfShanghaiCity("我在北京市朝阳区"), "北京");
  assert.equal(detectOutOfShanghaiCity("天通苑（北京）"), "北京");
  assert.equal(detectOutOfShanghaiCity("天通苑(北京市)"), "北京");
  assert.equal(detectOutOfShanghaiCity("北京市朝阳区"), "北京");
  assert.equal(detectOutOfShanghaiCity("深圳市南山花园"), "深圳");
  assert.equal(detectOutOfShanghaiCity("杭州滨江某小区"), "杭州");

  // 本地通用楼宇/住宅名（即使带短引导词前缀）不得判为跨城
  assert.equal(detectOutOfShanghaiCity("北京大厦"), null);
  assert.equal(detectOutOfShanghaiCity("我在北京大厦"), null);
  assert.equal(detectOutOfShanghaiCity("查南京大楼"), null);
  assert.equal(detectOutOfShanghaiCity("南京大楼"), null);
  assert.equal(detectOutOfShanghaiCity("武汉公寓"), null);
  assert.equal(detectOutOfShanghaiCity("找武汉公寓"), null);
  assert.equal(detectOutOfShanghaiCity("北京大厦B座"), null);
});

test("跨城识别豁免：保留上海城市名道路豁免，语境不明确时保守返回 null", () => {
  // 上海以城市命名的道路与水系豁免（含带短引导词前缀）
  assert.equal(detectOutOfShanghaiCity("南京西路"), null);
  assert.equal(detectOutOfShanghaiCity("南京西路108弄小区"), null);
  assert.equal(detectOutOfShanghaiCity("我在南京西路108弄小区"), null);
  assert.equal(detectOutOfShanghaiCity("北京东路"), null);
  assert.equal(detectOutOfShanghaiCity("北京东路大楼"), null);
  assert.equal(detectOutOfShanghaiCity("看北京东路大楼"), null);
  assert.equal(detectOutOfShanghaiCity("四川北路"), null);
  assert.equal(detectOutOfShanghaiCity("四川北路公寓"), null);
  assert.equal(detectOutOfShanghaiCity("重庆南路花园"), null);

  // 语境不明确（非引导词前缀或仅单城市词）或已含上海时保守返回 null
  assert.equal(detectOutOfShanghaiCity("静安北京公馆"), null);
  assert.equal(detectOutOfShanghaiCity("北京"), null);
  assert.equal(detectOutOfShanghaiCity("北京市场"), null);
  assert.equal(detectOutOfShanghaiCity("上海北京西路"), null);
});

test("诊断优先级：先判跨城查询，再判行政区筛选", () => {
  const diag = diagnoseEmptySearch({
    query: "北京天通苑",
    city: "上海",
    totalRecords: 42,
    district: "浦东新区",
    allDistrictCount: 2,
  });
  assert.equal(diag.kind, "other_city_in_query");
  assert.equal(diag.detectedCity, "北京");
});

test("核心小区名提取：支持阿拉伯数字期数、名称与数字间空格、号楼加室号后缀", () => {
  assert.equal(extractCoreCommunityQuery("仁恒河滨城3期"), "仁恒河滨城");
  assert.equal(extractCoreCommunityQuery("仁恒河滨城 3期"), "仁恒河滨城");
  assert.equal(extractCoreCommunityQuery("中远两湾城241号楼802室"), "中远两湾城");
  assert.equal(extractCoreCommunityQuery("中远两湾城 241号楼 802室"), "中远两湾城");
  assert.equal(extractCoreCommunityQuery("浦江颐城尚院（三期）12栋"), "浦江颐城尚院");

  const suggested = diagnoseEmptySearch({
    query: "仁恒河滨城 3期",
    city: "上海",
    totalRecords: 42,
    countCoreMatches: (core) => (core === "仁恒河滨城" ? 2 : 0),
  });
  assert.equal(suggested.kind, "core_term_suggestion");
  assert.equal(suggested.suggestedQuery, "仁恒河滨城");
  assert.equal(suggested.suggestedCount, 2);

  // 核心词在库内无命中时回退到未收录提示
  const fallback = diagnoseEmptySearch({
    query: "未知花园 3期",
    city: "上海",
    totalRecords: 42,
    countCoreMatches: () => 0,
  });
  assert.equal(fallback.kind, "shanghai_unrecorded");
});

test("去硬编码：totalRecords 与 city 由调用方决定；缺失条数时跨城/未收录无数字，区域筛选保留 allDistrictCount", () => {
  const with42 = diagnoseEmptySearch({
    query: "某未收录小区",
    city: "上海",
    totalRecords: 42,
  });
  assert.equal(with42.kind, "shanghai_unrecorded");
  const fullText42 = `${with42.title}\n${with42.explanation}\n${with42.scopeNotice}`;
  assert.match(fullText42, /42 条/u);
  assert.doesNotMatch(fullText42, /1057/u);
  assert.ok(!fullText42.includes("补充所在城市"));
  assert.match(with42.scopeNotice, /不等于房源没有风险/u);

  const customCity = diagnoseEmptySearch({
    query: "某未收录小区",
    city: "杭州",
    totalRecords: 18,
    district: "西湖区",
    allDistrictCount: 3,
  });
  assert.equal(customCity.kind, "district_filtered");
  assert.match(customCity.explanation, /杭州市其他行政区共找到 3 个/u);
  assert.doesNotMatch(`${customCity.explanation}\n${customCity.scopeNotice}`, /上海|1057/u);

  // 缺失有效 totalRecords 时：shanghai_unrecorded 与 other_city_in_query 整段不出现数字
  const missingTotal = diagnoseEmptySearch({
    query: "某未收录小区",
    city: "上海",
    totalRecords: undefined,
  });
  const missingText = `${missingTotal.title}\n${missingTotal.explanation}\n${missingTotal.scopeNotice}`;
  assert.doesNotMatch(missingText, /\d/u);

  const missingTotalCrossCity = diagnoseEmptySearch({
    query: "北京天通苑",
    city: "上海",
    totalRecords: 0,
  });
  const crossCityText = `${missingTotalCrossCity.title}\n${missingTotalCrossCity.explanation}\n${missingTotalCrossCity.scopeNotice}`;
  assert.doesNotMatch(crossCityText, /\d/u);

  // district_filtered 仍保留 allDistrictCount，仅 scopeNotice 不出现总条数数字
  const missingTotalDistrict = diagnoseEmptySearch({
    query: "某未收录小区",
    city: "上海",
    totalRecords: 0,
    district: "浦东新区",
    allDistrictCount: 5,
  });
  assert.equal(missingTotalDistrict.kind, "district_filtered");
  assert.match(missingTotalDistrict.explanation, /5 个/u);
  assert.doesNotMatch(missingTotalDistrict.scopeNotice, /\d/u);
});

test("边界健壮性：空查询与超长查询不抛错", () => {
  assert.doesNotThrow(() => {
    assert.equal(detectOutOfShanghaiCity(""), null);
    assert.equal(detectOutOfShanghaiCity("   "), null);
    assert.equal(extractCoreCommunityQuery(""), null);
    const emptyDiag = diagnoseEmptySearch({ query: "  ", city: "上海", totalRecords: 42 });
    assert.equal(emptyDiag.kind, "shanghai_unrecorded");
  });

  const longPlain = "中".repeat(20_000);
  const longNoise = "中远两湾城" + " 241号楼802室".repeat(2_000);
  assert.doesNotThrow(() => {
    assert.equal(detectOutOfShanghaiCity(longPlain), null);
    assert.equal(typeof extractCoreCommunityQuery(longPlain), "object"); // null
    const longDiag = diagnoseEmptySearch({
      query: longNoise,
      city: "上海",
      totalRecords: 42,
      countCoreMatches: () => 0,
    });
    assert.equal(longDiag.kind, "shanghai_unrecorded");
  });
});
