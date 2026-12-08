/**
 * 空间关联检索：只做几何，不碰 DOM、网络和高德 SDK。
 *
 * 与名称检索并列，构成 FR-2.3 里「双模态」的位置通道：
 *   - 名称通道：`src/evidence/retrieve.ts`（identityFor / 别名 / 联合项目成员）
 *   - 位置通道：本文件（GCJ-02 球面距离 + 500 米半径召回）
 *
 * 设计约束：
 *   - 纯函数，无副作用，可在 node:test 里直接跑；
 *   - 输入坐标一律视为 GCJ-02（构建期产物 `data/community-coords.json` 已定坐标系）；
 *   - 非法坐标返回 Infinity，永远不参与召回，不抛异常——检索不能因为一条脏数据挂掉。
 */

/** 锚点类型：小区本体 / 联合项目成员点 / 地址点位 */
export type AnchorKind = "entity" | "member" | "address";

/** 只有通过反向校验的锚点才允许参与召回 */
export type AnchorConfidence = "verified" | "matched";

export interface SpatialPoint {
  lng: number;
  lat: number;
}

export interface SpatialAnchor extends SpatialPoint {
  recordId: string;
  communityName: string;
  district: string;
  kind: AnchorKind;
  confidence: AnchorConfidence;
  /** 可选：用于多城市场景过滤，缺省表示不参与过滤 */
  city?: string;
}

export interface SpatialMatch {
  recordId: string;
  communityName: string;
  district: string;
  /** 直线距离（米），不是步行距离 */
  distanceMeters: number;
  kind: AnchorKind;
  confidence: AnchorConfidence;
}

export interface SpatialQuery extends SpatialPoint {
  /** 召回半径，默认 500 米 */
  radiusM?: number;
  /** 最多返回几条，默认 10 条 */
  limit?: number;
  /** 给了城市就只召回该城市的锚点；锚点缺 city 时不过滤 */
  city?: string;
}

export interface SpatialIndex {
  /** 可用锚点数量（已剔除非法坐标与非法枚举） */
  readonly size: number;
  findNearby(query: SpatialQuery): SpatialMatch[];
  /** 按 recordId 取首选锚点（优先 entity > address > member，且 verified > matched） */
  getAnchor(recordId: string): SpatialAnchor | null;
}

export const DEFAULT_RADIUS_M = 500;
export const DEFAULT_LIMIT = 10;
/** 地球平均半径（米） */
export const HAVERSINE_R_M = 6_371_000;

const DEG = Math.PI / 180;
/**
 * 每一纬度对应的最小米数（赤道 110574 米）。
 * 包围盒必须用**最小值**再加余量：粗筛宁可比真实范围大，也不能漏掉边界内的点，
 * 否则 499 米这种"明显在半径内"的锚点会被 bbox 提前砍掉。
 * 精确判定由后面的 haversine 完成。
 */
