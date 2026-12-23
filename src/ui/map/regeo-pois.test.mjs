import assert from "node:assert/strict";
import test from "node:test";
import {
  degradedLocalFallback,
  hitsFromRegeocode,
  needsFallbackPlaceSearch,
} from "./regeo-pois.ts";
import { resolvePlace } from "./reverse.ts";

const CENTER = [121.4737, 31.2304];

test("AOI 为住宅且 regeocode.pois 含同名带坐标住宅 POI：0 次 PlaceSearch 即可判定 area", () => {
  const regeo = {
    formattedAddress: "上海市普陀区中潭路99弄",
    addressComponent: { city: "上海市", district: "普陀区" },
    aois: [{ name: "中远两湾城" }],
    pois: [
      { name: "全家便利店", distance: 20, type: "购物服务;便民商店", location: { lng: 121.4738, lat: 31.2304 } },
      { name: "中远两湾城(南门)", distance: 45, type: "商务住宅;住宅区;住宅小区", location: { lng: 121.474, lat: 31.2305 } },
    ],
  };
  const hits = hitsFromRegeocode(regeo, CENTER);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "中远两湾城");
  assert.ok(Number.isFinite(hits[0].lng) && Number.isFinite(hits[0].lat));
  assert.equal(needsFallbackPlaceSearch(regeo, hits), false);

  const place = resolvePlace(regeo, hits.map((h) => ({ name: h.name, distance: h.distance ?? 999, type: h.type })));
  assert.equal(place?.communityName, "中远两湾城");
  assert.equal(place?.precision, "area");
});

test("数字编码住宅类型 POI（120302）不再被丢弃：可参与命中、距离与 PlaceSearch 判断", () => {
  const regeo = {
    formattedAddress: "上海市普陀区中潭路99弄",
    addressComponent: { city: "上海市", district: "普陀区" },
    aois: [{ name: "中远两湾城" }],
    pois: [
      { name: "中远两湾城", distance: 45, type: "120302", location: { lng: 121.4738, lat: 31.2304 } },
    ],
  };
  const hits = hitsFromRegeocode(regeo, CENTER);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "中远两湾城");
  assert.equal(needsFallbackPlaceSearch(regeo, hits), false);
});

test("AOI 为商场且 regeocode.pois 全是商铺时：必须触发 PlaceSearch 回退，绝不误认商场", () => {
  const regeo = {
    formattedAddress: "上海市普陀区中山北路3300号",
    addressComponent: { city: "上海市", district: "普陀区" },
    aois: [{ name: "上海环球港" }],
    pois: [
      { name: "星巴克(环球港店)", distance: 30, type: "餐饮服务;咖啡厅", location: { lng: 121.412, lat: 31.233 } },
    ],
  };
  const hits = hitsFromRegeocode(regeo, [121.412, 31.233]);
  assert.equal(hits.length, 0);
  assert.equal(needsFallbackPlaceSearch(regeo, hits), true);
});

test("AOI 为商场但 regeocode.pois 已含 150m 内真实住宅小区：0 次 PlaceSearch 也能挡掉商场并采用住宅", () => {
  const center = [121.412, 31.233];
  const regeo = {
    formattedAddress: "上海市普陀区中山北路3300号",
    addressComponent: { city: "上海市", district: "普陀区" },
    aois: [{ name: "上海环球港" }],
    pois: [
      { name: "凯旋华庭", distance: 140, type: "商务住宅;住宅区;住宅小区", location: { lng: 121.4132, lat: 31.2335 } },
    ],
  };
  const hits = hitsFromRegeocode(regeo, center);
  assert.equal(hits.length, 1);
  assert.equal(needsFallbackPlaceSearch(regeo, hits), false);

  const place = resolvePlace(regeo, hits.map((h) => ({ name: h.name, distance: h.distance ?? 999, type: h.type })));
  assert.equal(place?.communityName, "凯旋华庭");
  assert.equal(place?.precision, "nearby");
});

