/**
 * 手机端地图选点 / 位置回看。
 *
 * 三个入口共用一套高德逻辑：
 *   - 「定位找小区」：open()
 *   - 小区标签「在地图上选点」：open()
 *   - 报告里的「在地图上看位置」：openViewer() / openViewerByName()
 *   - 小区标签「使用当前位置」：locate()（不开地图，直接返回坐标 + 最近小区）
 *
 * 交互约定：
 *   - 拖动地图，准星固定在屏幕中央，松手后才识别（不边拖边闪）
 *   - 「定位」把画面拉回自己所在位置，蓝点代表本人位置，拖动不会改变它
 *   - 回看时只显示标记与标签，不提供改点按钮
 */
import {
  isAmapConfigured,
  loadAmap,
  type AmapGeocoder,
  type AmapMap,
  type AmapNamespace,
  type AmapPlaceSearch,
  type NearbyPoi,
  type RegeocodeResult,
} from "../ui/map/amap.ts";
import { CITIES, cityByName, defaultCity, type CityConfig } from "../ui/map/cities.ts";
import {
  collectPosition,
  combineSamples,
  distanceMeters,
  type AccuracyQuality,
} from "../ui/map/geolocate.ts";
import { ResolveCache } from "../ui/map/resolve-cache.ts";
import {
  degradedLocalFallback,
  hitsFromRegeocode,
  needsFallbackPlaceSearch,
} from "../ui/map/regeo-pois.ts";
import { hasUsablePlace, resolvePlace, type PickedPlace, type ResidentialPoi } from "../ui/map/reverse.ts";
import { searchNearbyCommunities, type NearbyCommunityHit } from "./amap-nearby.ts";
import { toAmapPosition } from "./community-service.ts";
import { formatDistance, type SpatialMatch } from "../evidence/spatial.ts";
import { findNearbySync, onSpatialReady, primeSpatial, spatialSnapshot, spatialStatus } from "../evidence/spatial-runtime.ts";

/** 松手后等这么久再发逆地理命名（通道 1 的 500m 本地历史已解耦为实时帧刷新，不受此延迟阻塞）。 */
const SETTLE_MS = 220;
/** 两次真实逆地理之间至少间隔这么久，防止连点搜索把配额打满。 */
const MIN_REQUEST_GAP_MS = 900;
/** 空间关联提示的召回半径（与 FR-2.3 一致） */
const HISTORY_RADIUS_M = 500;
/** 定位精度劣于此阈值（如 IP 粗定位）时不自动跑 500m 空间召回，防止误召回几公里外小区 */
const MAX_SPATIAL_ACCURACY_M = 300;

interface LocalSearchHit {
  name: string;
  district: string;
  address: string;
  city: string;
  lng: number;
  lat: number;
  score: number;
  reason: string;
}

interface ResolveSnapshot {
  /** 逆地理编码原始结果（缓存后可以换点复用，AOI 在同一个格子里通常不变） */
  regeocode: RegeocodeResult | null;
  /** 周边住宅 POI（带自身坐标，命中缓存后按当前准星重算距离） */
  hits: NearbyCommunityHit[];
  /** 这份结果对应的识别中心点 */
  center: [number, number];
}

/**
 * 分辨率约 100 米的坐标缓存：绕着同一栋楼反复拖动只打一次接口。
 * 只存内存、10 分钟过期，避免地名长期残留。
 */
const resolveCache = new ResolveCache<ResolveSnapshot>({ stepDeg: 0.001, ttlMs: 10 * 60 * 1000, maxEntries: 64 });

export interface PickedLocation {
  name: string;
  address: string;
  city: string;
  district: string;
  lng: number;
  lat: number;
}

export interface LocatedPlace extends PickedLocation {
  accuracy: number;
  quality: AccuracyQuality | null;
  candidates: NearbyCommunityHit[];
}

export interface LocateOptions {
  signal?: AbortSignal;
  requestTimeoutMs?: number;
}

export interface OpenLocationPickerOptions {
  initial?: string;
  center?: [number, number];
  city?: string;
  onPick: (place: PickedLocation) => void;
}

export interface LocationViewerOptions {
  label: string;
  address?: string;
  lng: number;
  lat: number;
}

type Phase = "opening" | "ready" | "resolving" | "failed";

let dialog: HTMLDialogElement | null = null;
let map: AmapMap | null = null;
let namespaceRef: AmapNamespace | null = null;
let geocoderRef: AmapGeocoder | null = null;
let searcherRef: AmapPlaceSearch | null = null;
let nearbySearcherRef: AmapPlaceSearch | null = null;
let myMarker: { setPosition?(position: [number, number]): void } | null = null;
let accuracyRing: { setCenter?(position: [number, number]): void; setRadius?(radius: number): void } | null = null;
let pinnedMarker: { setPosition?(position: [number, number]): void } | null = null;
let debounce = 0;
let throttleTimer = 0;
let historyRaf = 0;
let resolveToken = 0;
/**
 * 地图实例代号。每次关闭弹层就自增一次，用来丢弃"关闭之后还回来的"异步初始化结果
 * ——否则点开地图再立刻关掉，SDK 加载完仍会 new 一个地图挂在已关闭的 dialog 上。
 */
let mapToken = 0;
let viewerToken = 0;
/** 搜索是否有在途请求（防连点重复消耗配额） */
let searchInFlight = false;
let searchTimer = 0;
let searchToken = 0;
let locateController: AbortController | null = null;
let picked: PickedPlace | null = null;
/** 上次识别成功时对应的中心点：点「使用这个位置」必须用它，不能用实时中心 */
let pickedCenter: [number, number] | null = null;
/** 最近一次准星中心（通道 1 本地历史实时跟随它，不等待逆地理返回） */
let lastResolvedCenter: [number, number] | null = null;
/** 当前命名来源标签：「高德识别」或「本地资料库（距你 X 米）」 */
let namingSourceLabel = "";
/** 100–200m 本地降级命名时的展示前缀标题（如「附近小区：青溪苑」） */
let displayOverrideTitle = "";
/** 逆地理失败且 ≤200m 无本地锚点时，允许在此坐标上手填名称兜底 */
let manualFallbackCenter: [number, number] | null = null;
/** 当前中心若来自误差 >300m 的粗定位，标记为 true 以跳过 500m 自动匹配 */
let suppressHistoryForCoarse = false;
/**
 * 程序化移动（setCenter / setZoom / setZoomAndCenter）的保护窗口到什么时候为止。
 * 用时间窗口而不是布尔开关：AMap 一次 setCenter 可能连发多组 movestart/moveend，
 * 布尔开关会在第一个事件就被消费掉，后面的还会触发重复识别。
 */
let programmaticUntil = 0;
/** 上一次真实请求高德的时间戳，用于节流 */
let lastRequestAt = 0;
/** 连续失败次数与退避截止时间（保护配额，避免错误时死循环刷请求） */
let consecutiveFailures = 0;
let backoffUntil = 0;
/** 运行时请求计数（只记次数，不存坐标/Key） */
const mapMetrics = {
  geocode: 0,
  poi: 0,
  poiSkipped: 0,
  localSearch: 0,
  cacheHit: 0,
  cacheMiss: 0,
  throttled: 0,
  failures: 0,
};
if (typeof window !== "undefined") {
  (window as unknown as { __mapMetrics?: typeof mapMetrics }).__mapMetrics = mapMetrics;
}
/** 按名称搜索命中了几个结果（>1 时提示用户核对同名小区） */
let searchCandidateCount = 0;
/** 同名小区的候选项，供用户在面板里点选（最多 5 条） */
let candidateList: NearbyPoi[] = [];
/** 上一次「定位」的误差（米）。识别完成后会并入提示，让用户知道蓝点有多准。 */
let lastLocateAccuracy: number | null = null;
/** 当前选中的城市（默认上海） */
let activeCity = defaultCity();