const MIN_METERS_PER_DEG = 110_574;
/** 包围盒余量：1% + 一点浮点余量 */
const BBOX_PAD = 1.01;
const KINDS: readonly AnchorKind[] = ["entity", "member", "address"];
const CONFIDENCES: readonly AnchorConfidence[] = ["verified", "matched"];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 只接受经纬度都在合法范围内的点；越界或 NaN 一律视为不可用。 */
export function isValidPoint(point: unknown): point is SpatialPoint {
  if (!point || typeof point !== "object") return false;
  const { lng, lat } = point as Partial<SpatialPoint>;
  return isFiniteNumber(lng) && isFiniteNumber(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/**
 * 球面距离（Haversine），单位米。
 * 任一端不可用时返回 Infinity，调用方无需额外判空。
 */
export function haversineMeters(a: SpatialPoint, b: SpatialPoint): number {
  if (!isValidPoint(a) || !isValidPoint(b)) return Number.POSITIVE_INFINITY;
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * HAVERSINE_R_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 距离文案。产品口径是「直线距离」，所以这里不换算步行时间。
 *   10 米内 / 180 米 / 1.2 公里
 */
export function formatDistance(meters: number): string {
  if (!isFiniteNumber(meters) || meters < 0) return "距离未知";
  if (meters < 10) return "10 米内";
  if (meters < 1000) {
    const rounded = Math.round(meters / 10) * 10;
    return rounded >= 1000 ? "1.0 公里" : `${rounded} 米`;
  }
  return `${(meters / 1000).toFixed(1)} 公里`;
}

function normalizeCity(value: string | undefined): string {
  return (value ?? "").replace(/\s+/gu, "").replace(/市$/u, "");
}

const KIND_PRIORITY: Readonly<Record<AnchorKind, number>> = {
  entity: 3,
  address: 2,
  member: 1,
};

function anchorScore(anchor: SpatialAnchor): number {
  return KIND_PRIORITY[anchor.kind] * 10 + (anchor.confidence === "verified" ? 1 : 0);
}

/**
 * 建立空间索引。非法锚点（越界坐标、未知 kind/confidence、缺 recordId）在构建期剔除，
 * 而不是在查询时抛错——构建期产物可能由外部脚本生成，必须在入口处收口。
 */
export function createSpatialIndex(anchors: readonly SpatialAnchor[]): SpatialIndex {
  const usable = anchors
    .filter((anchor) =>
      isValidPoint(anchor)
      && typeof anchor.recordId === "string" && anchor.recordId.length > 0
      && KINDS.includes(anchor.kind)
      && CONFIDENCES.includes(anchor.confidence))
    .map((anchor) => ({
      anchor,
      normCity: anchor.city ? normalizeCity(anchor.city) : "",
    }));

  const primaryById = new Map<string, SpatialAnchor>();
  for (const { anchor } of usable) {
    const previous = primaryById.get(anchor.recordId);
    if (!previous || anchorScore(anchor) > anchorScore(previous)) {
      primaryById.set(anchor.recordId, anchor);
    }
  }

  return {
    size: usable.length,
    getAnchor(recordId: string): SpatialAnchor | null {
      if (typeof recordId !== "string" || !recordId) return null;
      return primaryById.get(recordId) ?? null;
    },
    findNearby(query: SpatialQuery): SpatialMatch[] {
      if (!isValidPoint(query)) return [];
      const radius = isFiniteNumber(query.radiusM) && query.radiusM > 0 ? query.radiusM : DEFAULT_RADIUS_M;
      const limit = isFiniteNumber(query.limit) && query.limit > 0 ? Math.floor(query.limit) : DEFAULT_LIMIT;
      const city = normalizeCity(query.city);

      // 包围盒预筛：经度方向的度数要按当前纬度做 cos 修正，否则高纬会漏召回。
      const dLat = (radius / MIN_METERS_PER_DEG) * BBOX_PAD;
      const dLng = (radius / (MIN_METERS_PER_DEG * Math.max(0.01, Math.cos(query.lat * DEG)))) * BBOX_PAD;

      const nearest = new Map<string, SpatialMatch>();
      for (const { anchor, normCity } of usable) {
        if (city && normCity && normCity !== city) continue;
        if (Math.abs(anchor.lat - query.lat) > dLat) continue;
        if (Math.abs(anchor.lng - query.lng) > dLng) continue;
        const distance = haversineMeters(query, anchor);
        if (!(distance <= radius)) continue;
        const previous = nearest.get(anchor.recordId);
        // 同一条记录有多个锚点时，只保留最近的那个点
        if (previous && previous.distanceMeters <= distance) continue;
        nearest.set(anchor.recordId, {
          recordId: anchor.recordId,
          communityName: anchor.communityName,
          district: anchor.district,
          distanceMeters: distance,
          kind: anchor.kind,
          confidence: anchor.confidence,
        });
      }

      return [...nearest.values()]
        .sort((left, right) => left.distanceMeters - right.distanceMeters
          || left.recordId.localeCompare(right.recordId, undefined, { numeric: true }))
        .slice(0, limit);
    },
  };
}

/** 没有任何坐标数据时的空索引：行为与真实索引一致，只是永远返回空数组。 */
export const EMPTY_SPATIAL_INDEX: SpatialIndex = createSpatialIndex([]);
