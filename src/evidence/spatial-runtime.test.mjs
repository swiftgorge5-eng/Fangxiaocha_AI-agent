/**
 * 空间索引的运行时就绪流程：懒加载、同步读取、就绪回调、失败降级。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  findNearbySync,
  getAnchorSync,
  onSpatialReady,
  primeSpatial,
  resetSpatialForTest,
  spatialSnapshot,
  spatialStatus,
} from "./spatial-runtime.ts";

const ARTIFACT = {
  schema: "community-coords/v1",
  crs: "GCJ-02",
  records: {
    SH016: {
      status: "resolved",
      name: "浦江颐城尚院",
      district: "闵行区",
      city: "上海市",
      anchors: [{ kind: "entity", confidence: "verified", lng: 121.5012, lat: 31.0881 }],
    },
  },
};

const QUERY = { lng: 121.5012, lat: 31.0881 };

function stubFetch(handler) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    return handler(url);
  };
  return {
    calls: () => calls,
    restore() {
      globalThis.fetch = original;
      resetSpatialForTest();
    },
  };
}

test("加载成功：快照可用、同步召回拿到记录、订阅者只回调一次", async () => {
  const stub = stubFetch(() => new Response(JSON.stringify(ARTIFACT), { status: 200 }));
  try {
    resetSpatialForTest();
    let notified = 0;
    onSpatialReady(() => { notified += 1; });

    // 未就绪时同步读是空数组，而不是抛错
    assert.deepEqual(findNearbySync(QUERY), []);
    assert.equal(spatialSnapshot(), null);
    assert.equal(spatialStatus(), "idle");

    const pending = primeSpatial();
    assert.equal(spatialStatus(), "loading");
    const index = await pending;
    assert.ok(index);
    assert.equal(spatialStatus(), "ready");
    assert.equal(notified, 1);

    const matches = findNearbySync(QUERY);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].recordId, "SH016");
    assert.equal(matches[0].communityName, "浦江颐城尚院");

    const direct = getAnchorSync("SH016");
    assert.ok(direct);
    assert.equal(direct.lng, 121.5012);
    assert.equal(getAnchorSync("SH9999"), null);
  } finally {
    stub.restore();
  }
});

test("重复调用 primeSpatial 只发起一次请求", async () => {
  const stub = stubFetch(() => new Response(JSON.stringify(ARTIFACT), { status: 200 }));
  try {
    resetSpatialForTest();
    const [first, second] = await Promise.all([primeSpatial(), primeSpatial()]);
    assert.equal(first, second);
    assert.equal(stub.calls(), 1);
  } finally {
    stub.restore();
  }
});

test("产物 404 时降级为 null，召回返回空数组，不抛错", async () => {
  const stub = stubFetch(() => new Response("missing", { status: 404 }));
  try {
    resetSpatialForTest();
    assert.equal(spatialStatus(), "idle");
    const pending = primeSpatial();
    assert.equal(spatialStatus(), "loading");
    assert.equal(await pending, null);
    assert.equal(spatialStatus(), "unavailable");
    assert.equal(spatialSnapshot(), null);
    assert.deepEqual(findNearbySync(QUERY), []);
  } finally {
    stub.restore();
  }
});

test("取消订阅后不再回调", async () => {
  const stub = stubFetch(() => new Response(JSON.stringify(ARTIFACT), { status: 200 }));
  try {
    resetSpatialForTest();
    let notified = 0;
    const off = onSpatialReady(() => { notified += 1; });
    off();
    await primeSpatial();
    assert.equal(notified, 0);
  } finally {
    stub.restore();
  }
});
