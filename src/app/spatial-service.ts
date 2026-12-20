/**
 * HomeSafeSpatial：把「本地历史资料库的空间索引」接到队友的 app.js 上。
 *
 * 队友的 app.js 约定（同步调用，不阻塞渲染）：
 *   service.status()            -> "loading" | "ready" | "unavailable"
 *   service.nearby({lng,lat})   -> [{ recordId, communityName, district, distanceMeters, kind, confidence }]
 *   service.format(180.4)       -> "180 米"
 *   service.onChange(fn)        -> 索引就绪后回调一次，用于重新渲染
 *
 * 为什么用同步接口：报告页是模板字符串一次性渲染的，不能 await。索引在启动时就
 * 预热，用户点开报告时通常已经就绪；没就绪就先渲染占位，onChange 再补一次。
 */
import { formatDistance, type SpatialAnchor, type SpatialMatch, type SpatialQuery } from "../evidence/spatial.ts";
import {
  findNearbySync,
  getAnchorSync,
  onSpatialReady,
  primeSpatial,
  spatialSnapshot,
  spatialStatus,
} from "../evidence/spatial-runtime.ts";

export type SpatialStatus = "loading" | "ready" | "unavailable";

export interface SpatialService {
  label: string;
  /** 同步读取状态，供界面决定渲染"匹配中"还是整块隐藏 */
  status(): SpatialStatus;
  /** 等待首轮加载完成（不 reject）；返回是否真的有数据 */
  ready(): Promise<boolean>;
  /** 同步召回；未就绪时返回空数组 */
  nearby(query: SpatialQuery): SpatialMatch[];
  /** 按 recordId 读取本地坐标库里的首选锚点（供地图回看秒开、0 额外请求） */
  locateRecord(recordId: string): SpatialAnchor | null;
  /** 距离文案统一走这里，避免各处自定义格式 */
  format(meters: number): string;
  /** 索引就绪后回调；返回取消订阅 */
  onChange(listener: () => void): () => void;
}

export function installSpatialService(): SpatialService {
  function ensurePrimed(): void {
    // Do not retry during a failed load's render notification. ready() retries explicitly.
    if (spatialStatus() === "idle") void primeSpatial();
  }

  const service: SpatialService = {
    label: "本地历史资料库",
    status: () => {
      void ensurePrimed();
      // 必须读 runtime 的实时状态：onSpatialReady 的 notify 可能早于本地 promise.then，
      // 用本地 state 会让报告页永久停在“正在匹配…”。
      const runtime = spatialStatus();
      return runtime === "ready" ? "ready" : runtime === "unavailable" ? "unavailable" : "loading";
    },
    ready: async () => Boolean(await primeSpatial()),
    nearby: (query) => {
      void ensurePrimed();
      return findNearbySync(query);
    },
    locateRecord: (recordId) => {
      void ensurePrimed();
      return getAnchorSync(recordId);
    },
    format: (meters) => formatDistance(meters),
    onChange: (listener) => onSpatialReady(listener),
  };

  (window as unknown as { HomeSafeSpatial?: SpatialService }).HomeSafeSpatial = service;
  return service;
}

/** 供 app.js 判断"有没有坐标可查"：报告里的 location 是否带有效经纬度。 */
export function hasUsableLocation(location: unknown): location is { lng: number; lat: number } {
  if (!location || typeof location !== "object") return false;
  const { lng, lat } = location as { lng?: unknown; lat?: unknown };
  return typeof lng === "number" && Number.isFinite(lng)
    && typeof lat === "number" && Number.isFinite(lat)
    && Math.abs(lng) <= 180 && Math.abs(lat) <= 90
    && spatialSnapshot() !== null;
}