/** 标记接下来这段时间内的地图移动属于程序化行为，不要触发逆地理识别。 */
function markProgrammaticMove(windowMs = 400): void {
  programmaticUntil = Date.now() + windowMs;
}

function isProgrammaticMove(): boolean {
  return Date.now() < programmaticUntil;
}
let onPickHandler: ((place: PickedLocation) => void) | null = null;
let phase: Phase = "opening";

const MARKUP = `
<div class="mp-head">
  <button type="button" class="mp-close" data-mp="close" aria-label="关闭地图">×</button>
  <form class="mp-search" data-mp="form" role="search">
    <span class="mp-search-icon" aria-hidden="true">⌕</span>
    <input id="mp-query" name="query" placeholder="搜索小区名称" autocomplete="off" maxlength="60" aria-label="搜索小区名称">
    <button type="submit">搜索</button>
  </form>
  <select class="mp-city" data-mp="city" aria-label="切换城市">
    ${CITIES.map((city) => `<option value="${city.name}">${city.name}</option>`).join("")}
  </select>
</div>
<div class="mp-body">
  <div class="mp-canvas" id="mp-canvas"></div>
  <div class="mp-cross" aria-hidden="true"><span></span></div>
  <div class="mp-tip" id="mp-tip" role="status" aria-live="polite">拖动地图，把准星对准小区</div>
  <button type="button" class="mp-locate" data-mp="locate" aria-label="定位到我的位置">
    <span class="mp-locate-icon" aria-hidden="true">◎</span><span>定位</span>
  </button>
</div>
<div class="mp-sheet">
  <p class="mp-eyebrow">小区位置</p>
  <strong class="mp-name" id="mp-name">正在准备地图…</strong>
  <p class="mp-address" id="mp-address"></p>
  <p class="mp-meta" id="mp-meta"></p>
  <div class="mp-manual-wrap" id="mp-manual-wrap" hidden>
    <input id="mp-manual" class="mp-manual-input" placeholder="未自动识别，可手填此处小区或位置名称" maxlength="60" autocomplete="off" aria-label="手动填写此处位置名称">
  </div>
  <div class="mp-candidates" id="mp-candidates"></div>
  <div class="mp-history" id="mp-history" role="status" aria-live="polite"></div>
  <button type="button" class="mp-use" data-mp="use" disabled>使用这个位置</button>
  <p class="mp-note">高德根据地图坐标查询小区，不会收到照片。位置仅用于确认小区。</p>
</div>
`;

const VIEWER_MARKUP = `
<div class="mv-head">
  <button type="button" class="mp-close" data-mv="close" aria-label="关闭位置">×</button>
  <h2>小区位置</h2>
  <span></span>
</div>
<div class="mv-body"><div class="mv-canvas" id="mv-canvas"></div></div>
<div class="mv-sheet">
  <p class="mp-eyebrow">小区标签</p>
  <strong class="mp-name" id="mv-label"></strong>
  <p class="mp-address" id="mv-address"></p>
  <p class="mp-note">这是你给这套房打的标签和位置，报告会一起保留，方便回看。</p>
  <button type="button" class="mp-use" data-mv="close">关闭</button>
</div>
`;