test("复合 AOI（小区名+门牌）与同名住宅 POI：0 次 PlaceSearch 且判为 area", () => {
  const center = [121.497, 31.211];
  const regeo = {
    formattedAddress: "上海市浦东新区南码头路240弄",
    addressComponent: { city: "上海市", district: "浦东新区" },
    aois: [{ name: "银河小区南码头路240弄" }],
    pois: [{
      name: "银河小区南码头路240弄",
      distance: 40,
      type: "商务住宅;住宅区;住宅小区",
      location: { lng: 121.4971, lat: 31.2111 },
    }],
  };
  const hits = hitsFromRegeocode(regeo, center);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "银河小区南码头路240弄");
  assert.equal(needsFallbackPlaceSearch(regeo, hits), false);

  const place = resolvePlace(regeo, hits.map((h) => ({ name: h.name, distance: h.distance ?? 999, type: h.type })));
  assert.equal(place?.communityName, "银河小区南码头路240弄");
  assert.equal(place?.precision, "area");
});

test("多个 AOI 中第二个与住宅 POI 同名：0 次 PlaceSearch 且判为 area", () => {
  const center = [121.53, 31.32];
  const regeo = {
    formattedAddress: "上海市杨浦区长海二村",
    addressComponent: { city: "上海市", district: "杨浦区" },
    aois: [{ name: "长海一村" }, { name: "长海二村" }],
    pois: [{
      name: "长海二村",
      distance: 90,
      type: "商务住宅;住宅区;住宅小区",
      location: { lng: 121.5304, lat: 31.3202 },
    }],
  };
  const hits = hitsFromRegeocode(regeo, center);
  assert.equal(hits[0]?.name, "长海二村");
  assert.equal(needsFallbackPlaceSearch(regeo, hits), false);

  const place = resolvePlace(regeo, hits.map((h) => ({ name: h.name, distance: h.distance ?? 999, type: h.type })));
  assert.equal(place?.communityName, "长海二村");
  assert.equal(place?.precision, "area");
});

test("网格缓存重算距离：准星同格内移动 70m 后，按缓存的 poi.location 重算新距离", () => {
  const regeo = {
    formattedAddress: "上海市闵行区东川路800弄",
    addressComponent: { city: "上海市", district: "闵行区" },
    pois: [
      { name: "紫竹花苑", type: "商务住宅;住宅区;住宅小区", location: { lng: 121.45, lat: 31.02 } },
    ],
  };
  const nearHits = hitsFromRegeocode(regeo, [121.45, 31.02]);
  const movedHits = hitsFromRegeocode(regeo, [121.4507, 31.02]);
  assert.equal(nearHits[0].distance, 0);
  assert.ok((movedHits[0].distance ?? 0) >= 60 && (movedHits[0].distance ?? 0) <= 75);
});

test("降级命名硬门禁：<=100m 直接展示、100-200m 标附近小区、>200m 严格返回 null 不自动填名", () => {
  const near = degradedLocalFallback([{
    recordId: "SH001",
    communityName: "松庭里",
    district: "普陀区",
    distanceMeters: 65,
    kind: "entity",
    confidence: "verified",
  }]);
  assert.equal(near?.displayTitle, "松庭里");
  assert.match(near?.sourceLabel ?? "", /本地资料库（距你 70 米）/u);

  const edge = degradedLocalFallback([{
    recordId: "SH002",
    communityName: "青溪苑",
    district: "普陀区",
    distanceMeters: 165,
    kind: "entity",
    confidence: "verified",
  }]);
  assert.equal(edge?.displayTitle, "附近小区：青溪苑");
  assert.match(edge?.sourceLabel ?? "", /本地资料库（距你 170 米）/u);

  const tooFar = degradedLocalFallback([{
    recordId: "SH003",
    communityName: "隔壁问题小区",
    district: "普陀区",
    distanceMeters: 205,
    kind: "entity",
    confidence: "verified",
  }]);
  assert.equal(tooFar, null);
});
