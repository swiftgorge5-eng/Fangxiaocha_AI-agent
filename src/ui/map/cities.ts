/**
 * 城市中心点配置。
 *
 * 只用于两件事：地图初始视野 / 切换城市时的平滑移动，以及给高德检索加
 * `city` / `citylimit` 约束。**不参与**任何距离计算或风险判断。
 *
 * 注意：这些坐标是城市中心的近似值（GCJ-02 量级），误差几百米对"把地图移到
 * 这个城市"毫无影响，但如果将来要拿它算距离，必须换成真实点位。
 */

export interface CityConfig {
  name: string;
  /** 行政区划代码（高德 citylimit 与 geocode 都认） */
  adcode: string;
  /** GCJ-02，[经度, 纬度] */
  center: [number, number];
  zoom: number;
  /** 该城市是否有历史资料库（目前只有上海有 1057 条） */
  hasLibrary: boolean;
}

export const DEFAULT_CITY_NAME = "上海";

export const CITIES: readonly CityConfig[] = [
  { name: "上海", adcode: "310000", center: [121.4737, 31.2304], zoom: 16, hasLibrary: true },
  { name: "北京", adcode: "110000", center: [116.4074, 39.9042], zoom: 16, hasLibrary: false },
  { name: "广州", adcode: "440100", center: [113.2644, 23.1291], zoom: 16, hasLibrary: false },
  { name: "深圳", adcode: "440300", center: [114.0579, 22.5431], zoom: 16, hasLibrary: false },
  { name: "杭州", adcode: "330100", center: [120.1551, 30.2741], zoom: 16, hasLibrary: false },
  { name: "南京", adcode: "320100", center: [118.7969, 32.0603], zoom: 16, hasLibrary: false },
  { name: "苏州", adcode: "320500", center: [120.5853, 31.2989], zoom: 16, hasLibrary: false },
  { name: "成都", adcode: "510100", center: [104.0665, 30.5728], zoom: 16, hasLibrary: false },
  { name: "武汉", adcode: "420100", center: [114.3054, 30.5931], zoom: 16, hasLibrary: false },
];

const BY_NAME = new Map(CITIES.map((city) => [city.name, city]));

/** 未收录的城市一律退回默认城市，绝不返回 undefined。 */
export function cityByName(name?: string | null): CityConfig {
  const key = (name ?? "").replace(/\s+/gu, "").replace(/市$/u, "");
  return BY_NAME.get(key) ?? BY_NAME.get(DEFAULT_CITY_NAME) as CityConfig;
}

export function defaultCity(): CityConfig {
  return BY_NAME.get(DEFAULT_CITY_NAME) as CityConfig;
}