function $(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

function escapeText(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function setPhase(next: Phase): void {
  phase = next;
  const tip = document.getElementById("mp-tip");
  if (!tip) return;
  tip.hidden = next !== "ready" && next !== "resolving" && next !== "failed";
}

function setMessage(text: string, tone: "hint" | "error" = "hint"): void {
  const tip = document.getElementById("mp-tip");
  if (!tip) return;
  tip.textContent = text;
  tip.dataset.tone = tone;
}

const KIND_LABEL: Record<SpatialMatch["kind"], string> = {
  entity: "小区本体",
  member: "联合项目成员点",
  address: "地址点位",
};

/**
 * 选点面板里的「周边 500 米内历史记录」。
 *
 * 三条纪律：
 *   1. 索引还没加载好时显示"正在匹配"，不能显示"未匹配"——那是假信息；
 *   2. 距离一律用直线距离，且写明"非步行距离"；
 *   3. 未命中必须带免责声明，和报告页口径一致。
 */
function renderHistory(center: [number, number] | null): void {
  const box = document.getElementById("mp-history");
  if (!box) return;
  if (!activeCity.hasLibrary) {
    box.innerHTML = `<p class="mp-history-note">${escapeText(activeCity.name)}暂无历史资料库，地图选点仍可正常使用（历史记录目前仅覆盖上海）。</p>`;
    return;
  }
  if (!center) {
    box.innerHTML = "";
    return;
  }
  if (suppressHistoryForCoarse) {
    box.innerHTML = '<p class="mp-history-note">当前定位误差超过 300 米，为避免误导已暂停自动匹配周边 500 米记录；拖动准星选定位置后即可查看。</p>';
    return;
  }
  const runtimeState = spatialStatus();
  if (runtimeState === "unavailable") {
    box.innerHTML = "";
    return;
  }
  if (runtimeState !== "ready" || spatialSnapshot() === null) {
    box.innerHTML = '<p class="mp-history-note">正在匹配周边历史记录…</p>';
    return;
  }
  const matches = findNearbySync({
    lng: center[0],
    lat: center[1],
    radiusM: HISTORY_RADIUS_M,
    limit: 5,
    city: activeCity.name,
  });
  if (matches.length === 0) {
    box.innerHTML = `<p class="mp-history-note">周边 ${HISTORY_RADIUS_M} 米内未匹配到历史记录。未匹配不等于没有风险。</p>`;
    return;
  }
  const rows = matches.map((match) => `<li>
      <strong>${escapeText(match.communityName)}</strong>
      <span class="mp-history-meta">${escapeText(match.district)} · 距选点 ${formatDistance(match.distanceMeters)}（直线）${match.distanceMeters >= 450 ? " · 接近 500 米边界" : ""} · ${KIND_LABEL[match.kind]} · ${match.confidence === "verified" ? "坐标已核验" : "区县一致匹配"}</span>
    </li>`).join("");
  box.innerHTML = `<p class="mp-history-title">周边 ${HISTORY_RADIUS_M} 米内历史记录 · ${matches.length} 条</p>
    <ul class="mp-history-list">${rows}</ul>
    <p class="mp-history-note">历史资料，不代表当前状态；未命中不等于没有风险。</p>`;
}

// 索引是异步加载的：就绪后补渲染一次，避免"正在匹配…"一直停在那里。
onSpatialReady(() => {
  const center = pickedCenter ?? lastResolvedCenter;
  if (center) renderHistory(center);
});

/**
 * 同名小区候选列表。
 *
 * 上海「新城花园」「绿洲花园」这类名字，一搜就是好几个区都有。只取第一个必错，
 * 所以命中多个时把结果列出来，让用户点着核对——点击后地图移过去并重新识别。
 */
function renderCandidates(): void {
  const box = document.getElementById("mp-candidates");
  if (!box) return;
  if (candidateList.length === 0) {
    box.innerHTML = "";
    return;
  }
  const rows = candidateList.map((poi, index) => {
    const address = Array.isArray(poi.address) ? poi.address.join("") : (poi.address ?? "");
    const meta = [poi.adname ?? "", address].filter(Boolean).join(" · ");
    return `<li><button type="button" data-mp="candidate" data-cand-index="${index}">
      <strong>${escapeText(poi.name ?? "")}</strong>
      ${meta ? `<span class="mp-cand-meta">${escapeText(meta)}</span>` : ""}
    </button></li>`;
  }).join("");
  box.innerHTML = `<p class="mp-cand-title">命中 ${candidateList.length} 个结果，点一个核对位置</p>
    <ul class="mp-cand-list">${rows}</ul>`;
}

function setUseButton(enabled: boolean, label = "使用这个位置"): void {
  const use = document.querySelector<HTMLButtonElement>('[data-mp="use"]');
  if (!use) return;
  use.disabled = !enabled;
  use.textContent = label;
}

function toggleManualInput(visible: boolean): void {
  const wrap = document.getElementById("mp-manual-wrap");
  if (!wrap) return;
  wrap.hidden = !visible;
  if (!visible) {
    const input = document.getElementById("mp-manual") as HTMLInputElement | null;
    if (input) input.value = "";
  }
}

function scheduleRealtimeHistory(center: [number, number]): void {
  lastResolvedCenter = center;
  if (historyRaf) return;
  historyRaf = window.requestAnimationFrame(() => {
    historyRaf = 0;
    if (lastResolvedCenter) renderHistory(lastResolvedCenter);
  });
}

function enterMovingState(): void {
  picked = null;
  pickedCenter = null;
  namingSourceLabel = "";
  displayOverrideTitle = "";
  manualFallbackCenter = null;
  suppressHistoryForCoarse = false;
  toggleManualInput(false);
  const nameEl = document.getElementById("mp-name");
  const addressEl = document.getElementById("mp-address");
  const metaEl = document.getElementById("mp-meta");
  if (nameEl) nameEl.textContent = "拖动中，松手识别小区…";
  if (addressEl) addressEl.textContent = "";
  if (metaEl) metaEl.textContent = "";
  setUseButton(false, "松手后识别小区名…");
}

function renderPlace(): void {
  const nameEl = document.getElementById("mp-name") as HTMLElement | null;
  const addressEl = document.getElementById("mp-address") as HTMLElement | null;
  const metaEl = document.getElementById("mp-meta") as HTMLElement | null;
  if (!nameEl || !addressEl || !metaEl) return;
  const place = picked && hasUsablePlace(picked) ? picked : null;
  if (place) {
    toggleManualInput(false);
    nameEl.textContent = displayOverrideTitle || place.communityName || place.address || "已识别位置";
    addressEl.textContent = [place.city, place.district, place.address].filter(Boolean).join(" · ");
    const source = namingSourceLabel || "高德识别";
    const how = place.precision === "area" ? "命中小区的面" : place.precision === "nearby" ? "附近住宅点" : "只有门牌地址";
    const detail = namingSourceLabel.startsWith("本地资料库")
      ? `识别来源：${source}`
      : (place.distance != null ? `识别来源：${source} · ${how}（距准星约 ${Math.round(place.distance)} 米）` : `识别来源：${source} · ${how}`);
    metaEl.textContent = detail;
    setUseButton(true, "使用这个位置");
    if (pickedCenter) renderHistory(pickedCenter);
  } else if (manualFallbackCenter) {
    nameEl.textContent = "暂未自动识别到小区名";
    addressEl.textContent = `${activeCity.name} · 可拖动准星重试，或在下方手动输入此处名称`;
    metaEl.textContent = "周边 200 米内无本地收录锚点，不自动套用远处小区名";
    toggleManualInput(true);
    const manualInput = document.getElementById("mp-manual") as HTMLInputElement | null;
    const hasManual = Boolean(manualInput?.value.trim());
    setUseButton(true, hasManual ? "使用这个位置" : "输入名称后使用这个位置");
    renderHistory(manualFallbackCenter);
  } else {
    toggleManualInput(false);
    nameEl.textContent = "还没有识别到小区";
    addressEl.textContent = "";
    metaEl.textContent = "";
    setUseButton(false, "使用这个位置");
    renderHistory(lastResolvedCenter);
  }
}

/**
 * 结束一次"打开会话"：清掉所有在途请求与临时状态，但**不销毁地图实例**。
 * 地图实例跨开关复用（二次打开几乎瞬时），只有换 Key / 页面卸载时才 disposeMap()。
 */
function resetSession(): void {
  window.clearTimeout(debounce);
  debounce = 0;
  window.clearTimeout(throttleTimer);
  throttleTimer = 0;
  if (historyRaf) {
    window.cancelAnimationFrame(historyRaf);
    historyRaf = 0;
  }
  window.clearTimeout(searchTimer);
  searchTimer = 0;
  searchInFlight = false;
  searchToken += 1;
  // 作废任何在途的地图初始化
  mapToken += 1;
  locateController?.abort();
  locateController = null;
  resolveToken += 1;
  programmaticUntil = 0;
  pickedCenter = null;
  lastResolvedCenter = null;
  namingSourceLabel = "";
  displayOverrideTitle = "";
  manualFallbackCenter = null;
  suppressHistoryForCoarse = false;
  lastLocateAccuracy = null;
  searchCandidateCount = 0;
  candidateList = [];
  renderCandidates();
}

/** 真正销毁地图实例（换 Key、页面卸载时用）。 */
function disposeMap(): void {
  resetSession();
  try {
    map?.destroy();
  } catch {
    /* 已经销毁过就算了 */
  }
  map = null;
  namespaceRef = null;
  geocoderRef = null;
  searcherRef = null;
  nearbySearcherRef = null;
  myMarker = null;
  accuracyRing = null;
  pinnedMarker = null;
}

/** 周边住宅 POI → resolvePlace 需要的形态。距离一律按「本次识别的中心」重算。 */
function residentialPoisFromHits(hits: readonly NearbyCommunityHit[], center: [number, number]): ResidentialPoi[] {
  return hits.map((hit) => ({
    name: hit.name,
    distance: typeof hit.lng === "number" && typeof hit.lat === "number"
      ? distanceMeters(center[0], center[1], hit.lng, hit.lat)
      : (hit.distance ?? Number.POSITIVE_INFINITY),
    type: hit.type,
  }));
}

function applyDegradedNaming(center: [number, number], basePlace?: PickedPlace | null): boolean {
  if (activeCity.hasLibrary && spatialSnapshot() !== null) {
    const localNear = findNearbySync({
      lng: center[0],
      lat: center[1],
      radiusM: 200,
      limit: 1,
      city: activeCity.name,
    });
    const fallback = degradedLocalFallback(localNear, {
      city: basePlace?.city || activeCity.name,
      district: basePlace?.district,
      address: basePlace?.address,
    });
    if (fallback) {
      picked = fallback.place;
      pickedCenter = center;
      namingSourceLabel = fallback.sourceLabel;
      displayOverrideTitle = fallback.displayTitle;
      manualFallbackCenter = null;
      return true;
    }
  }
  if (basePlace && hasUsablePlace(basePlace)) {
    picked = basePlace;
    pickedCenter = center;
    namingSourceLabel = "高德识别";
    displayOverrideTitle = "";
    manualFallbackCenter = null;
    return true;
  }
  picked = null;
  pickedCenter = null;
  namingSourceLabel = "";
  displayOverrideTitle = "";
  manualFallbackCenter = center;
  return false;
}

function applyResolve(snapshot: ResolveSnapshot): void {
  const place = resolvePlace(snapshot.regeocode, residentialPoisFromHits(snapshot.hits, snapshot.center));
  lastResolvedCenter = snapshot.center;
  if (place && place.communityName) {
    picked = place;
    pickedCenter = snapshot.center;
    namingSourceLabel = "高德识别";
    displayOverrideTitle = "";
    manualFallbackCenter = null;
  } else {
    applyDegradedNaming(snapshot.center, place);
  }
  renderPlace();
  if (!pickedCenter) renderHistory(snapshot.center);
  setPhase("ready");
  if (picked) {
    const accuracyNote = lastLocateAccuracy === null ? "" : `（定位误差约 ${lastLocateAccuracy} 米）`;
    setMessage(searchCandidateCount > 1
      ? `命中 ${searchCandidateCount} 个同名结果${accuracyNote}，请核对下方名称与地址`
      : `确认无误后点下方按钮${accuracyNote}`);
    lastLocateAccuracy = null;
  } else {
    lastLocateAccuracy = null;
    setMessage("这个位置附近未自动识别到小区名，可拖动准星重试或在下方手填名称。", "error");
  }
}

function resolveAt(lng: number, lat: number): void {
  // 通道 1（本地 500m 历史）：0 网络、立即渲染，绝不等高德逆地理或节流定时器
  lastResolvedCenter = [lng, lat];
  renderHistory([lng, lat]);

  if (!geocoderRef) {
    applyDegradedNaming([lng, lat], null);
    renderPlace();
    return;
  }
  const token = ++resolveToken;
  window.clearTimeout(throttleTimer);
  throttleTimer = 0;

  // 网格缓存：绕同一栋楼反复拖动时不再消耗高德配额，但坐标必须用本次准星 [lng, lat]。
  const cached = resolveCache.get({ lng, lat });
  if (cached) {
    mapMetrics.cacheHit += 1;
    applyResolve({ ...cached, center: [lng, lat] });
    return;
  }
  mapMetrics.cacheMiss += 1;

  // 通道 2 进入 settling：旧名称作废，按钮禁用显示「正在识别小区名…」
  picked = null;
  pickedCenter = null;
  manualFallbackCenter = null;
  toggleManualInput(false);
  const nameEl = document.getElementById("mp-name");
  if (nameEl) nameEl.textContent = "正在识别小区名…";
  setUseButton(false, "正在识别小区名…");
  setPhase("resolving");
  setMessage("正在识别这个位置…");

  // 节流 + 失败退避：连续请求之间至少隔 MIN_REQUEST_GAP_MS，失败时指数退避（最多 8 秒）。
  const nextAllowedAt = Math.max(lastRequestAt + MIN_REQUEST_GAP_MS, backoffUntil);
  const wait = Math.max(0, nextAllowedAt - Date.now());
  if (wait > 0) {
    mapMetrics.throttled += 1;
    throttleTimer = window.setTimeout(() => {
      throttleTimer = 0;
      if (token === resolveToken) fetchResolve(lng, lat, token);
    }, wait);
    return;
  }
  fetchResolve(lng, lat, token);
}

function fetchResolve(lng: number, lat: number, token: number): void {
  const geocoder = geocoderRef;
  const namespace = namespaceRef;
  if (!geocoder || !namespace) return;
  lastRequestAt = Date.now();
  mapMetrics.geocode += 1;

  geocoder.getAddress([lng, lat], (status, result) => {
    if (token !== resolveToken) return;
    if (status !== "complete") {
      const hasFallback = applyDegradedNaming([lng, lat], null);
      renderPlace();
      setPhase("ready");
      if (status === "error") {
        consecutiveFailures += 1;
        mapMetrics.failures += 1;
        const delay = Math.min(8_000, 1_000 * 2 ** (consecutiveFailures - 1));
        backoffUntil = Date.now() + delay;
        setMessage(
          hasFallback
            ? "高德接口受限，已用 200 米内本地资料库辅助命名；请核对后使用。"
            : "高德接口暂时繁忙或受限，可在下方手动输入位置名称或直接搜索小区名。",
          "error",
        );
      } else {
        consecutiveFailures = 0;
        backoffUntil = 0;
        setMessage("这个点没有查到地名，请拖动到小区内部或在下方手填名称。", "error");
      }
      return;
    }
    consecutiveFailures = 0;
    backoffUntil = 0;
    const regeocode = result.regeocode ?? null;
    const regeoHits = hitsFromRegeocode(regeocode, [lng, lat]);
    // 条件化 PlaceSearch：regeocode.pois 已含合格带坐标住宅点时省掉第 2 次网络请求
    if (!needsFallbackPlaceSearch(regeocode, regeoHits)) {
      mapMetrics.poiSkipped += 1;
      const snapshot: ResolveSnapshot = { regeocode, hits: regeoHits, center: [lng, lat] };
      resolveCache.set({ lng, lat }, snapshot);
      applyResolve(snapshot);
      return;
    }
    mapMetrics.poi += 1;
    void searchNearbyCommunities(namespace, [lng, lat], 300, 10, nearbySearcherRef).then((hits) => {
      if (token !== resolveToken) return;
      const mergedHits = hits.length > 0 ? hits : regeoHits;
      const snapshot: ResolveSnapshot = { regeocode, hits: mergedHits, center: [lng, lat] };
      resolveCache.set({ lng, lat }, snapshot);
      applyResolve(snapshot);
    });
  });
}

async function locateMe(): Promise<void> {
  const namespace = namespaceRef;
  const current = map;
  if (!namespace || !current) return;
  const token = mapToken;
  locateController?.abort();
  const controller = new AbortController();
  locateController = controller;
  setMessage("正在定位…");
  // 快路径预览（maximumAge <= 15s，严格按 accuracy 分级门控）：有近期缓存定位时先移蓝点，后台继续精修
  let previewApplied = false;
  if (typeof navigator !== "undefined" && navigator.geolocation?.getCurrentPosition) {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (controller.signal.aborted || token !== mapToken || map !== current || previewApplied) return;
        const acc = Math.round(pos.coords.accuracy);
        if (!Number.isFinite(acc) || acc <= 0 || acc > MAX_SPATIAL_ACCURACY_M) return;
        previewApplied = true;
        void toAmapPosition(namespace, { lng: pos.coords.longitude, lat: pos.coords.latitude, accuracy: acc }).then((pt) => {
          if (controller.signal.aborted || token !== mapToken || map !== current) return;
          markProgrammaticMove(450);
          current.setCenter(pt);
          current.setZoom(17);
          scheduleRealtimeHistory(pt);
          setMessage(`已读取近 15 秒内位置（误差约 ${acc} 米，可能不是当前位置），正在精修…`);
        });
      },
      () => {},
      { enableHighAccuracy: false, maximumAge: 15_000, timeout: 1_200 },
    );
  }
  try {
    // 室内/桌面信号弱时追加一次粗定位兜底（默认关闭的 two-phase 策略）。
    const { samples, errorCode, quality } = await collectPosition(
      { maxSamples: 3, maxWaitMs: 3_500, coarseFallback: true },
      controller.signal,
    );
    if (controller.signal.aborted || token !== mapToken || map !== current) return;
    if (samples.length === 0) {
      setPhase("ready");
      const insecure = typeof window !== "undefined" && window.isSecureContext === false;
      const tip = insecure
        ? "当前页面不是 HTTPS 安全环境，浏览器禁用了定位。请拖动地图或直接搜索小区名。"
        : errorCode === 1
          ? "浏览器拒绝了定位权限。请在地址栏的锁形图标里允许定位，或直接搜索小区名。"
          : errorCode === 3
            ? "定位超时（室内 GPS 信号较弱）。请拖动地图把准星对准小区，或直接搜索小区名。"
            : "拿不到当前位置（室内信号可能较弱）。请拖动地图手动选点，或直接搜索小区名。";
      setMessage(tip, "error");
      return;
    }
    const merged = combineSamples(samples);
    if (!merged) {
      setPhase("ready");
      setMessage("定位结果不可用，请直接搜索小区名。", "error");
      return;
    }
    const position = await toAmapPosition(namespace, merged);
    if (controller.signal.aborted || token !== mapToken || map !== current) return;
    if (myMarker) {
      myMarker.setPosition?.(position);
    } else {
      const dot = new namespace.Marker({
        position,
        anchor: "center",
        zIndex: 220,
        bubble: false,
        content: '<div class="mp-dot" title="我的位置"></div>',
      });
      current.add(dot);
      myMarker = dot;
    }
    if (merged.accuracy >= 5) {
      if (accuracyRing) {
        accuracyRing.setCenter?.(position);
        accuracyRing.setRadius?.(merged.accuracy);
      } else {
        const ring = new namespace.Circle({
          center: position,
          radius: merged.accuracy,
          strokeColor: "#1a6ee0",
          strokeWeight: 1,
          strokeOpacity: 0.5,
          fillColor: "#1a6ee0",
          fillOpacity: 0.08,
          zIndex: 210,
          bubble: false,
        });
        current.add(ring);
        accuracyRing = ring;
      }
    }
    lastLocateAccuracy = merged.accuracy;
    suppressHistoryForCoarse = merged.accuracy > MAX_SPATIAL_ACCURACY_M;
    markProgrammaticMove(600);
    current.setCenter(position);
    current.setZoom(17);
    current.resize();
    if (suppressHistoryForCoarse) {
      lastResolvedCenter = position;
      picked = null;
      pickedCenter = null;
      manualFallbackCenter = position;
      renderPlace();
      renderHistory(position);
    } else if (quality === "poor") {
      // >100m 不自动回填名称，但 ≤300m 仍展示本地 500m 历史记录并引导手动选点
      lastResolvedCenter = position;
      picked = null;
      pickedCenter = null;
      manualFallbackCenter = position;
      renderPlace();
      renderHistory(position);
    } else {
      resolveAt(position[0], position[1]);
    }
    setPhase("ready");
    setMessage(
      quality === "poor"
        ? `定位偏差较大（误差约 ${merged.accuracy} 米）。画面已移到蓝点，建议拖动准星手动选点或直接搜索小区名。`
        : `已定位到你的位置（误差约 ${merged.accuracy} 米）。蓝点是你本人，拖动地图不会移动它。`,
    );
  } catch (error) {
    if (controller.signal.aborted || token !== mapToken || map !== current) return;
    setPhase("ready");
    setMessage(error instanceof Error ? error.message : "定位失败，请直接搜索小区名。", "error");
  } finally {
    if (locateController === controller) locateController = null;
  }
}

