import test from "node:test";
import assert from "node:assert/strict";
import { ResolveCache } from "./resolve-cache.ts";

const BASE = { lng: 121.5, lat: 31.2 };

function clock(start = 0) {
  let value = start;
  return { now: () => value, advance: (ms) => { value += ms; } };
}

test("同一网格内的两次识别命中缓存", () => {
  const cache = new ResolveCache();
  cache.set(BASE, "first");
  // 同一个 0.001° 格子内（约 100 米以内）的相邻点应当命中
  assert.equal(cache.get({ lng: 121.5004, lat: 31.2003 }), "first");
  assert.equal(cache.stats().hits, 1);
});

test("相邻格子不命中，且不会串用结果", () => {
  const cache = new ResolveCache();
  cache.set(BASE, "first");
  assert.equal(cache.get({ lng: 121.502, lat: 31.2 }), null);
  assert.equal(cache.stats().misses, 1);
});

test("精确点记忆：跨格子但在 25 米内仍然命中", () => {
  const cache = new ResolveCache();
  // 0.001° 的格子分界在 121.5005 附近：两侧刚好落在不同格子，但相距只有约 2 米。
  cache.set({ lng: 121.50049, lat: 31.2 }, "adjacent");
  assert.equal(cache.get({ lng: 121.50051, lat: 31.2 }), "adjacent");
  // 换一个既不同格、又超过 25 米的点，必须未命中（防止缓存把远处的名字串过来）。
  assert.equal(cache.get({ lng: 121.504, lat: 31.2 }), null);
});

test("超过 TTL 后过期", () => {
  const time = clock();
  const cache = new ResolveCache({ ttlMs: 1000, now: time.now });
  cache.set(BASE, "value");
  time.advance(1001);
  assert.equal(cache.get(BASE), null);
});

test("LRU：超出容量淘汰最久未使用的一条", () => {
  const cache = new ResolveCache({ maxEntries: 2 });
  cache.set({ lng: 121.5, lat: 31.2 }, "a");
  cache.set({ lng: 121.6, lat: 31.2 }, "b");
  cache.set({ lng: 121.7, lat: 31.2 }, "c");
  assert.equal(cache.stats().entries, 2);
  assert.equal(cache.stats().evictions, 1);
  assert.equal(cache.get({ lng: 121.5, lat: 31.2 }), null);
  assert.equal(cache.get({ lng: 121.6, lat: 31.2 }), "b");
});

test("非法坐标既不写入也不命中", () => {
  const cache = new ResolveCache();
  cache.set({ lng: Number.NaN, lat: 31 }, "bad");
  assert.equal(cache.stats().entries, 0);
  assert.equal(cache.get({ lng: 121, lat: 999 }), null);
});

test("clear 会清空条目与统计", () => {
  const cache = new ResolveCache();
  cache.set(BASE, "x");
  cache.get(BASE);
  cache.clear();
  assert.deepEqual(cache.stats(), { entries: 0, hits: 0, misses: 0, evictions: 0 });
});
