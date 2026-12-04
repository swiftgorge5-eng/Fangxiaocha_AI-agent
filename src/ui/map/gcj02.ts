/**
 * WGS-84 → GCJ-02 本地换算（火星坐标偏移）。
 *
 * 为什么需要它：浏览器定位给的是 WGS-84，高德底图是 GCJ-02。正常路径走
 * `AMap.convertFrom`，但那一步可能缺失（SDK 版本差异）或超时（弱网）。
 * 以前这两种情况是**静默把 WGS-84 当 GCJ-02 用**，在上海会偏 500 米左右——
 * 恰好是这个项目"500 米半径召回"的整个量级，等于把功能做废。
 *
 * 这里用公开的通用算法做兜底，误差约 1–2 米，足够判断"在小区内还是隔壁小区"。
 * 它是兜底，不是主路径：能走 `convertFrom` 时仍然优先走。
 */

const PI = Math.PI;
/** 克拉索夫斯基椭球长半轴 */
const A = 6378245.0;
/** 第一偏心率平方 */
const EE = 0.00669342162296594323;

/** 中国范围粗判：范围外不做偏移（港澳台与境外坐标保持不变）。 */
export function outOfChina(lng: number, lat: number): boolean {
  return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
}

function transformLat(x: number, y: number): number {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3;
  ret += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3;
  ret += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3;
  ret += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3;
  return ret;
}

/**
 * 把 WGS-84 坐标换算成 GCJ-02。
 * 非法输入原样返回（不抛错）——定位链路上任何一处都不该因为一个 NaN 整条崩掉。
 */
export function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return [lng, lat];
  if (outOfChina(lng, lat)) return [lng, lat];

  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);

  const radLat = (lat / 180) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);

  dLat = (dLat * 180) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180) / ((A / sqrtMagic) * Math.cos(radLat) * PI);

  return [lng + dLng, lat + dLat];
}