function pinSearchPoint(position: [number, number]): void {
  const namespace = namespaceRef;
  const current = map;
  if (!namespace || !current) return;
  if (pinnedMarker) {
    pinnedMarker.setPosition?.(position);
    return;
  }
  const pin = new namespace.Marker({
    position,
    anchor: "bottom-center",
    zIndex: 230,
    bubble: false,
    content: '<div class="mp-pin" title="搜索到的位置"></div>',
  });
  current.add(pin);
  pinnedMarker = pin;
}

function applyLocalSearchHit(hit: LocalSearchHit, totalCount: number): void {
  const current = map;
  if (!current) return;
  suppressHistoryForCoarse = false;
  markProgrammaticMove(600);
  current.setCenter([hit.lng, hit.lat]);
  current.setZoom(17);
  pinSearchPoint([hit.lng, hit.lat]);

  lastResolvedCenter = [hit.lng, hit.lat];
  picked = {
    city: hit.city || activeCity.name,
    district: hit.district || "",
    address: hit.address || "",
    communityName: hit.name,
    distance: 0,
    precision: "area",
  };
  pickedCenter = [hit.lng, hit.lat];
  namingSourceLabel = "本地资料库";
  displayOverrideTitle = "";
  manualFallbackCenter = null;
  renderPlace();
  renderHistory([hit.lng, hit.lat]);
  setPhase("ready");
  setMessage(
    totalCount > 1
      ? `本地资料库命中 ${totalCount} 个结果，请核对下方名称与区域`
      : "已从本地资料库定位到该小区，确认无误后点下方按钮",
  );
}

