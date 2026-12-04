/**
 * 周边住宅检索的过滤与排序。
 * 这个模块的第一个参数就是注入的 AMap 命名空间，所以不需要真实 SDK。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { searchNearbyCommunities } from "./amap-nearby.ts";

globalThis.window = globalThis;

/**
 * @param pois   高德 POI 列表
 * @param status 回调状态，默认 complete
 */
function fakeNamespace(pois, status = "complete") {
  return {
    PlaceSearch: class {
      constructor(options) {
        this.options = options;
      }

      searchNearBy(keyword, center, radius, callback) {
        this.lastQuery = { keyword, center, radius };
        callback(status, { poiList: { pois } });
      }
    },
  };
}

const CENTER = [121.5012, 31.0881];

test("只保留像小区的点：商场与门牌号被过滤掉", async () => {
  const hits = await searchNearbyCommunities(fakeNamespace([
    { name: "万达广场", type: "商务住宅;住宅区;商场", distance: "40" },
    { name: "潮州路536号", type: "商务住宅;住宅区;住宅小区", distance: "60" },
    { name: "金纺苑", type: "商务住宅;住宅区;住宅小区", distance: "120", location: { lng: 121.5, lat: 31.09 } },
  ]), CENTER, 1500, 5);

  assert.deepEqual(hits.map((hit) => hit.name), ["金纺苑"]);
  // POI 自身坐标要透传给上层：缓存命中后要用它按当前准星重算距离
  assert.equal(hits[0].lng, 121.5);
  assert.equal(hits[0].lat, 31.09);
});

test("同名不同写法会去重", async () => {
  const hits = await searchNearbyCommunities(fakeNamespace([
    { name: "金纺苑", type: "商务住宅;住宅区;住宅小区", distance: "100" },
    { name: "金纺苑（东门）", type: "商务住宅;住宅区;住宅小区", distance: "180" },
  ]), CENTER, 1500, 5);

  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, "金纺苑");
});

test("按距离升序并截断到 limit", async () => {
  const hits = await searchNearbyCommunities(fakeNamespace([
    { name: "远的小区", type: "商务住宅;住宅区;住宅小区", distance: "300" },
    { name: "近的小区", type: "商务住宅;住宅区;住宅小区", distance: "100" },
    { name: "中间小区", type: "商务住宅;住宅区;住宅小区", distance: "200" },
  ]), CENTER, 1500, 2);

  assert.deepEqual(hits.map((hit) => hit.name), ["近的小区", "中间小区"]);
  assert.deepEqual(hits.map((hit) => hit.distance), [100, 200]);
});

test("status 不是 complete 时返回空数组", async () => {
  const hits = await searchNearbyCommunities(fakeNamespace([
    { name: "金纺苑", type: "商务住宅;住宅区;住宅小区", distance: "100" },
  ], "no_data"), CENTER, 1500, 5);
  assert.deepEqual(hits, []);
});

test("地址数组会拼接成一个字符串", async () => {
  const hits = await searchNearbyCommunities(fakeNamespace([
    { name: "金纺苑", type: "商务住宅;住宅区;住宅小区", distance: "100", address: ["上海市", "闵行区", "某路1号"] },
  ]), CENTER, 1500, 5);
  assert.equal(hits[0].address, "上海市闵行区某路1号");
});

test("距离缺失时排在最后，且不会变成 NaN", async () => {
  const hits = await searchNearbyCommunities(fakeNamespace([
    { name: "无距离小区", type: "商务住宅;住宅区;住宅小区" },
    { name: "有距离小区", type: "商务住宅;住宅区;住宅小区", distance: "150" },
  ]), CENTER, 1500, 5);
  assert.deepEqual(hits.map((hit) => hit.name), ["有距离小区", "无距离小区"]);
  assert.equal(hits[1].distance, undefined);
});

test("传入 existingSearcher 时直接复用，不再重复构造 PlaceSearch", async () => {
  let constructed = 0;
  const ns = {
    PlaceSearch: class {
      constructor() {
        constructed += 1;
      }
      searchNearBy(_kw, _center, _radius, cb) {
        cb("complete", { poiList: { pois: [] } });
      }
    },
  };
  const shared = new ns.PlaceSearch();
  assert.equal(constructed, 1);
  await searchNearbyCommunities(ns, CENTER, 300, 5, shared);
  await searchNearbyCommunities(ns, CENTER, 300, 5, shared);
  assert.equal(constructed, 1);
});
