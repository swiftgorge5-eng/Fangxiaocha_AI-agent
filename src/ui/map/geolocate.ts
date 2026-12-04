/**
 * 浏览器定位的采样与合并。
 *
 * 为什么要自己采样：
 * - `navigator.geolocation` 一次结果抖动很大，桌面端靠 WiFi 数据库，误差几十米很正常；
 * - 浏览器允许返回"上一次的定位结果"，如果用户走动了就会系统性偏移；
 *   我们自己传 `maximumAge: 0` 才能保证拿到的是新鲜坐标。
 *
 * 合并策略：先剔除精度明显更差的离群点，再按 1/accuracy² 加权平均。
 */

export interface PositionSample {
  lng: number;
  lat: number;
  /** 设备声称的误差半径（米） */
  accuracy: number;
}

export interface CollectOptions {
  /** 最多采几个样本，默认 3 */
  maxSamples?: number;
  /** 最长等多久（毫秒），默认 3500 */
  maxWaitMs?: number;
  /** 每采到一个样本回调一次，用于界面显示进度 */
  onProgress?: (samples: PositionSample[]) => void;
  /** 采到这么准就立刻收工（米），默认 25；传 0 关闭 */
  earlyStopAccuracyM?: number;
  /** 精细阶段拿不到或太差时，追加一次粗定位兜底（室内/桌面弱信号） */
  coarseFallback?: boolean;
  /** 精细阶段最优精度超过这个值才启用兜底，默认 150 米 */
  coarseThresholdM?: number;
  /** 兜底阶段最长等待（毫秒），默认 2000 */
  coarseWaitMs?: number;
  /** 是否开启高精度 GPS；粗定位兜底时显式传 false（WiFi/基站量级） */
  enableHighAccuracy?: boolean;
}

export const MIN_SAMPLES = 1;
export const DEFAULT_MAX_SAMPLES = 3;
export const DEFAULT_MAX_WAIT_MS = 3_500;
/** 采到这么准就不必再等了（米）；室内 GPS 很少能到，所以只是个快路径 */
export const DEFAULT_EARLY_STOP_ACCURACY_M = 25;
/** 精细阶段最优精度超过这个值，才值得再试一次粗定位（米） */
export const DEFAULT_COARSE_THRESHOLD_M = 150;
export const DEFAULT_COARSE_WAIT_MS = 2_000;

/** 定位质量分级：决定界面给什么建议 */
export type AccuracyQuality = "good" | "fair" | "poor";

/** 精度 → 质量。null/非法值表示"没有结果"，不是"很差"。 */
export function classifyQuality(accuracy: number | null): AccuracyQuality | null {
  if (accuracy === null || !Number.isFinite(accuracy) || accuracy <= 0) return null;
  if (accuracy <= 30) return "good";
  if (accuracy <= 100) return "fair";
  return "poor";
}