function runSearch(keyword: string): void {
  const search = searcherRef;
  const current = map;
  if (!current) return;
  const query = keyword.trim();
  if (!query) return;

  // 优先走本地模糊索引 + 本地锚点：库内小区 0 网络秒飞点，库外才回退高德 PlaceSearch
  const localApi = (window as unknown as {
    HomeSafeLocalSearch?: { searchWithCoords?(q: string, city: string): LocalSearchHit[] };
  }).HomeSafeLocalSearch;
  const localHits = localApi?.searchWithCoords ? localApi.searchWithCoords(query, activeCity.name) : [];
  if (localHits.length > 0) {
    mapMetrics.localSearch += 1;
    lastLocateAccuracy = null;
    searchCandidateCount = localHits.length;
    candidateList = localHits.length > 1
      ? localHits.slice(0, 5).map((h) => ({
          name: h.name,
          adname: h.district,
          address: h.address,
          cityname: h.city,
          location: { lng: h.lng, lat: h.lat },
        }))
      : [];
    renderCandidates();
    applyLocalSearchHit(localHits[0], localHits.length);
    return;
  }

  if (!search) return;
  // 防连点：连按搜索会并发多个 search，回调乱序还会把地图拽来拽去。
  if (searchInFlight) return;
  const token = mapToken;
  const reqToken = ++searchToken;
  searchInFlight = true;
  window.clearTimeout(searchTimer);
  // 兜底解锁：回调万一不来（断网/插件异常），也不能让按钮永久失效。
  searchTimer = window.setTimeout(() => {
    if (reqToken === searchToken) searchInFlight = false;
  }, 8_000);
  setPhase("resolving");
  setMessage(`正在${activeCity.name}搜索「${query}」…`);
  lastLocateAccuracy = null;
  search.search(query, (status, result) => {
    if (token !== mapToken || reqToken !== searchToken || map !== current) return;
    searchInFlight = false;
    window.clearTimeout(searchTimer);
    const pois = (status === "complete" ? (result.poiList?.pois ?? []) : []).filter((item) => item.location);
    const poi = pois[0];
    if (!poi?.location) {
      candidateList = [];
      renderCandidates();
      setPhase("ready");
      setMessage(
        status === "error"
          ? "高德搜索暂时不可用，请稍后重试或直接拖动地图。"
          : "没有搜到这个小区，换个关键词或直接拖动地图。",
        "error",
      );
      return;
    }
    // 同名小区很常见：命中多个时列出来让用户核对，而不是默默取第一个。
    searchCandidateCount = pois.length;
    candidateList = pois.length > 1 ? pois.slice(0, 5) : [];
    renderCandidates();
    // 程序化移动：不要让 setCenter 引发的 moveend 再触发一次识别（省一半配额）。
    markProgrammaticMove(600);
    current.setCenter([poi.location.lng, poi.location.lat]);
    current.setZoom(17);
    pinSearchPoint([poi.location.lng, poi.location.lat]);
    resolveAt(poi.location.lng, poi.location.lat);
  });
}

