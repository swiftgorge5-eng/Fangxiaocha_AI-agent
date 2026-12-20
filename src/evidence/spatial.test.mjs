import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_RADIUS_M,
  EMPTY_SPATIAL_INDEX,
  HAVERSINE_R_M,
  createSpatialIndex,
  formatDistance,
  haversineMeters,
  isValidPoint,
} from "./spatial.ts";

/** 1 纬度约多少米（与实现里的地球半径保持一致，避免测试自带另一套常数） */
const M_PER_DEG = (HAVERSINE_R_M * Math.PI) / 180;
const BASE = { lng: 121.5012, lat: 31.0881 };

function northOf(base, meters) {
  return { lng: base.lng, lat: base.lat + meters / M_PER_DEG };
}

function eastOf(base, meters) {
  return { lng: base.lng + meters / (M_PER_DEG * Math.cos((base.lat * Math.PI) / 180)), lat: base.lat };
}

function anchor(overrides) {
  return {
    recordId: "SH016",
    communityName: "浦江颐城尚院",
    district: "闵行区",
    kind: "entity",
    confidence: "verified",
    ...BASE,
    ...overrides,
  };
}

test("haversine：0.01 度纬度约 1112 米", () => {
  const distance = haversineMeters(BASE, { lng: BASE.lng, lat: BASE.lat + 0.01 });
  assert.ok(distance > 1110 && distance < 1114, `实际 ${distance}`);
});

test("haversine：非法坐标返回 Infinity，不抛错", () => {
  assert.equal(haversineMeters({ lng: Number.NaN, lat: 31 }, BASE), Number.POSITIVE_INFINITY);
  assert.equal(haversineMeters(BASE, { lng: 200, lat: 31 }), Number.POSITIVE_INFINITY);
  assert.equal(haversineMeters(null, BASE), Number.POSITIVE_INFINITY);
  assert.equal(isValidPoint({ lng: 121, lat: 91 }), false);
});

test("半径边界：499.9 米召回，500.1 米不召回", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "IN", ...northOf(BASE, 499.9) }),
    anchor({ recordId: "OUT", ...northOf(BASE, 500.1) }),
  ]);
  const ids = index.findNearby(BASE).map((match) => match.recordId);
  assert.deepEqual(ids, ["IN"]);
});

test("经度方向的包围盒按纬度做 cos 修正，不误杀 480 米外的点", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "EAST-IN", ...eastOf(BASE, 480) }),
    anchor({ recordId: "EAST-OUT", ...eastOf(BASE, 520) }),
  ]);
  const ids = index.findNearby(BASE).map((match) => match.recordId);
  assert.deepEqual(ids, ["EAST-IN"]);
});

test("同一记录的多个锚点只返回最近的一个", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "SH018", kind: "member", communityName: "浦海小区", ...northOf(BASE, 120) }),
    anchor({ recordId: "SH018", kind: "member", communityName: "海二小区", ...northOf(BASE, 300) }),
  ]);
  assert.equal(index.size, 2);
  const matches = index.findNearby(BASE);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].communityName, "浦海小区");
  assert.ok(Math.abs(matches[0].distanceMeters - 120) < 0.5);
});

test("按距离升序并支持 limit", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "B", ...northOf(BASE, 300) }),
    anchor({ recordId: "A", ...northOf(BASE, 100) }),
    anchor({ recordId: "C", ...northOf(BASE, 200) }),
  ]);
  assert.deepEqual(index.findNearby({ ...BASE, limit: 2 }).map((m) => m.recordId), ["A", "C"]);
});

test("城市过滤：给了城市就只召回该城市，锚点缺 city 时不过滤", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "SH", city: "上海市", ...northOf(BASE, 100) }),
    anchor({ recordId: "BJ", city: "北京市", ...northOf(BASE, 120) }),
    anchor({ recordId: "NO-CITY", ...northOf(BASE, 140) }),
  ]);
  assert.deepEqual(index.findNearby({ ...BASE, city: "上海" }).map((m) => m.recordId).sort(), ["NO-CITY", "SH"]);
});

test("非法锚点在构建期就被剔除，不进 size", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "OK" }),
    anchor({ recordId: "BAD-KIND", kind: "residential" }),
    anchor({ recordId: "BAD-CONFIDENCE", confidence: "low" }),
    anchor({ recordId: "BAD-LAT", lat: Number.NaN }),
    anchor({ recordId: "" }),
  ]);
  assert.equal(index.size, 1);
});

test("查询点非法或索引为空时返回空数组", () => {
  const index = createSpatialIndex([anchor()]);
  assert.deepEqual(index.findNearby({ lng: Number.NaN, lat: 31 }), []);
  assert.deepEqual(EMPTY_SPATIAL_INDEX.findNearby(BASE), []);
  assert.equal(EMPTY_SPATIAL_INDEX.size, 0);
});

test("默认半径是 500 米", () => {
  assert.equal(DEFAULT_RADIUS_M, 500);
  const index = createSpatialIndex([anchor({ ...northOf(BASE, 480) })]);
  assert.equal(index.findNearby(BASE).length, 1);
});

test("距离文案：四档口径", () => {
  assert.equal(formatDistance(0), "10 米内");
  assert.equal(formatDistance(5), "10 米内");
  assert.equal(formatDistance(178.6), "180 米");
  assert.equal(formatDistance(995), "1.0 公里");
  assert.equal(formatDistance(1234), "1.2 公里");
  assert.equal(formatDistance(Number.NaN), "距离未知");
  assert.equal(formatDistance(-5), "距离未知");
});

test("getAnchor 按 recordId 取首选锚点：优先 entity > address > member，且 verified > matched", () => {
  const index = createSpatialIndex([
    anchor({ recordId: "SH018", kind: "member", confidence: "verified", lng: 121.52, lat: 31.24 }),
    anchor({ recordId: "SH018", kind: "entity", confidence: "matched", lng: 121.51, lat: 31.23 }),
    anchor({ recordId: "SH018", kind: "entity", confidence: "verified", lng: 121.50, lat: 31.22 }),
  ]);
  const hit = index.getAnchor("SH018");
  assert.ok(hit);
  assert.equal(hit.kind, "entity");
  assert.equal(hit.confidence, "verified");
  assert.equal(hit.lng, 121.50);
  assert.equal(index.getAnchor("NOT_EXIST"), null);
  assert.equal(EMPTY_SPATIAL_INDEX.getAnchor("SH018"), null);
});
