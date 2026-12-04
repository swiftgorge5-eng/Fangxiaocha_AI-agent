import test from "node:test";
import assert from "node:assert/strict";
import { CITIES, DEFAULT_CITY_NAME, cityByName, defaultCity } from "./cities.ts";

test("城市配置完整且字段合法", () => {
  assert.ok(CITIES.length >= 5);
  const names = new Set();
  for (const city of CITIES) {
    assert.equal(names.has(city.name), false, `城市重名：${city.name}`);
    names.add(city.name);
    assert.match(city.adcode, /^\d{6}$/u, `${city.name} 的 adcode 不是 6 位`);
    const [lng, lat] = city.center;
    assert.ok(lng > 73 && lng < 136, `${city.name} 经度越界`);
    assert.ok(lat > 3 && lat < 54, `${city.name} 纬度越界`);
    assert.ok(city.zoom >= 10 && city.zoom <= 18, `${city.name} 缩放级别不合理`);
  }
});

test("只有上海有历史资料库，其余城市必须诚实标记", () => {
  const withLibrary = CITIES.filter((city) => city.hasLibrary).map((city) => city.name);
  assert.deepEqual(withLibrary, ["上海"]);
});

test("默认城市是上海，且它的中心点接近人民广场", () => {
  assert.equal(DEFAULT_CITY_NAME, "上海");
  const city = defaultCity();
  assert.equal(city.name, "上海");
  assert.ok(Math.abs(city.center[0] - 121.47) < 0.05);
  assert.ok(Math.abs(city.center[1] - 31.23) < 0.05);
});

test("按名称查城市：容忍「市」后缀与空白，未知城市退回上海", () => {
  assert.equal(cityByName("上海").name, "上海");
  assert.equal(cityByName("上海市").name, "上海");
  assert.equal(cityByName(" 北京 ").name, "北京");
  assert.equal(cityByName("不存在的城市").name, "上海");
  assert.equal(cityByName(undefined).name, "上海");
  assert.equal(cityByName(null).name, "上海");
});