function onMoved(): void {
  window.clearTimeout(debounce);
  // 程序化移动（搜索定位、切换城市、定位）自带一次显式识别，这里必须让路。
  if (isProgrammaticMove()) return;
  debounce = window.setTimeout(() => {
    const current = map;
    if (!current) return;
    const center = current.getCenter();
    resolveAt(center.lng, center.lat);
  }, SETTLE_MS);
}

function syncCityServices(namespace: AmapNamespace, city: CityConfig): void {
  // 城市约束：不给 city/citylimit，同名小区会先命中外地的点。radius=300 与周边住宅检索半径对齐。
  geocoderRef = new namespace.Geocoder({ extensions: "all", radius: 300, city: city.name });
  searcherRef = new namespace.PlaceSearch({
    type: "住宅区",
    pageSize: 10,
    extensions: "base",
    city: city.name,
    citylimit: true,
  });
  nearbySearcherRef = new namespace.PlaceSearch({
    type: "住宅区",
    pageSize: 20,
    extensions: "base",
  });
}

function showMapUnavailable(reason: string): void {
  setPhase("failed");
  setMessage(reason, "error");
  const nameEl = document.getElementById("mp-name");
  const addressEl = document.getElementById("mp-address");
  const metaEl = document.getElementById("mp-meta");
  if (nameEl) nameEl.textContent = "地图暂不可用";
  if (addressEl) addressEl.textContent = "可直接关闭此弹窗，在页面手动填写或搜索小区名称。";
  if (metaEl) metaEl.textContent = "";
}

async function ensureMap(): Promise<AmapMap | null> {
  // 复用：地图实例只建一次，之后每次打开只是 resize + 重新定位。
  if (map) return map;
  // 代号：只要期间弹层被关过（resetSession 会自增），后续步骤全部作废。
  const token = ++mapToken;
  setPhase("opening");
  setMessage("正在准备地图…");
  if (!isAmapConfigured()) {
    showMapUnavailable("尚未配置高德地图 Key。请先按 docs/map-setup.md 填好 .env.local，或直接搜索小区名。");
    return null;
  }
  try {
    const namespace = await loadAmap();
    if (token !== mapToken) return null;
    namespaceRef = namespace;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (token !== mapToken) return null;
    const canvas = $("mp-canvas");
    if (!canvas) throw new Error("地图容器没有就绪，请重试");
    const instance = new namespace.Map(canvas, {
      zoom: activeCity.zoom,
      center: activeCity.center,
      viewMode: "2D",
      resizeEnable: true,
    });
    // 建图本身也可能跨过一个 await：如果这时已经关掉了，马上销毁，别把实例留在内存里。
    if (token !== mapToken) {
      try {
        instance.destroy();
      } catch {
        /* 已经销毁过就算了 */
      }
      return null;
    }
    map = instance;
    syncCityServices(namespace, activeCity);
    instance.on("movestart", () => {
      // 程序化移动（搜索定位/切城市/定位）不打断提示文案，也不作废在途识别。
      if (isProgrammaticMove()) return;
      window.clearTimeout(debounce);
      window.clearTimeout(throttleTimer);
      throttleTimer = 0;
      lastLocateAccuracy = null;
      resolveToken += 1;
      searchCandidateCount = 0;
      candidateList = [];
      renderCandidates();
      // 立即作废旧 picked / pickedCenter 并禁用确认按钮，严防拖动未识别完时提交旧点
      enterMovingState();
      setPhase("ready");
      setMessage("松开手后识别小区名；下方周边 500 米记录实时更新");
    });
    instance.on("mapmove", () => {
      const c = instance.getCenter();
      if (c && Number.isFinite(c.lng) && Number.isFinite(c.lat)) {
        scheduleRealtimeHistory([c.lng, c.lat]);
      }
    });
    instance.on("moveend", onMoved);
    setPhase("ready");
    return instance;
  } catch (error) {
    if (token !== mapToken) return null;
    showMapUnavailable(error instanceof Error ? error.message : "地图加载失败");
    return null;
  }
}

/** 每次打开弹层时调用：复用地图、矫正尺寸，再按需要定位或识别。 */
async function initMap(
  options: Pick<OpenLocationPickerOptions, "initial" | "center"> & { cityChanged?: boolean },
): Promise<void> {
  const instance = await ensureMap();
  if (!instance) return;
  const token = mapToken;

  // 弹层刚显示，等一帧让布局稳定再 resize —— 否则会按 0 尺寸算，地图只显示一角。
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (token !== mapToken || map !== instance) return;
  instance.resize();

  const citySelect = document.querySelector<HTMLSelectElement>('[data-mp="city"]');
  if (citySelect) citySelect.value = activeCity.name;

  if (options.center && Number.isFinite(options.center[0]) && Number.isFinite(options.center[1])) {
    markProgrammaticMove(600);
    instance.setCenter(options.center);
    instance.setZoom(17);
    resolveAt(options.center[0], options.center[1]);
    return;
  }

  if (options.initial?.trim()) {
    const geocoder = geocoderRef;
    if (!geocoder) return;
    geocoder.getLocation(options.initial.trim(), (status, result) => {
      // 迟到结果直接丢弃：弹层可能已经关了，或者已经重新打开过。
      if (token !== mapToken || map !== instance) return;
      const location = status === "complete" ? result.geocodes?.[0]?.location : undefined;
      if (location) {
        markProgrammaticMove(600);
        instance.setCenter([location.lng, location.lat]);
        instance.setZoom(17);
        pinSearchPoint([location.lng, location.lat]);
        resolveAt(location.lng, location.lat);
      } else {
        resolveAt(instance.getCenter().lng, instance.getCenter().lat);
      }
    });
    return;
  }

  if (options.cityChanged) {
    if (pinnedMarker) {
      try {
        instance.remove(pinnedMarker);
      } catch {
        /* ignore */
      }
      pinnedMarker = null;
    }
    markProgrammaticMove(700);
    instance.setCenter(activeCity.center);
    instance.setZoom(activeCity.zoom);
    resolveAt(activeCity.center[0], activeCity.center[1]);
    return;
  }

  // 复用实例时以「上次停在哪儿」为起点，而不是每次把人拽回城市中心。
  const center = instance.getCenter();
  resolveAt(center.lng, center.lat);
  // 有定位权限时把画面移到本人位置（随后由 moveend 触发识别）。
  if (typeof navigator !== "undefined" && navigator.geolocation) void locateMe();
}

