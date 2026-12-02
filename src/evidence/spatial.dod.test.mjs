/**
 * FR-2.3 的验收固化（Definition of Done）。
 *
 * 原始需求：即使某历史问题小区改名、或地图 POI 名称完全不同，
 * 只要用户选点落在它 500 米范围内，报告页就要能展示关联记录。
 *
 * 这里用「名称通道完全失效、只剩位置通道」的构造来验证：
 * 记录名与用户给的标签故意毫无关系，召回只能靠坐标。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { HAVERSINE_R_M, createSpatialIndex, formatDistance } from "./spatial.ts";

const M_PER_DEG = (HAVERSINE_R_M * Math.PI) / 180;

/** 知识库里那条「已改名」的历史记录 */
const RENAMED_RECORD = {
  recordId: "SH9001",
  communityName: "旧名小区A",
  district: "闵行区",
  kind: "entity",
  confidence: "verified",
  lng: 121.5012,
  lat: 31.0881,
  city: "上海市",
};

/** 用户在地图上看到、并作为标签填进去的新名字 */
const USER_LABEL = "梧桐新苑（地图上的新名）";

function northOf(base, meters, lng = base.lng) {
  return { lng, lat: base.lat + meters / M_PER_DEG };
}

const index = createSpatialIndex([RENAMED_RECORD]);

test("DoD：名称完全不同，选点在 180 米内仍按位置召回该记录", () => {
  // 前提：名称通道在这条用例里帮不上忙
  assert.notEqual(USER_LABEL, RENAMED_RECORD.communityName);
  assert.ok(!USER_LABEL.includes(RENAMED_RECORD.communityName));
  assert.ok(!RENAMED_RECORD.communityName.includes(USER_LABEL));

  const picked = northOf(RENAMED_RECORD, 180);
  const matches = index.findNearby({ ...picked, radiusM: 500 });

  assert.equal(matches.length, 1);
  assert.equal(matches[0].recordId, "SH9001");
  assert.equal(matches[0].communityName, "旧名小区A");
  assert.equal(matches[0].kind, "entity");
  assert.equal(matches[0].confidence, "verified");
  // 直线距离要能如实回显成「距当前选点 180 米」
  assert.ok(Math.abs(matches[0].distanceMeters - 180) < 0.5, `实际 ${matches[0].distanceMeters}`);
  assert.equal(formatDistance(matches[0].distanceMeters), "180 米");
});

test("DoD 反例：同样名称不匹配，但选点在 620 米外就不召回", () => {
  const picked = northOf(RENAMED_RECORD, 620);
  assert.deepEqual(index.findNearby({ ...picked, radiusM: 500 }), []);
});

test("DoD：联合项目成员点也能按位置召回，并保留锚点类型", () => {
  const jointRecord = {
    recordId: "SH9002",
    communityName: "浦海小区",
    district: "浦东新区",
    kind: "member",
    confidence: "matched",
    lng: 121.52,
    lat: 31.24,
    city: "上海市",
  };
  const jointIndex = createSpatialIndex([jointRecord]);
  const picked = northOf(jointRecord, 120);
  const [match] = jointIndex.findNearby({ ...picked, radiusM: 500 });
  assert.equal(match.recordId, "SH9002");
  assert.equal(match.kind, "member");
  assert.equal(match.confidence, "matched");
});

test("DoD：多个记录同时在 500 米内时按距离排序，最近的在最前", () => {
  const mixed = createSpatialIndex([
    { ...RENAMED_RECORD, recordId: "SH9004", communityName: "远处花园", ...northOf(RENAMED_RECORD, 420) },
    { ...RENAMED_RECORD, recordId: "SH9001", ...northOf(RENAMED_RECORD, 180) },
    { ...RENAMED_RECORD, recordId: "SH9003", communityName: "隔壁新苑", ...northOf(RENAMED_RECORD, 60) },
  ]);
  const ids = mixed.findNearby({ ...RENAMED_RECORD, radiusM: 500 }).map((match) => match.recordId);
  assert.deepEqual(ids, ["SH9003", "SH9001", "SH9004"]);
});
