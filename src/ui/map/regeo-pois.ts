/**
 * 双通道命名的纯函数辅助层：
 *   1. 从高德逆地理 `regeocode.pois` 提取带坐标的住宅 POI（供 100m 网格缓存按新准星重算距离）；
 *   2. 判断是否可以跳过二次 `PlaceSearch`（既省 50% 请求，又严格保留商场 AOI 拦截与商业街兜底）；
 *   3. 逆地理失败/无结果时的 `≤200m` 本地锚点安全降级（>200m 绝不自动填名）。
 */
import type { RegeocodeResult } from "./amap.ts";
import { distanceMeters } from "./geolocate.ts";
import {
  AREA_MATCH_RADIUS_M,
  NEARBY_RADIUS_M,
  cleanName,
  isResidentialPoi,
  looksResidential,
  sameCommunity,
  type PickedPlace,
  type ResidentialPoi,
} from "./reverse.ts";
import type { NearbyCommunityHit } from "../../app/amap-nearby.ts";
import { formatDistance, type SpatialMatch } from "../../evidence/spatial.ts";

/** 本地资料库降级命名的硬上限（米）：超过此距离绝不把隔壁问题小区填到当前准星。 */
export const LOCAL_FALLBACK_MAX_M = 200;
/** 100–200m 区间必须显式冠以「附近小区」提示，避免误认成脚下楼栋。 */
export const LOCAL_NEARBY_PREFIX_M = 100;

function parsePoiDistance(raw: string | number | undefined): number {
  const num = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  return Number.isFinite(num) && num >= 0 ? num : Number.POSITIVE_INFINITY;
}

function aoiNamesOf(regeocode: RegeocodeResult | null | undefined): string[] {
  const names: string[] = [];
  for (const aoi of regeocode?.aois ?? []) {
    const cleaned = cleanName(aoi?.name);
    if (cleaned && !names.includes(cleaned)) names.push(cleaned);
  }
  return names;
}

/**
 * 把 `regeocode.pois` 清洗并转换为带 `lng/lat` 的住宅候选列表。
 * 保留原始坐标是 100m 网格缓存命中后能按新准星重算距离的前提。
 */
export function hitsFromRegeocode(
  regeocode: RegeocodeResult | null | undefined,
  center: [number, number],
): NearbyCommunityHit[] {
  const pois = regeocode?.pois;
  if (!Array.isArray(pois) || pois.length === 0) return [];

  const seen = new Set<string>();
  const items: NearbyCommunityHit[] = [];

  for (const poi of pois) {
    const name = cleanName(typeof poi?.name === "string" ? poi.name : "");
    if (!name) continue;
    const loc = poi?.location;
    const hasCoords = Boolean(loc && Number.isFinite(loc.lng) && Number.isFinite(loc.lat));
    const dist = hasCoords
      ? distanceMeters(center[0], center[1], loc!.lng, loc!.lat)
      : parsePoiDistance(poi?.distance);

    const candidate: ResidentialPoi = {
      name,
      distance: dist,
      type: typeof poi?.type === "string" ? poi.type : undefined,
    };
    if (!isResidentialPoi(candidate)) continue;

    const key = name.replace(/[\s（(].*$/u, "");
    if (seen.has(key)) continue;
    seen.add(key);

    items.push({
      name,
      distance: Number.isFinite(dist) ? Math.round(dist) : undefined,
      type: candidate.type,
      ...(hasCoords ? { lng: loc!.lng, lat: loc!.lat } : {}),
    });
  }

  items.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  return items;
}

/**
 * 判断是否必须补发 1 次 `PlaceSearch({ type: "住宅区" })`：
 * - 当 `regeocode.pois` 已经带有坐标完整且距离达标的住宅 POI（若是住宅 AOI 则需同名交叉验证通过）时，
 *   返回 `false`（0 次 PlaceSearch）；
 * - 若 AOI 是商场/写字楼且 `regeocode.pois` 全被商铺占满，或住宅 POI 缺失坐标无法供网格缓存重算距离，
 *   返回 `true`（回退 1 次 PlaceSearch，保证正确性零退化）。
 */
export function needsFallbackPlaceSearch(
  regeocode: RegeocodeResult | null | undefined,
  regeoHits: readonly NearbyCommunityHit[],
): boolean {
  if (!regeocode) return true;
  const withCoords = regeoHits.filter(
    (hit) => typeof hit.lng === "number" && Number.isFinite(hit.lng)
      && typeof hit.lat === "number" && Number.isFinite(hit.lat),
  );
  if (withCoords.length === 0) return true;

  // 一个点可能落在多个 AOI 里（如「长海一村」「长海二村」同时命中）；任一住宅 AOI 有同名 POI 即算验证通过。
  // 两字地标（张园）不按住宅 AOI 处理，避免为了它多发 PlaceSearch 或误命名。
  const residentialAois = aoiNamesOf(regeocode).filter((name) => [...name].length >= 3 && looksResidential(name));
  if (residentialAois.length > 0) {
    const verified = withCoords.some(
      (hit) => (hit.distance ?? Infinity) <= AREA_MATCH_RADIUS_M
        && residentialAois.some((name) => sameCommunity(name, hit.name)),
    );
    return !verified;
  }

  // 非住宅 AOI（如商场）或道路门牌：只要 200m 内已有带坐标的住宅 POI，resolvePlace 就能正确挡掉商场并采用住宅点
  return !withCoords.some((hit) => (hit.distance ?? Infinity) <= NEARBY_RADIUS_M);
}

export interface DegradedLocalNaming {
  place: PickedPlace;
  displayTitle: string;
  sourceLabel: string;
}

/**
 * 通道 2 降级命名：仅在 `≤200m` 存在本地锚点时返回提示；`>200m` 严格返回 null。
 */
export function degradedLocalFallback(
  matches: readonly SpatialMatch[],
  base: { city?: string; district?: string; address?: string } = {},
): DegradedLocalNaming | null {
  const nearest = matches[0];
  if (!nearest || !Number.isFinite(nearest.distanceMeters) || nearest.distanceMeters > LOCAL_FALLBACK_MAX_M) {
    return null;
  }
  const distText = formatDistance(nearest.distanceMeters);
  const isNearEdge = nearest.distanceMeters > LOCAL_NEARBY_PREFIX_M;
  return {
    place: {
      city: cleanName(base.city) || "上海市",
      district: cleanName(base.district) || cleanName(nearest.district),
      address: cleanName(base.address),
      communityName: cleanName(nearest.communityName),
      distance: Math.round(nearest.distanceMeters),
      precision: "nearby",
    },
    displayTitle: isNearEdge ? `附近小区：${nearest.communityName}` : nearest.communityName,
    sourceLabel: `本地资料库（距你 ${distText}）`,
  };
}