/** 切换城市：平滑移动视野、同步城市检索器、清空坐标缓存、重置已选位置。 */
function switchCity(city: CityConfig): void {
  if (city.name === activeCity.name) return;
  activeCity = city;
  searchToken += 1;
  searchInFlight = false;
  window.clearTimeout(searchTimer);
  searchTimer = 0;
  resolveToken += 1;
  resolveCache.clear();
  picked = null;
  pickedCenter = null;
  lastResolvedCenter = null;
  searchCandidateCount = 0;
  candidateList = [];
  renderCandidates();
  lastLocateAccuracy = null;
  renderPlace();

  const nameEl = document.getElementById("mp-name");
  const addressEl = document.getElementById("mp-address");
  if (nameEl) nameEl.textContent = `已切换到${city.name}`;
  if (addressEl) addressEl.textContent = "拖动地图把准星对准小区，或上方搜索小区名称";

  if (namespaceRef) syncCityServices(namespaceRef, city);

  const current = map;
  if (!current) return;
  if (pinnedMarker) {
    try {
      current.remove(pinnedMarker);
    } catch {
      /* ignore */
    }
    pinnedMarker = null;
  }
  markProgrammaticMove(700);
  if (typeof current.setZoomAndCenter === "function") {
    current.setZoomAndCenter(city.zoom, city.center, false, 300);
  } else {
    current.setCenter(city.center);
    current.setZoom(city.zoom);
  }
  current.resize();
  setPhase("ready");
  setMessage(city.hasLibrary
    ? `已切换到${city.name}：拖动地图，把准星对准小区`
    : `${city.name}暂无历史资料库，地图选点仍可用；历史记录仅覆盖上海。`);
}

function ensureDialog(): HTMLDialogElement {
  if (dialog) return dialog;
  const element = document.createElement("dialog");
  element.className = "mp-dialog";
  element.setAttribute("aria-label", "选择小区位置");
  element.innerHTML = MARKUP;
  document.body.appendChild(element);

  element.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const action = target.closest<HTMLElement>("[data-mp]")?.dataset.mp;
    if (action === "close") element.close();
    if (action === "locate") void locateMe();
    if (action === "candidate") {
      const index = Number(target.closest<HTMLElement>("[data-cand-index]")?.dataset.candIndex);
      const poi = candidateList[index];
      const current = map;
      if (!poi?.location || !current) return;
      markProgrammaticMove(600);
      current.setCenter([poi.location.lng, poi.location.lat]);
      current.setZoom(17);
      pinSearchPoint([poi.location.lng, poi.location.lat]);
      resolveAt(poi.location.lng, poi.location.lat);
    }
    if (action === "use") {
      if (picked && hasUsablePlace(picked) && pickedCenter) {
        const place: PickedLocation = {
          name: picked.communityName || picked.address,
          address: picked.address,
          city: picked.city,
          district: picked.district,
          // 用识别成功时的坐标，不用实时中心：拖动后立刻点击也不会名称与坐标错配。
          lng: pickedCenter[0],
          lat: pickedCenter[1],
        };
        const handler = onPickHandler;
        element.close();
        handler?.(place);
        return;
      }
      if (manualFallbackCenter) {
        const manualInput = document.getElementById("mp-manual") as HTMLInputElement | null;
        const manualName = manualInput?.value.trim() ?? "";
        if (!manualName) {
          setMessage("请先在下方输入框填写此处小区或位置名称", "error");
          manualInput?.focus();
          return;
        }
        const place: PickedLocation = {
          name: manualName,
          address: "",
          city: activeCity.name,
          district: "",
          lng: manualFallbackCenter[0],
          lat: manualFallbackCenter[1],
        };
        const handler = onPickHandler;
        element.close();
        handler?.(place);
      }
    }
  });
  element.addEventListener("input", (event) => {
    if ((event.target as HTMLElement)?.id === "mp-manual" && manualFallbackCenter) {
      const val = (event.target as HTMLInputElement).value.trim();
      setUseButton(true, val ? "使用这个位置" : "输入名称后使用这个位置");
    }
  });
  element.querySelector('[data-mp="form"]')?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.getElementById("mp-query") as HTMLInputElement | null;
    runSearch(input?.value ?? "");
  });
  element.querySelector('[data-mp="city"]')?.addEventListener("change", (event) => {
    const target = event.target as HTMLSelectElement;
    switchCity(cityByName(target.value));
  });
  element.addEventListener("close", () => {
    // 只结束会话，保留地图实例：再次打开可以立刻用。
    resetSession();
    phase = "opening";
    picked = null;
  });
  dialog = element;
  return element;
}

export function openLocationPicker(options: OpenLocationPickerOptions): void {
  void primeSpatial();
  const element = ensureDialog();
  onPickHandler = options.onPick;
  let cityChanged = false;
  if (options.city?.trim()) {
    const requested = cityByName(options.city);
    if (requested.name !== activeCity.name) {
      activeCity = requested;
      cityChanged = true;
      resolveCache.clear();
      if (namespaceRef) syncCityServices(namespaceRef, requested);
    }
  }
  picked = null;
  pickedCenter = null;
  lastResolvedCenter = null;
  searchCandidateCount = 0;
  renderPlace();
  const nameEl = document.getElementById("mp-name");
  if (nameEl) nameEl.textContent = map ? "正在识别位置…" : "正在准备地图…";
  if (!element.open) element.showModal();
  const input = document.getElementById("mp-query") as HTMLInputElement | null;
  if (input) input.value = options.initial?.trim() ?? "";
  const citySelect = element.querySelector<HTMLSelectElement>('[data-mp="city"]');
  if (citySelect) citySelect.value = activeCity.name;
  // 只重置会话状态，地图实例复用（首帧几乎是瞬时的）。
  resetSession();
  void initMap({ initial: options.initial, center: options.center, cityChanged });
}

/**
 * 只做一次定位，不打开地图：给小区标签的「使用当前位置」用。
 * 返回坐标、精度和附近小区候选，由界面决定怎么填名字。
 */
