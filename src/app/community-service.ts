/**
 * HomeSafeCommunityService：给队友新版前端的「使用当前位置」接上真实的高德定位。
 *
 * 队友的 app.js 约定：
 *   service.nearby({ signal }) -> [{ name, address?, distance? }]
 *
 * 流程：浏览器多次采样 -> 合并 -> WGS-84 转 GCJ-02 -> 高德「住宅区」周边搜索
 * -> 只保留像小区的点，按距离升序。拿不到就抛错，由界面提示手动填写。
 */
import { loadAmap, type AmapNamespace } from "../ui/map/amap.ts";
import { wgs84ToGcj02 } from "../ui/map/gcj02.ts";
import { collectPosition, combineSamples, type PositionSample } from "../ui/map/geolocate.ts";
import { searchNearbyCommunities } from "./amap-nearby.ts";

export interface NearbyCommunity {
  name: string;
  address?: string;
  distance?: number;
}

const SEARCH_RADIUS_M = 2_000;
const MAX_CANDIDATES = 5;

export interface ConvertPositionOptions {
  /** 默认 false：直接走本地纯数学 wgs84ToGcj02（0 网络、0 配额、<1µs，中国大陆偏差 <1m）；传 true 才走 SDK convertFrom。 */
  useNetworkConvert?: boolean;
}

export function toAmapPosition(
  namespace: AmapNamespace,
  sample: PositionSample,
  options: ConvertPositionOptions = {},
): Promise<[number, number]> {
  // 默认纯本地换算：中国范围内标准火星坐标公式精度 < 1 米，省掉一次网络 RTT 与 5 秒超时风险。
  const fallback = (): [number, number] => wgs84ToGcj02(sample.lng, sample.lat);

  if (options.useNetworkConvert !== true || typeof namespace?.convertFrom !== "function") {
    return Promise.resolve(fallback());
  }

  return new Promise<[number, number]>((resolve) => {
    let settled = false;
    const finish = (value?: [number, number]) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value ?? fallback());
    };
    const timer = window.setTimeout(() => finish(), 5_000);
    namespace.convertFrom([sample.lng, sample.lat], "gps", (status, result) => {
      const location = status === "complete" ? result.locations?.[0] : undefined;
      if (location && Number.isFinite(location.lng) && Number.isFinite(location.lat)) {
        finish([location.lng, location.lat]);
      } else {
        finish();
      }
    });
  });
}

async function nearby(signal?: AbortSignal): Promise<NearbyCommunity[]> {
  // SDK 加载与浏览器 GPS 采样无依赖，并发执行省掉首开串行等待。
  const [namespace, { samples, errorCode }] = await Promise.all([
    loadAmap(),
    collectPosition({ maxSamples: 3, maxWaitMs: 3_500, coarseFallback: true }, signal),
  ]);
  if (samples.length === 0) {
    const error = new Error(errorCode === 1 ? "浏览器拒绝了定位权限" : "拿不到当前位置");
    (error as Error & { code?: number }).code = errorCode;
    throw error;
  }
  const merged = combineSamples(samples);
  if (!merged) throw new Error("定位结果不可用");
  const center = await toAmapPosition(namespace, merged);
  const hits = await searchNearbyCommunities(namespace, center, SEARCH_RADIUS_M, MAX_CANDIDATES);
  return hits.map(({ name, address, distance }) => ({ name, address, distance }));
}

export interface HomeSafeCommunityService {
  label: string;
  nearby(input?: { signal?: AbortSignal }): Promise<NearbyCommunity[]>;
}

export function installCommunityService(): HomeSafeCommunityService {
  const service: HomeSafeCommunityService = {
    label: "高德地图",
    nearby: ({ signal } = {}) => nearby(signal),
  };
  (window as unknown as { HomeSafeCommunityService?: HomeSafeCommunityService }).HomeSafeCommunityService = service;
  return service;
}
