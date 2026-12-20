/**
 * 空间索引的运行时门面：**懒加载 + 同步读取 + 就绪订阅**。
 *
 * 为什么要有这一层：
 *   - 坐标产物是几百 KB 的独立文件，只在需要（有坐标的报告 / 地图选点）时才拉；
 *   - 界面渲染是同步的，不能 `await`，所以这里提供 `findNearbySync`；
 *   - 索引加载完成后要能让界面重渲染一次，否则用户会看到"正在匹配…"永远不消失。
 *
 * 失败语义：加载失败或没有产物时，快照为 null，`findNearbySync` 返回空数组，
 * 界面据此整块隐藏——空间关联不能把报告页带崩。
 */
import { loadCoords, resetCoordsCache } from "./coords.ts";
import {
  EMPTY_SPATIAL_INDEX,
  type SpatialAnchor,
  type SpatialIndex,
  type SpatialMatch,
  type SpatialQuery,
} from "./spatial.ts";

export type SpatialRuntimeStatus = "idle" | "loading" | "ready" | "unavailable";

let snapshot: SpatialIndex | null = null;
let status: SpatialRuntimeStatus = "idle";
let attempt: Promise<SpatialIndex | null> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // 订阅者自己的异常不能影响其它订阅者
    }
  }
}

/** 触发一次加载（幂等）。返回的 Promise 不会 reject。 */
export function primeSpatial(): Promise<SpatialIndex | null> {
  if (!attempt) {
    status = "loading";
    attempt = loadCoords().then((index) => {
      snapshot = index;
      status = index ? "ready" : "unavailable";
      if (!index) attempt = null;
      notify();
      return index;
    });
  }
  return attempt;
}

/** 同步读取当前加载状态：区分 loading 与 unavailable，避免失败时永久显示「正在匹配…」。 */
export function spatialStatus(): SpatialRuntimeStatus {
  return status;
}

/** 同步读取当前索引；未加载完成时为 null。 */
export function spatialSnapshot(): SpatialIndex | null {
  return snapshot;
}

/** 同步召回；索引未就绪时返回空数组（不是报错）。 */
export function findNearbySync(query: SpatialQuery): SpatialMatch[] {
  return (snapshot ?? EMPTY_SPATIAL_INDEX).findNearby(query);
}

/** 按 recordId 同步查询本地坐标库中的首选锚点；未就绪或未收录时返回 null。 */
export function getAnchorSync(recordId: string): SpatialAnchor | null {
  return (snapshot ?? EMPTY_SPATIAL_INDEX).getAnchor(recordId);
}

/** 订阅"索引就绪"事件；返回取消订阅函数。 */
export function onSpatialReady(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 只给测试用：清空索引与加载状态。 */
export function resetSpatialForTest(): void {
  snapshot = null;
  status = "idle";
  attempt = null;
  listeners.clear();
  resetCoordsCache();
}
