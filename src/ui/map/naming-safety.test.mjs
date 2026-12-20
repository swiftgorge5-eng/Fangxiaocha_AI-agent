import test from "node:test";
import assert from "node:assert/strict";
import {
  isAdministrativeOrGenericName,
  isResidentialPoi,
  looksResidential,
  resolvePlace,
  sameCommunity,
} from "./reverse.ts";

test("政府/通用工程名不能当住宅 AOI", () => {
  assert.equal(looksResidential("上海市浦东新区人民政府"), false);
  assert.equal(looksResidential("美丽家园"), false);
  assert.equal(looksResidential("梅陇镇高兴花园二-四街坊“美丽家园”综合修缮项目"), false);
  assert.equal(looksResidential("上海市宝山区吴淞中心医院停车场"), false);
  assert.equal(looksResidential("浦江颐城尚院"), true);
  assert.equal(looksResidential("灵广大厦"), false);
});

test("通用词不能靠 includes 把不同主体并成一个", () => {
  assert.equal(sameCommunity("美丽家园", "梅陇镇高兴花园二-四街坊“美丽家园”综合修缮项目"), false);
  assert.equal(sameCommunity("小区", "华观小区"), false);
  assert.equal(sameCommunity("上海市浦东新区人民政府", "育新1、4号"), false);
  assert.equal(sameCommunity("浦江", "浦江颐城"), false);
  assert.equal(sameCommunity("浦江颐城尚院", "浦江颐城尚院"), true);
  assert.equal(sameCommunity("呼玛三村", "呼玛三村北块"), true);
});

test("regeo POI 过滤：政府/商场/酒店/幼儿园不是住宅点", () => {
  assert.equal(isResidentialPoi({ name: "上海市浦东新区人民政府", distance: 10 }), false);
  assert.equal(isResidentialPoi({ name: "美丽家园", distance: 10 }), false);
  assert.equal(isResidentialPoi({ name: "如家商旅酒店(上海长风公园店)", distance: 10 }), false);
  assert.equal(isResidentialPoi({ name: "月浦四村幼儿园", distance: 10 }), false);
  assert.equal(isResidentialPoi({ name: "浦江颐城尚院", distance: 10 }), true);
});

test("resolvePlace：政府/通用工程 AOI 不得成为小区名", () => {
  const government = resolvePlace({
    formattedAddress: "上海市浦东新区世纪大道2001号",
    addressComponent: { city: "上海市", district: "浦东新区" },
    aois: [{ name: "上海市浦东新区人民政府" }],
    pois: [],
  });
  assert.equal(government?.communityName, "");
  assert.equal(government?.precision, "address");

  const generic = resolvePlace({
    formattedAddress: "上海市闵行区梅陇镇",
    addressComponent: { city: "上海市", district: "闵行区" },
    aois: [{ name: "美丽家园" }],
    pois: [],
  });
  assert.equal(generic?.communityName, "");

  const bareSuffix = resolvePlace({
    formattedAddress: "上海市闵行区梅陇镇",
    addressComponent: { city: "上海市", district: "闵行区" },
    aois: [{ name: "小区" }],
    pois: [],
  });
  assert.equal(bareSuffix?.communityName, "");
  assert.equal(bareSuffix?.precision, "address");

  const mall = resolvePlace({
    formattedAddress: "上海市普陀区真北路818号",
    addressComponent: { city: "上海市", district: "普陀区" },
    aois: [{ name: "近铁城市广场" }],
    pois: [],
  });
  assert.equal(mall?.communityName, "");

  const residential = resolvePlace({
    formattedAddress: "上海市闵行区浦江镇",
    addressComponent: { city: "上海市", district: "闵行区" },
    aois: [{ name: "浦江颐城尚院" }],
    pois: [],
  });
  assert.equal(residential?.communityName, "浦江颐城尚院");

  const compound = resolvePlace({
    formattedAddress: "上海市浦东新区南码头路240弄",
    addressComponent: { city: "上海市", district: "浦东新区" },
    aois: [{ name: "银河小区南码头路240弄" }],
    pois: [],
  });
  assert.equal(compound?.communityName, "银河小区南码头路240弄");
  assert.equal(compound?.precision, "area");
});

test("isAdministrativeOrGenericName 识别政府/工程/通用名", () => {
  assert.equal(isAdministrativeOrGenericName("上海市浦东新区人民政府"), true);
  assert.equal(isAdministrativeOrGenericName("美丽家园"), true);
  assert.equal(isAdministrativeOrGenericName("虹口区2023年丰镇路55弄小区美丽家园工程"), true);
  assert.equal(isAdministrativeOrGenericName("浦江颐城尚院"), false);
});
