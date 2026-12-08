/**
 * 坐标转换的兜底行为：SDK 转换不可用时，绝不能把 WGS-84 当 GCJ-02 用。
 * Node 里没有 window，测试前把 window 指向 globalThis（只需要 setTimeout）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { toAmapPosition } from "./community-service.ts";
import { wgs84ToGcj02 } from "../ui/map/gcj02.ts";

globalThis.window = globalThis;

const SAMPLE = { lng: 121.4737, lat: 31.2304, accuracy: 20 };

test("默认走纯本地 wgs84ToGcj02，0 次调用 SDK convertFrom", async () => {
  let convertCalls = 0;
  const namespace = {
    convertFrom() {
      convertCalls += 1;
    },
  };
  const [lng, lat] = await toAmapPosition(namespace, SAMPLE);
  assert.equal(convertCalls, 0);
  assert.deepEqual([lng, lat], wgs84ToGcj02(SAMPLE.lng, SAMPLE.lat));
  assert.notEqual(lng, SAMPLE.lng);
});

test("显式开启 useNetworkConvert 时使用 SDK 的结果", async () => {
  const namespace = {
    convertFrom(position, type, callback) {
      assert.deepEqual(position, [SAMPLE.lng, SAMPLE.lat]);
      assert.equal(type, "gps");
      callback("complete", { locations: [{ lng: 121.9, lat: 31.9 }] });
    },
  };
  assert.deepEqual(await toAmapPosition(namespace, SAMPLE, { useNetworkConvert: true }), [121.9, 31.9]);
});

test("缺 convertFrom 时用本地换算兜底，而不是原样返回 WGS-84", async () => {
  const [lng, lat] = await toAmapPosition({}, SAMPLE, { useNetworkConvert: true });
  assert.deepEqual([lng, lat], wgs84ToGcj02(SAMPLE.lng, SAMPLE.lat));
  // 关键断言：没有被原样返回（否则在上海会偏约 500 米）
  assert.notEqual(lng, SAMPLE.lng);
});

test("SDK 转换失败时回退本地换算，不抛错", async () => {
  const namespace = { convertFrom: (position, type, callback) => callback("error", {}) };
  const [lng, lat] = await toAmapPosition(namespace, SAMPLE, { useNetworkConvert: true });
  assert.deepEqual([lng, lat], wgs84ToGcj02(SAMPLE.lng, SAMPLE.lat));
});

test("SDK 返回非法坐标时也回退本地换算", async () => {
  const namespace = {
    convertFrom: (position, type, callback) => callback("complete", { locations: [{ lng: Number.NaN, lat: 31 }] }),
  };
  const [lng] = await toAmapPosition(namespace, SAMPLE, { useNetworkConvert: true });
  assert.equal(lng, wgs84ToGcj02(SAMPLE.lng, SAMPLE.lat)[0]);
});