export async function locateCurrent(options: LocateOptions = {}): Promise<LocatedPlace> {
  // SDK 加载与浏览器定位并发执行，消除首开串行等待
  const [namespace, { samples, errorCode, quality }] = await Promise.all([
    loadAmap(),
    collectPosition({ maxSamples: 3, maxWaitMs: 3_500, coarseFallback: true }, options.signal),
  ]);
  if (options.signal?.aborted) {
    throw new DOMException("已取消", "AbortError");
  }
  if (samples.length === 0) {
    const error = new Error(errorCode === 1 ? "浏览器拒绝了定位权限" : "拿不到当前位置");
    (error as Error & { code?: number }).code = errorCode;
    throw error;
  }
  const merged = combineSamples(samples);
  if (!merged) throw new Error("定位结果不可用");
  const center = await toAmapPosition(namespace, merged);
  if (options.signal?.aborted) {
    throw new DOMException("已取消", "AbortError");
  }
  mapMetrics.geocode += 1;
  const geocoder = new namespace.Geocoder({ extensions: "all", radius: 300, city: activeCity.name });
  const regeocode = await new Promise<RegeocodeResult | null>((resolve) => {
    const timer = window.setTimeout(() => resolve(null), options.requestTimeoutMs ?? 5_000);
    geocoder.getAddress(center, (status, result) => {
      window.clearTimeout(timer);
      resolve(status === "complete" ? result.regeocode ?? null : null);
    });
  });

  // 精度差到 poor（>100 米）时**不自动回填小区名**，也跳过周边 POI 请求省一次配额：
  // 那个"最近的小区"很可能就是隔壁楼，只保留坐标供「在地图上手动选点」就近打开。
  if (quality === "poor") {
    const place = resolvePlace(regeocode, []);
    return {
      name: "",
      address: place?.address || "",
      city: place?.city || "",
      district: place?.district || "",
      lng: center[0],
      lat: center[1],
      accuracy: merged.accuracy,
      quality,
      candidates: [],
    };
  }

  const regeoHits = hitsFromRegeocode(regeocode, center);
  let candidates: NearbyCommunityHit[];
  if (!needsFallbackPlaceSearch(regeocode, regeoHits) && regeoHits.length >= 2) {
    mapMetrics.poiSkipped += 1;
    candidates = regeoHits.slice(0, 5);
  } else {
    mapMetrics.poi += 1;
    candidates = await searchNearbyCommunities(namespace, center, 2_000, 5, null, options.requestTimeoutMs);
    if (!candidates.length) candidates = regeoHits.slice(0, 5);
  }
  const pois: ResidentialPoi[] = candidates.map((item) => ({
    name: item.name,
    distance: item.distance ?? Number.POSITIVE_INFINITY,
    type: item.type,
  }));
  const place = resolvePlace(regeocode, pois);

  return {
    name: place?.communityName || candidates[0]?.name || place?.address || "",
    address: place?.address || candidates[0]?.address || "",
    city: place?.city || "",
    district: place?.district || "",
    lng: center[0],
    lat: center[1],
    accuracy: merged.accuracy,
    quality,
    candidates,
  };
}

/* ---------------- 位置回看 ---------------- */

let viewer: HTMLDialogElement | null = null;
let viewerMap: AmapMap | null = null;

function ensureViewer(): HTMLDialogElement {
  if (viewer) return viewer;
  const element = document.createElement("dialog");
  element.className = "mv-dialog";
  element.setAttribute("aria-label", "小区位置");
  element.innerHTML = VIEWER_MARKUP;
  document.body.appendChild(element);
  element.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest('[data-mv="close"]')) element.close();
  });
  element.addEventListener("close", () => {
    viewerToken += 1;
    viewerMap?.destroy();
    viewerMap = null;
  });
  viewer = element;
  return element;
}

export async function openLocationViewer(options: LocationViewerOptions): Promise<void> {
  const element = ensureViewer();
  const token = ++viewerToken;
  const labelEl = document.getElementById("mv-label");
  const addressEl = document.getElementById("mv-address");
  if (labelEl) labelEl.textContent = options.label || "未命名标签";
  if (addressEl) addressEl.textContent = options.address || "";
  if (!element.open) element.showModal();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  if (token !== viewerToken) return;
  const canvas = document.getElementById("mv-canvas");
  if (!canvas) return;
  try {
    const namespace = await loadAmap();
    if (token !== viewerToken) return;
    const instance = new namespace.Map(canvas, {
      zoom: 17,
      center: [options.lng, options.lat],
      viewMode: "2D",
      resizeEnable: true,
    });
    if (token !== viewerToken) {
      try {
        instance.destroy();
      } catch {
        /* ignore */
      }
      return;
    }
    try {
      viewerMap?.destroy();
    } catch {
      /* ignore */
    }
    viewerMap = instance;
    const marker = new namespace.Marker({
      position: [options.lng, options.lat],
      anchor: "bottom-center",
      zIndex: 200,
      bubble: false,
      content: `<div class="mv-marker"><span class="mv-marker-label">${escapeText(options.label || "我的标签")}</span><span class="mv-marker-dot"></span></div>`,
    });
    instance.add(marker);
    instance.resize();
  } catch (error) {
    const addressEl2 = document.getElementById("mv-address");
    if (addressEl2) addressEl2.textContent = error instanceof Error ? error.message : "地图加载失败";
  }
}

/** 报告里只有小区名、没有坐标时，用名称反查一个位置再展示。 */
export async function openLocationViewerByName(name: string, address?: string, city?: string): Promise<boolean> {
  const namespace = await loadAmap();
  const targetCity = city?.trim() || activeCity.name;
  const geocoder = new namespace.Geocoder({ extensions: "all", radius: 300, city: targetCity });
  const district = address?.trim().split(/\s+/u)[0] || "";
  const query = district && !name.includes(district) ? `${district}${name}` : name;

  const geoOutcome = await new Promise<{ point: { lng: number; lat: number } | null; errorInfo: string | null }>((resolve) => {
    const timer = window.setTimeout(() => resolve({ point: null, errorInfo: null }), 6_000);
    geocoder.getLocation(query, (status, result) => {
      window.clearTimeout(timer);
      if (status === "error") {
        const info = typeof result === "string" ? result : (result as { info?: string } | null)?.info ?? "高德接口调用失败";
        resolve({ point: null, errorInfo: info });
        return;
      }
      const item = status === "complete" ? result.geocodes?.[0]?.location : undefined;
      resolve({
        point: item && Number.isFinite(item.lng) && Number.isFinite(item.lat) ? item : null,
        errorInfo: null,
      });
    });
  });

  if (geoOutcome.errorInfo) {
    throw new Error(`高德地图报错（${geoOutcome.errorInfo}），请检查 Key、安全密钥或域名白名单`);
  }

  let location = geoOutcome.point;
  if (!location) {
    // 地理编码查不到时，再用 PlaceSearch 兜底搜一次小区 POI
    const searcher = new namespace.PlaceSearch({
      type: "住宅区",
      pageSize: 5,
      extensions: "base",
      city: targetCity,
      citylimit: true,
    });
    location = await new Promise<{ lng: number; lat: number } | null>((resolve) => {
      const timer = window.setTimeout(() => resolve(null), 6_000);
      searcher.search(name, (status, result) => {
        window.clearTimeout(timer);
        const poi = status === "complete" ? result.poiList?.pois?.find((item) => item.location) : undefined;
        const point = poi?.location;
        resolve(point && Number.isFinite(point.lng) && Number.isFinite(point.lat) ? point : null);
      });
    });
  }

  if (!location) return false;
  await openLocationViewer({ label: name, address, lng: location.lng, lat: location.lat });
  return true;
}

export function installLocationPicker(): void {
  const scope = window as unknown as {
    HomeSafeLocationPicker?: {
      open: typeof openLocationPicker;
      locate: typeof locateCurrent;
      openViewer: typeof openLocationViewer;
      openViewerByName: typeof openLocationViewerByName;
    };
  };
  scope.HomeSafeLocationPicker = {
    open: openLocationPicker,
    locate: locateCurrent,
    openViewer: openLocationViewer,
    openViewerByName: openLocationViewerByName,
  };
  // 页面卸载时真正销毁地图实例（开关弹层时只是复用，不销毁）。
  window.addEventListener("pagehide", () => disposeMap(), { once: true });
}

export { phase };
