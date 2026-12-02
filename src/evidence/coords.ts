/**
 * 坐标产物的解析与懒加载。
 *
 * 数据由构建期管线生成（`tools/coords/`，见 docs/spatial-association-plan.md），
 * 运行时只负责三件事：
 *   1) 严格校验格式（schema / 坐标系 / 枚举 / 坐标范围），格式不对直接抛错；
 *   2) 懒加载并 memoize，只有「报告里带坐标」或「地图选点」时才 fetch 一次；
 *   3) 任何失败（404、断网、坏 JSON）都降级成 null —— 空间关联消失，但
 *      小区查询和报告生成绝不能被它带崩。
 *
 * 坐标系纪律：产物里的坐标必须是 GCJ-02。WGS-84 只允许出现在
 * `convertFrom` 那一刻，落盘或传输前必须转换完。
 */
import {
  createSpatialIndex,
  type AnchorConfidence,
  type AnchorKind,
  type SpatialAnchor,
  type SpatialIndex,
} from "./spatial.ts";

/** 产物版本号；字段结构变化时必须升级，否则运行时拒绝加载。 */
export const COORD_SCHEMA = "community-coords/v1";
/** 允许的唯一坐标系。 */
export const COORD_CRS = "GCJ-02";
/** 相对产物路径（Vite 的 BASE_URL 会带上前缀，gh-pages 子目录也能取到）。 */
export const COORD_PATH = "data/community-coords.json";

const KINDS: readonly AnchorKind[] = ["entity", "member", "address"];
const CONFIDENCES: readonly AnchorConfidence[] = ["verified", "matched"];

export interface CoordCoverage {
  /** 产物里的记录条数（含 unresolved） */
  records: number;
  /** 成功定到坐标的记录数 */
  resolved: number;
  /** 实际可参与召回的锚点数 */
  anchors: number;
}

export interface ParsedCoords {
  anchors: SpatialAnchor[];
  coverage: CoordCoverage;
}

function invalid(detail: string): never {
  throw new Error(`坐标产物格式不正确：${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) invalid(`${field} 必须是非空字符串`);
  return value.trim();
}

/**
 * 解析并校验坐标产物，返回可直接建索引的锚点。
 * 这里是**严格模式**：任何结构问题都抛错，方便构建期与 CI 尽早发现；
 * 运行时的宽容降级由 `loadCoords` 负责。
 */
export function parseCoordArtifact(value: unknown): ParsedCoords {
  if (!isRecord(value)) invalid("顶层必须是对象");
  if (value.schema !== COORD_SCHEMA) invalid(`schema 必须是 ${COORD_SCHEMA}`);
  if (value.crs !== COORD_CRS) invalid(`crs 必须是 ${COORD_CRS}`);

  const records = value.records;
  if (!isRecord(records)) invalid("records 必须是对象");
  const recordIds = Object.keys(records);
  if (recordIds.length === 0) invalid("records 不能为空");

  const anchors: SpatialAnchor[] = [];
  let resolved = 0;

  for (const recordId of recordIds) {
    const record = records[recordId];
    if (!isRecord(record)) invalid(`记录 ${recordId} 必须是对象`);
    const status = record.status;
    if (status !== "resolved" && status !== "unresolved") {
      invalid(`记录 ${recordId} 的 status 只能是 resolved / unresolved`);
    }
    if (status === "unresolved") continue;

    const communityName = requireText(record.name, `记录 ${recordId} 的 name`);
    const district = requireText(record.district, `记录 ${recordId} 的 district`);
    const list = record.anchors;
    if (!Array.isArray(list) || list.length === 0) invalid(`记录 ${recordId} 已标记 resolved 但没有 anchors`);

    let usableForRecord = 0;
    for (const raw of list) {
      if (!isRecord(raw)) invalid(`记录 ${recordId} 的 anchor 必须是对象`);
      const kind = raw.kind;
      const confidence = raw.confidence;
      const lng = raw.lng;
      const lat = raw.lat;
      if (!KINDS.includes(kind as AnchorKind)) invalid(`记录 ${recordId} 的 anchor.kind 非法`);
      if (!CONFIDENCES.includes(confidence as AnchorConfidence)) invalid(`记录 ${recordId} 的 anchor.confidence 非法`);
      if (typeof lng !== "number" || !Number.isFinite(lng) || Math.abs(lng) > 180) invalid(`记录 ${recordId} 的 anchor.lng 非法`);
      if (typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90) invalid(`记录 ${recordId} 的 anchor.lat 非法`);

      // member 锚点可以带自己的名字（如联合项目里的「海二小区」），否则退回记录名。
      const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : communityName;
      const city = typeof record.city === "string" && record.city.trim() ? record.city.trim() : undefined;
      anchors.push({
        recordId,
        communityName: label,
        district,
        kind: kind as AnchorKind,
        confidence: confidence as AnchorConfidence,
        lng,
        lat,
        ...(city ? { city } : {}),
      });
      usableForRecord += 1;
    }
    if (usableForRecord === 0) invalid(`记录 ${recordId} 没有任何可用 anchor`);
    resolved += 1;
  }

  return { anchors, coverage: { records: recordIds.length, resolved, anchors: anchors.length } };
}

function defaultUrl(): string {
  const meta = import.meta as unknown as { env?: { BASE_URL?: string } };
  const base = typeof meta.env?.BASE_URL === "string" && meta.env.BASE_URL ? meta.env.BASE_URL : "/";
  return `${base.endsWith("/") ? base : `${base}/`}${COORD_PATH}`;
}

interface CacheEntry {
  url: string;
  promise: Promise<SpatialIndex | null>;
}

let cache: CacheEntry | null = null;

export interface LoadCoordsOptions {
  /** 覆盖默认地址；测试用 */
  url?: string;
  /** 注入 fetch；给了就不使用模块级缓存，便于单测隔离 */
  fetchImpl?: typeof fetch;
}

/** 只给测试用：清掉模块级缓存。 */
export function resetCoordsCache(): void {
  cache = null;
}

/**
 * 懒加载坐标产物并建立索引。
 * 失败一律返回 null（不抛）：调用方拿到 null 就当作「本环境没有坐标数据」，
 * 报告页不显示空间区块，其余功能不受影响。
 */
export async function loadCoords(options: LoadCoordsOptions = {}): Promise<SpatialIndex | null> {
  const url = options.url ?? defaultUrl();
  const injected = options.fetchImpl;
  const useCache = !injected;

  if (useCache && cache && cache.url === url) return cache.promise;

  const impl = injected ?? (typeof fetch === "function" ? fetch : null);
  if (!impl) return null;

  const promise = (async (): Promise<SpatialIndex | null> => {
    try {
      const response = await impl(url);
      if (!response || response.ok !== true) return null;
      const json: unknown = await response.json();
      return createSpatialIndex(parseCoordArtifact(json).anchors);
    } catch {
      // 网络、CORS、JSON、schema —— 全部降级为「没有坐标数据」。
      return null;
    }
  })();

  if (useCache) {
    cache = { url, promise };
    // 失败不缓存，允许用户重试或网络恢复后再次加载。
    void promise.then((index) => {
      if (index === null && cache?.url === url) cache = null;
    });
  }

  return promise;
}