/** 球面距离（米），用于估算样本之间的离散程度。 */
export function distanceMeters(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const R = 6_371_000;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function usable(sample: PositionSample): boolean {
  return Number.isFinite(sample.lng) && Number.isFinite(sample.lat)
    && Number.isFinite(sample.accuracy) && sample.accuracy > 0;
}

/**
 * 合并多个样本。返回 null 表示没有任何可用样本。
 * accuracy 取「设备声称的最优精度」与「样本实际离散度」中较大的一个，
 * 避免几次结果互相矛盾时仍然报一个漂亮的小数字。
 */
export function combineSamples(samples: readonly PositionSample[]): PositionSample | null {
  const valid = samples.filter(usable);
  if (valid.length === 0) return null;
  if (valid.length === 1) return { ...valid[0], accuracy: Math.round(valid[0].accuracy) };

  const best = Math.min(...valid.map((sample) => sample.accuracy));
  // 精度是最优值两倍以上的样本视为离群点，直接丢弃。
  const kept = valid.filter((sample) => sample.accuracy <= best * 2);

  let weightSum = 0;
  let lngSum = 0;
  let latSum = 0;
  for (const sample of kept) {
    const weight = 1 / (sample.accuracy * sample.accuracy);
    weightSum += weight;
    lngSum += sample.lng * weight;
    latSum += sample.lat * weight;
  }
  if (weightSum === 0) return { ...valid[0], accuracy: Math.round(valid[0].accuracy) };

  const lng = lngSum / weightSum;
  const lat = latSum / weightSum;
  const spread = Math.max(...kept.map((sample) => distanceMeters(sample.lng, sample.lat, lng, lat)));
  return { lng, lat, accuracy: Math.round(Math.max(best, spread)) };
}

/** 只为了界面显示：采样进度和当前最佳精度。 */
export function bestAccuracy(samples: readonly PositionSample[]): number | null {
  const valid = samples.filter(usable);
  if (valid.length === 0) return null;
  return Math.round(Math.min(...valid.map((sample) => sample.accuracy)));
}

interface BrowserGeolocation {
  watchPosition(
    success: (position: { coords: { longitude: number; latitude: number; accuracy: number } }) => void,
    error: (error: { code?: number; message?: string }) => void,
    options: PositionOptions,
  ): number;
  clearWatch(id: number): void;
}

export interface CollectResult {
  samples: PositionSample[];
  /** 浏览器返回的错误码：1=拒绝授权，2=拿不到，3=超时 */
  errorCode?: number;
  /** fine=高精度采样；coarse=粗定位兜底；none=两轮都没拿到 */
  phase: "fine" | "coarse" | "none";
  /** 由 bestAccuracy 推出的质量分级；没有样本时为 null */
  quality: AccuracyQuality | null;
}

interface RawCollect {
  samples: PositionSample[];
  errorCode?: number;
}

/**
 * 单轮采样：直到采满 maxSamples、达到 earlyStopAccuracyM 或超时。
 * 不抛异常：拿不到就返回空数组 + errorCode。
 */
function collectOnce(
  options: CollectOptions,
  signal: AbortSignal | undefined,
  source: BrowserGeolocation,
): Promise<RawCollect> {

  const maxSamples = options.maxSamples ?? DEFAULT_MAX_SAMPLES;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const earlyStop = options.earlyStopAccuracyM ?? DEFAULT_EARLY_STOP_ACCURACY_M;
  const samples: PositionSample[] = [];

  return new Promise<RawCollect>((resolve) => {
    let finished = false;
    let watchId: number | null = null;
    let errorCode: number | undefined;

    const finish = () => {
      if (finished) return;
      finished = true;
      globalThis.clearTimeout(timer);
      if (watchId !== null) {
        try {
          source.clearWatch(watchId);
        } catch {
          /* 浏览器可能已经自己清掉了 */
        }
      }
      signal?.removeEventListener("abort", onAbort);
      resolve({ samples, errorCode });
    };

    const timer = globalThis.setTimeout(finish, maxWaitMs);
    const onAbort = () => finish();
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      watchId = source.watchPosition(
        (position) => {
          if (finished) return;
          const { longitude, latitude, accuracy } = position.coords;
          samples.push({ lng: longitude, lat: latitude, accuracy });
          options.onProgress?.([...samples]);
          // 已经够准就不必继续等后面两次：省电、省时间，也不给用户"转圈"的观感。
          if (samples.length >= maxSamples) finish();
          else if (earlyStop > 0 && Number.isFinite(accuracy) && accuracy <= earlyStop) finish();
        },
        (error) => {
          errorCode = error?.code;
          finish();
        },
        { enableHighAccuracy: options.enableHighAccuracy ?? true, maximumAge: 0, timeout: maxWaitMs },
      );
      // 极端情况下浏览器同步回调并提前结束，此时 watchId 刚拿到，需要补一次清理。
      if (finished && watchId !== null) {
        try {
          source.clearWatch(watchId);
        } catch {
          /* ignore */
        }
      }
    } catch (error) {
      errorCode = (error as { code?: number })?.code;
      finish();
    }
  });
}

/**
 * 两阶段定位采样。
 *
 * 阶段 A（精细）：`enableHighAccuracy: true`，最多 3 个样本 / 3.5 秒；够准就提前收工。
 * 阶段 B（兜底）：默认关闭。只在 A 拿不到、或 A 的最优精度差于 150 米时触发，
 *   改用 `enableHighAccuracy: false`（WiFi/基站量级）再试 1 次、最多 2 秒。
 *
 * 拒绝授权（错误码 1）不重试：那是永久性拒绝，重试只会再打扰用户一次。
 */
export async function collectPosition(
  options: CollectOptions = {},
  signal?: AbortSignal,
  geolocation?: BrowserGeolocation,
): Promise<CollectResult> {
  const source = geolocation ?? (typeof navigator !== "undefined" ? (navigator.geolocation as unknown as BrowserGeolocation) : undefined);
  if (!source) return { samples: [], phase: "none", quality: null };

  const fine = await collectOnce({
    maxSamples: options.maxSamples,
    maxWaitMs: options.maxWaitMs,
    onProgress: options.onProgress,
    earlyStopAccuracyM: options.earlyStopAccuracyM,
  }, signal, source);

  let samples = fine.samples;
  let errorCode = fine.errorCode;
  let phase: CollectResult["phase"] = samples.length > 0 ? "fine" : "none";

  const threshold = options.coarseThresholdM ?? DEFAULT_COARSE_THRESHOLD_M;
  const best = bestAccuracy(samples);
  const tooWeak = samples.length === 0 || (best ?? Number.POSITIVE_INFINITY) > threshold;
  if (options.coarseFallback === true && tooWeak && errorCode !== 1 && signal?.aborted !== true) {
    const coarse = await collectOnce({
      maxSamples: 1,
      maxWaitMs: options.coarseWaitMs ?? DEFAULT_COARSE_WAIT_MS,
      // 兜底阶段只要有一个样本就收工，不再按精度提前结束，并切到 WiFi/基站粗定位。
      earlyStopAccuracyM: 0,
      enableHighAccuracy: false,
    }, signal, source);
    if (coarse.samples.length > 0) {
      samples = coarse.samples;
      errorCode = undefined;
      phase = "coarse";
    } else if (errorCode === undefined) {
      errorCode = coarse.errorCode;
    }
  }

  return {
    samples,
    errorCode,
    phase: samples.length > 0 ? phase : "none",
    quality: classifyQuality(bestAccuracy(samples)),
  };
}

