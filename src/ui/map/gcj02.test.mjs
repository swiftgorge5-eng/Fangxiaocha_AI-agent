import test from "node:test";
import assert from "node:assert/strict";
import { haversineMeters } from "../../evidence/spatial.ts";
import { outOfChina, wgs84ToGcj02 } from "./gcj02.ts";

/** 上海人民广场（WGS-84 量级） */
const SH = { lng: 121.4737, lat: 31.2304 };
/** 北京天安门 */
const BJ = { lng: 116.4074, lat: 39.9042 };

function offsetMeters(point) {
  const [lng, lat] = wgs84ToGcj02(point.lng, point.lat);
  return haversineMeters(point, { lng, lat });
}

test("国内坐标会被偏移，量级在 100–800 米之间", () => {
  const shanghai = offsetMeters(SH);
  const beijing = offsetMeters(BJ);
  assert.ok(shanghai > 100 && shanghai < 800, `上海偏移 ${shanghai} 米`);
  assert.ok(beijing > 100 && beijing < 800, `北京偏移 ${beijing} 米`);
});

test("偏移方向符合「火星坐标」的常识：不等于原值，且换算确定", () => {
  const [lng, lat] = wgs84ToGcj02(SH.lng, SH.lat);
  assert.notEqual(lng, SH.lng);
  assert.notEqual(lat, SH.lat);
  assert.deepEqual([lng, lat], wgs84ToGcj02(SH.lng, SH.lat));
});

test("中国范围外不做偏移（境外坐标原样返回）", () => {
  assert.equal(outOfChina(SH.lng, SH.lat), false);
  assert.equal(outOfChina(-74.006, 40.7128), true);
  const [lng, lat] = wgs84ToGcj02(-74.006, 40.7128);
  assert.equal(lng, -74.006);
  assert.equal(lat, 40.7128);
});

test("非法输入原样返回，不抛错", () => {
  assert.deepEqual(wgs84ToGcj02(Number.NaN, 31), [Number.NaN, 31]);
  assert.deepEqual(wgs84ToGcj02(121, Number.POSITIVE_INFINITY), [121, Number.POSITIVE_INFINITY]);
});
