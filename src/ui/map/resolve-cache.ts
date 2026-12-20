/**
 * 逆地理编码的坐标缓存（配额保护的核心）。
 *
 * 为什么需要：
 *   用户拖动地图时，`moveend` 每次停顿都会触发一次「逆地理编码 + 周边住宅 POI」
 *   两个高德请求。绕着同一栋楼来回拖 10 次就会烧掉 20 次配额。
 *
 * 两层命中：
 *   1) 精确点记忆：与上次识别的点相距 ≤25 米，直接复用；
 *   2) 网格缓存：按约 100 米的格子取整，同一格内的拖动共享结果。
 *
 * 两个必须守住的纪律：
 *   - **命中后距离要按当前准星重算**，不能直接用缓存里的旧距离（否则最多偏 100 米）；
 *     所以缓存存的是带坐标的原始 POI，重算交给调用方。
 *   - TTL 默认 10 分钟且只存内存，避免过期的地名被长期复用，也不在本地落位置痕迹。
 */
import { distanceMeters } from "./geolocate.ts";

export interface Point {
  lng: number;
  lat: number;
}

export interface ResolveCacheOptions {
  /** 网格边长（度）。0.001° 约等于 95–111 米（随纬度变化） */
  stepDeg?: number;
  /** 精确点记忆的容差（米） */
  pointMemoryM?: number;
  /** 条目有效期（毫秒） */
  ttlMs?: number;
  /** 最多缓存多少条（LRU 淘汰） */
  maxEntries?: number;
  /** 注入时钟，便于测试 */
  now?: () => number;
}

export interface ResolveCacheStats {
  entries: number;
  hits: number;
  misses: number;
  evictions: number;
}

const DEFAULT_STEP_DEG = 0.001;
const DEFAULT_POINT_MEMORY_M = 25;
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 64;

function usable(point: unknown): point is Point {
  if (!point || typeof point !== "object") return false;
  const { lng, lat } = point as Partial<Point>;
  return typeof lng === "number" && Number.isFinite(lng)
    && typeof lat === "number" && Number.isFinite(lat)
    && Math.abs(lng) <= 180 && Math.abs(lat) <= 90;
}

export class ResolveCache<T> {
  private readonly stepDeg: number;
  private readonly pointMemoryM: number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  /** Map 的插入顺序即 LRU 顺序：命中时 delete + set 会让它移到队尾 */
  private readonly entries = new Map<string, { value: T; at: number }>();
  private lastPoint: { point: Point; value: T; at: number } | null = null;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options: ResolveCacheOptions = {}) {
    this.stepDeg = options.stepDeg && options.stepDeg > 0 ? options.stepDeg : DEFAULT_STEP_DEG;
    this.pointMemoryM = options.pointMemoryM && options.pointMemoryM > 0 ? options.pointMemoryM : DEFAULT_POINT_MEMORY_M;
    this.ttlMs = options.ttlMs && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries && options.maxEntries > 0 ? Math.floor(options.maxEntries) : DEFAULT_MAX_ENTRIES;
    this.now = options.now ?? (() => Date.now());
  }

  /** 取缓存；未命中返回 null（调用方据此决定是否花配额） */
  get(point: Point): T | null {
    if (!usable(point)) return null;

    if (this.lastPoint && this.fresh(this.lastPoint.at)
      && distanceMeters(point.lng, point.lat, this.lastPoint.point.lng, this.lastPoint.point.lat) <= this.pointMemoryM) {
      this.hits += 1;
      return this.lastPoint.value;
    }

    const key = this.key(point);
    const hit = this.entries.get(key);
    if (!hit || !this.fresh(hit.at)) {
      if (hit) this.entries.delete(key);
      this.misses += 1;
      return null;
    }
    // 命中后挪到队尾，保持 LRU 语义
    this.entries.delete(key);
    this.entries.set(key, hit);
    this.hits += 1;
    return hit.value;
  }

  set(point: Point, value: T): void {
    if (!usable(point)) return;
    const at = this.now();
    const key = this.key(point);
    this.entries.delete(key);
    this.entries.set(key, { value, at });
    this.lastPoint = { point, value, at };
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
      this.evictions += 1;
    }
  }

  stats(): ResolveCacheStats {
    return { entries: this.entries.size, hits: this.hits, misses: this.misses, evictions: this.evictions };
  }

  clear(): void {
    this.entries.clear();
    this.lastPoint = null;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  /** 网格键：先取整再拼字符串，避免浮点尾巴导致的伪不命中 */
  private key(point: Point): string {
    const x = Math.round(point.lng / this.stepDeg);
    const y = Math.round(point.lat / this.stepDeg);
    return `${x}:${y}`;
  }

  private fresh(at: number): boolean {
    return this.now() - at <= this.ttlMs;
  }
}
