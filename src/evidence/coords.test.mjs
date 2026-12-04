import test from "node:test";
import assert from "node:assert/strict";
import {
  COORD_CRS,
  COORD_SCHEMA,
  loadCoords,
  parseCoordArtifact,
  resetCoordsCache,
} from "./coords.ts";

const ARTIFACT = {
  schema: COORD_SCHEMA,
  crs: COORD_CRS,
  generated_at: "2026-11-27T02:10:00+08:00",
  source: "amap-web-service",
  city_default: "上海市",
  records: {
    SH016: {
      status: "resolved",
      name: "浦江颐城尚院",
      district: "闵行区",
      city: "上海市",
      anchors: [
        { kind: "entity", confidence: "verified", lng: 121.5012, lat: 31.0881 },
        { kind: "entity", confidence: "matched", lng: 121.502, lat: 31.089 },
      ],
    },
    SH018: {
      status: "resolved",
      name: "浦海、海二小区联合项目",
      district: "浦东新区",
      city: "上海市",
      anchors: [
        { kind: "member", label: "浦海小区", confidence: "matched", lng: 121.52, lat: 31.24 },
      ],
    },
    SH1029: { status: "unresolved", reason: "POI_NO_MATCH" },
  },
};

function clone() {
  return JSON.parse(JSON.stringify(ARTIFACT));
}

function withRecords(mutate) {
  const value = clone();
  mutate(value);
  return value;
}

test("解析合法产物：覆盖统计与字段映射正确", () => {
  const { anchors, coverage } = parseCoordArtifact(ARTIFACT);
  assert.deepEqual(coverage, { records: 3, resolved: 2, anchors: 3 });
  assert.equal(anchors.length, 3);

  const first = anchors.find((item) => item.recordId === "SH016");
  assert.equal(first.communityName, "浦江颐城尚院");
  assert.equal(first.district, "闵行区");
  assert.equal(first.city, "上海市");
  assert.equal(first.kind, "entity");
  assert.equal(first.confidence, "verified");

  // member 锚点用自身 label，而不是记录名
  const member = anchors.find((item) => item.recordId === "SH018");
  assert.equal(member.communityName, "浦海小区");
  assert.equal(member.kind, "member");
});

test("member 锚点缺少 label 时退回记录名", () => {
  const value = withRecords((next) => {
    delete next.records.SH018.anchors[0].label;
  });
  const member = parseCoordArtifact(value).anchors.find((item) => item.recordId === "SH018");
  assert.equal(member.communityName, "浦海、海二小区联合项目");
});

test("schema 版本不对直接抛错", () => {
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.schema = "community-coords/v0"; })), /schema/);
  assert.throws(() => parseCoordArtifact({ records: {} }), /schema/);
});

test("坐标系不是 GCJ-02 直接抛错", () => {
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.crs = "WGS-84"; })), /crs/);
});

test("records 为空或缺失直接抛错", () => {
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records = {}; })), /records/);
  assert.throws(() => parseCoordArtifact(withRecords((next) => { delete next.records; })), /records/);
});

test("status 非法、resolved 却无 anchors 都抛错", () => {
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records.SH016.status = "ok"; })), /status/);
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records.SH016.anchors = []; })), /anchors/);
});

test("缺少 name / district 抛错（报告要拿来展示）", () => {
  assert.throws(() => parseCoordArtifact(withRecords((next) => { delete next.records.SH016.name; })), /name/);
  assert.throws(() => parseCoordArtifact(withRecords((next) => { delete next.records.SH016.district; })), /district/);
});

test("kind / confidence / 坐标越界都抛错", () => {
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records.SH016.anchors[0].kind = "residential"; })), /kind/);
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records.SH016.anchors[0].confidence = "low"; })), /confidence/);
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records.SH016.anchors[0].lng = 200; })), /lng/);
  assert.throws(() => parseCoordArtifact(withRecords((next) => { next.records.SH016.anchors[0].lat = "31"; })), /lat/);
});

test("unresolved 记录允许没有坐标，也不计入 anchors", () => {
  const { coverage } = parseCoordArtifact(ARTIFACT);
  assert.equal(coverage.resolved, 2);
  assert.ok(coverage.records > coverage.resolved);
});

function stubFetch(handler) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    return handler(url, calls);
  };
  return {
    calls: () => calls,
    restore() {
      globalThis.fetch = original;
      resetCoordsCache();
    },
  };
}

test("loadCoords：404 降级为 null，不抛", async () => {
  const stub = stubFetch(() => new Response("not found", { status: 404 }));
  try {
    assert.equal(await loadCoords({ url: "/coords-404.json" }), null);
  } finally {
    stub.restore();
  }
});

test("loadCoords：坏 JSON 与坏 schema 都降级为 null", async () => {
  const broken = stubFetch(() => new Response("{oops", { status: 200 }));
  try {
    assert.equal(await loadCoords({ url: "/coords-broken.json" }), null);
  } finally {
    broken.restore();
  }

  const wrongSchema = stubFetch(() => new Response(JSON.stringify({ schema: "x" }), { status: 200 }));
  try {
    assert.equal(await loadCoords({ url: "/coords-schema.json" }), null);
  } finally {
    wrongSchema.restore();
  }
});

test("loadCoords：成功后建立索引，且同一地址只 fetch 一次", async () => {
  const stub = stubFetch(() => new Response(JSON.stringify(ARTIFACT), { status: 200 }));
  try {
    resetCoordsCache();
    const first = await loadCoords({ url: "/coords-ok.json" });
    const second = await loadCoords({ url: "/coords-ok.json" });
    assert.ok(first);
    assert.equal(first.size, 3);
    assert.equal(second, first, "应当返回同一个 memoized 结果");
    assert.equal(stub.calls(), 1);
  } finally {
    stub.restore();
  }
});

test("loadCoords：换地址会重新拉取；resetCoordsCache 后也会重新拉取", async () => {
  const stub = stubFetch(() => new Response(JSON.stringify(ARTIFACT), { status: 200 }));
  try {
    resetCoordsCache();
    await loadCoords({ url: "/a.json" });
    await loadCoords({ url: "/b.json" });
    assert.equal(stub.calls(), 2);
    resetCoordsCache();
    await loadCoords({ url: "/a.json" });
    assert.equal(stub.calls(), 3);
  } finally {
    stub.restore();
  }
});

test("loadCoords：注入 fetchImpl 时不使用模块级缓存（便于单测隔离）", async () => {
  resetCoordsCache();
  let calls = 0;
  const impl = async () => {
    calls += 1;
    return new Response(JSON.stringify(ARTIFACT), { status: 200 });
  };
  const first = await loadCoords({ url: "/injected.json", fetchImpl: impl });
  const second = await loadCoords({ url: "/injected.json", fetchImpl: impl });
  assert.equal(first.size, 3);
  assert.equal(second.size, 3);
  assert.equal(calls, 2);
});
