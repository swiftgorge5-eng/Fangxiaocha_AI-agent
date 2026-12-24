/**
 * HomeSafePhotoService：把仓库里的 C 模块（照片观察）接到队友新版前端的
 * `window.HomeSafePhotoService` 接缝上。
 *
 * 队友的 app.js 约定：
 *   service.run({ photos:[{id,name,mimeType,dataUrl,room}], signal })
 *     -> { observations:[{title,phenomenon,limitation,advice,photoIndex}], visible:[{title,text}], summary, overallScore }
 *
 * 这里多做三件事：把 dataUrl 还原成裸 base64 交给观察器、按类别翻译成人能读的
 * 风险/可见项、并且**不给分数**（我们的分数规则未校准，宁可不给，也不编一个）。
 */
import type { PhotoObservationResult } from "../core/types.internal.ts";
import type { PhotoRoom } from "../photo/prompt.ts";
import { SAFE_UNKNOWN_REASON, type CrossRoomObservation } from "../photo/validate.ts";
import { resolvePhotoRooms, UNCLASSIFIED_ROOM } from "./photo-rooms.ts";
import { verificationObservations } from "./verification.ts";

interface PhotoObservationWithRoomsResult extends PhotoObservationResult {
  photoRooms?: PhotoRoom[];
  crossRoomObservations?: CrossRoomObservation[];
  /** 后端可选的降级/异常提示字段，内容需先过安全边界才会展示。 */
  warnings?: unknown;
  degraded?: unknown;
  notice?: unknown;
}

interface ServicePhoto {
  id: string;
  name?: string;
  mimeType?: string;
  dataUrl: string;
  room?: string;
}

interface ServiceInput {
  photos: ServicePhoto[];
  signal?: AbortSignal;
}

// Preserve structured provenance alongside display text for newly saved reports.
type ObservationMeta = Pick<PhotoObservationResult["observations"][number], "category" | "state">;

interface ReportObservation extends ObservationMeta {
  type: "risk" | "pending" | "unassessable";
  title: string;
  phenomenon: string;
  limitation: string;
  advice: string;
  photoIndex: number;
}

interface ReportVisible extends ObservationMeta {
  title: string;
  text: string;
  photoIndex: number;
}

interface ReportCrossRoomEvidence {
  photoIndex: number;
  phenomenon: string;
}

interface ReportCrossRoomObservation {
  evidence: ReportCrossRoomEvidence[];
  verification: string;
}

const CATEGORY_COPY = {
  renovation_trace: {
    label: "装修或翻新痕迹",
    limitation: "只能看到表面材质与做工，不能判断材料环保性或施工质量。",
    advice: "到现场确认装修完成时间与通风情况，并查看同位置墙面、柜体的收边工艺。",
  },
  partition_trace: {
    label: "隔断、拼接或加建",
    limitation: "照片不能判断墙体是否承重，也不能确认是否属于原始户型。",
    advice: "对照户型图确认这处隔断是否为后期加建；涉及墙体改动时向物业核实。",
  },
  moisture_trace: {
    label: "潮湿、水渍或霉斑",
    limitation: "照片无法验证是否仍在渗水，也无法判断渗漏原因。",
    advice: "到现场摸墙面是否返潮、看水印范围，并询问近一年是否漏水或做过维修。",
  },
  daylight_cue: {
    label: "自然采光线索",
    limitation: "照片只能说明拍摄当时的光线，不代表全天采光。",
    advice: "在不同时段再看一次，并结合朝向、楼层与窗外遮挡判断。",
  },
} as const;

type Category = keyof typeof CATEGORY_COPY;

const CATEGORIES = Object.keys(CATEGORY_COPY) as Category[];
const isCategory = (value: string): value is Category => CATEGORIES.includes(value as Category);

const MAX_SIDE = 1600;

/** 把 dataUrl 拆成裸 base64 与 mimeType；顺带压到观察器能接受的大小。 */
function toPrepared(photo: ServicePhoto): { id: string; mimeType: string; data: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/u.exec(photo.dataUrl ?? "");
  if (!match) return null;
  return { id: photo.id, mimeType: match[1], data: match[2] };
}

const UNRELATED_FALLBACK_MESSAGE = "照片分析未完成，部分照片可能不符合房源分析要求，请检查后重试。";

const API_ERROR_MESSAGES: Record<string, string> = {
  ANDROID_CONNECTION_FAILED: "手机未能连接房小查服务，请检查网络后重试。",
  ANDROID_NON_JSON: "照片分析服务未返回预期的数据，请稍后重试。",
  SERVER_NOT_CONFIGURED: "开发者尚未配置模型服务，请联系开发者完成本机配置后重试。",
  UPSTREAM_FAILED: "模型服务暂时无法完成分析，请稍后重试。",
  UPSTREAM_TIMEOUT: "照片分析请求超时，请检查网络后重试。",
  INVALID_REQUEST: "照片读取失败，请重新选择后再试。",
  PAYLOAD_TOO_LARGE: "照片请求超过大小限制，请减少照片后重试。",
  UNRELATED_PHOTOS: UNRELATED_FALLBACK_MESSAGE,
};

export function unrelatedErrorMessage(payload: unknown, count: number): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const record = payload as { code?: unknown; positions?: unknown };
  if (record.code !== "UNRELATED_PHOTOS") return null;
  const positions = record.positions;
  if (!Array.isArray(positions) || positions.length === 0 || positions.length > count) {
    return UNRELATED_FALLBACK_MESSAGE;
  }
  if (!positions.every(n => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= count)) {
    return UNRELATED_FALLBACK_MESSAGE;
  }
  if (new Set(positions).size !== positions.length) return UNRELATED_FALLBACK_MESSAGE;
  const sorted = [...positions].sort((a, b) => a - b);
  const keptSuffix = sorted.length < count ? "其他照片已保留。" : "";
  return `第 ${sorted.join("、")} 张照片可能与房源无关，请移除或替换后重试。${keptSuffix}`;
}

/** 错误码未覆盖时，按 HTTP 状态码给出更贴近原因、仍可操作的兜底文案。 */
const STATUS_FALLBACK_MESSAGES: Record<number, string> = {
  400: "照片请求格式无效，请重新选择照片后再试。",
  413: "照片请求超过大小限制，请减少照片后重试。",
  429: "请求过于频繁，请稍后再试。",
  502: "模型服务暂时无法完成分析，请稍后重试。",
  503: "模型服务暂时不可用，请稍后重试。",
  504: "照片分析请求超时，请检查网络后重试。",
};

/** 与 src/photo/validate.ts、core/errors.ts 同源的安全边界：上游文本先过这里才能展示。 */
const UNSAFE_TEXT = /(?:data:[^,\s]*base64|file:\/\/|\b[a-z]:[\\/]|(?:^|\s)\/(?:Users|home|tmp|private|mnt)\/|\b(?:api[_-]?key|access[_-]?token|password)\s*[:=]|\bBearer\s+\S+|\bAIza[\w-]{20,}|\bsk-(?:proj-)?[\w-]{15,}|\b(?:gh[pousr]_|github_pat_)[\w]{15,}|[A-Za-z0-9+/]{80,}={0,2})/iu;
const FORBIDDEN_TEXT = /串串房|甲醛|承重墙|产权|合同真实|违法|违规|结构安全/u;
const CONTROL_TEXT = /[\u0000-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/gu;
const MAX_NOTICE_LENGTH = 120;

/**
 * 只透传「中文 + 安全 + 有界」的服务端提示。
 * 不含中文、超长、命中敏感词，或疑似包含密钥/路径/上游原始错误的文本一律丢弃，
 * 由调用方回退到本地兜底文案，避免把不可信内容带给用户。
 */
function safeNoticeText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(CONTROL_TEXT, " ").replace(/\s+/gu, " ").trim();
  if (!text || text.length > MAX_NOTICE_LENGTH) return "";
  if (!/[\u4e00-\u9fff]/u.test(text)) return "";
  // 展示原文以保留中文标点，同时用兼容归一化结果兜底拦截全角等变体绕过。
  const probe = text.normalize("NFKC");
  if (FORBIDDEN_TEXT.test(text) || FORBIDDEN_TEXT.test(probe)) return "";
  if (UNSAFE_TEXT.test(text) || UNSAFE_TEXT.test(probe)) return "";
  return text;
}

/**
 * 非 2xx 的展示文案优先级：
 *   1. 已知错误码 → API_ERROR_MESSAGES；
 *   2. 未知错误码但服务端返回了合法中文安全提示 → 直接透传；
 *   3. HTTP 状态码兜底；
 *   4. 通用兜底（本地接口不可用）。
 */
export function apiFailureMessage(status: number, payload?: unknown): string {
  const body = payload && typeof payload === "object"
    ? payload as { code?: unknown; message?: unknown }
    : {};
  if (typeof body.code === "string") {
    const mapped = API_ERROR_MESSAGES[body.code];
    if (typeof mapped === "string") return mapped;
  }
  const serverMessage = safeNoticeText(body.message);
  if (serverMessage) return serverMessage;
  return STATUS_FALLBACK_MESSAGES[status] ?? "本地照片分析接口不可用，请确认开发者已启动 npm run dev 后重试。";
}

async function responseError(response: Response, count: number): Promise<Error> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // A static host or unavailable local middleware need not return JSON.
  }
  if (response.status === 422) {
    const message = unrelatedErrorMessage(payload, count);
    if (message) return Object.assign(new Error(message), { code: "UNRELATED_PHOTOS" });
  }
  return new Error(apiFailureMessage(response.status, payload));
}

function isObservationResult(value: unknown): value is PhotoObservationWithRoomsResult {
  if (!value || typeof value !== "object") return false;
  const observations = (value as { observations?: unknown }).observations;
  return Array.isArray(observations) && observations.every((row) =>
    row && typeof row === "object" &&
    typeof row.photoId === "string" && typeof row.category === "string" &&
    typeof row.state === "string" && Array.isArray(row.evidence) &&
    row.evidence.every((item: unknown) => typeof item === "string"));
}

/**
 * 把模型给的跨房间对照映射到本报告的照片下标。
 * 展示层只认「两张不同照片 + 两个不同已知空间」的条目，其余整条丢弃。
 */
function buildCrossRoomObservations(
  photos: ServicePhoto[],
  indexById: Map<string, number>,
  result: PhotoObservationWithRoomsResult,
): ReportCrossRoomObservation[] {
  const roomById = new Map<string, string>();
  for (const row of Array.isArray(result.photoRooms) ? result.photoRooms : []) {
    if (row && typeof row.photoId === "string" && typeof row.room === "string" && row.room !== "unknown") {
      roomById.set(row.photoId, row.room);
    }
  }

  const list: ReportCrossRoomObservation[] = [];
  for (const row of Array.isArray(result.crossRoomObservations) ? result.crossRoomObservations : []) {
    if (!row || typeof row !== "object") continue;
    const verification = typeof row.verification === "string" ? row.verification.trim() : "";
    if (!verification) continue;

    const evidence: ReportCrossRoomEvidence[] = [];
    const seen = new Set<number>();
    const rooms = new Set<string>();
    for (const entry of Array.isArray(row.evidence) ? row.evidence : []) {
      if (!entry || typeof entry !== "object" || typeof entry.photoId !== "string") continue;
      const photoIndex = indexById.get(entry.photoId);
      if (photoIndex === undefined || seen.has(photoIndex)) continue;
      const phenomenon = typeof entry.phenomenon === "string" ? entry.phenomenon.trim() : "";
      if (!phenomenon) continue;
      const room = roomById.get(entry.photoId) ?? (photos[photoIndex]?.room ?? "").trim();
      if (!room || room === "unknown" || room === "未分类") continue;
      seen.add(photoIndex);
      rooms.add(room);
      evidence.push({ photoIndex, phenomenon });
    }

    if (evidence.length >= 2 && rooms.size >= 2) list.push({ evidence, verification });
  }
  return list;
}

export interface ReportNotice {
  title: string;
  message: string;
}

export interface ReportStatus extends ReportNotice {
  code: "empty" | "unassessable" | "unclassified";
  level: "info" | "warning";
}

/** buildReport 的本地兜底说明；与 normalizeObservations 补齐的兜底原因都要识别为「无有效观察」。 */
const LOCAL_FALLBACK_REASON = "画面中看不到足以判断这一项的内容。";
const FALLBACK_REASONS = new Set<string>([SAFE_UNKNOWN_REASON, LOCAL_FALLBACK_REASON]);

/**
 * 请求成功但结果异常/降级时，给出克制的状态标识与可操作文案。
 * 不编造分数，也不使用合规敏感词；正常结果返回 null，界面维持原样。
 */
function buildStatus(
  photos: ServicePhoto[],
  observations: ReportObservation[],
  visible: ReportVisible[],
  limitations: ReportObservation[],
  roomLabels: string[],
): ReportStatus | null {
  if (!photos.length) return null;

  const nothingObserved = observations.length === 0 && visible.length === 0 && limitations.length === 0;
  if (nothingObserved) {
    return {
      code: "empty",
      level: "warning",
      title: "未能从照片中得到有效观察",
      message: "本次照片没有返回可判断的画面信息，可能不是房源室内照片，或画面过暗、模糊、遮挡严重。建议重新选择光照充足、能看清整体空间的室内照片。",
    };
  }

  if (observations.length === 0 && visible.length === 0) {
    const allFallback = limitations.length > 0 && limitations.every((item) => FALLBACK_REASONS.has(item.phenomenon));
    return {
      code: "unassessable",
      level: "warning",
      title: "照片信息不足，未能判断具体线索",
      message: allFallback
        ? "照片里看不到足以判断的画面，可能不是典型室内视角，或画面过暗、模糊、遮挡严重。建议重新选择光照充足、能看清整体空间的室内照片。"
        : "画面多被遮挡或角度受限，未能从照片中判断出可到现场核实的线索。建议补充能看清窗边、墙脚与厨卫的室内照片。",
    };
  }

  const hasItems = observations.length > 0 || visible.length > 0 || limitations.length > 0;
  if (hasItems && roomLabels.length > 0 && roomLabels.every((label) => label === UNCLASSIFIED_ROOM)) {
    return {
      code: "unclassified",
      level: "info",
      title: "未能识别照片对应的空间",
      message: "系统未能判断照片属于哪个空间。可在上传时按空间选择，或标注位置，便于区分不同空间。",
    };
  }

  return null;
}

/** 兼容后端可选的 warnings / degraded / notice 字段，不合规内容直接丢弃。 */
function buildNotices(result: PhotoObservationWithRoomsResult): ReportNotice[] {
  const notices: ReportNotice[] = [];
  const push = (value: unknown) => {
    if (value && typeof value === "object") {
      const row = value as { title?: unknown; message?: unknown; text?: unknown };
      const message = safeNoticeText(row.message) || safeNoticeText(row.text);
      if (message) notices.push({ title: safeNoticeText(row.title) || "服务提示", message });
      return;
    }
    const text = safeNoticeText(value);
    if (text) notices.push({ title: "服务提示", message: text });
  };

  if (Array.isArray(result.warnings)) result.warnings.forEach(push);
  else push(result.warnings);
  push(result.notice);
  if (result.degraded === true || result.degraded === "true") {
    notices.push({ title: "降级结果", message: "本次分析在降级模式下完成，部分观察项可能不完整，请结合现场情况核实。" });
  }
  return notices;
}

export function buildReport(photos: ServicePhoto[], result: PhotoObservationWithRoomsResult) {
  const indexById = new Map(photos.map((photo, index) => [photo.id, index]));
  const resolvedRooms = resolvePhotoRooms(photos, result.photoRooms);
  const observations: ReportObservation[] = [];
  const limitations: ReportObservation[] = [];
  const visible: ReportVisible[] = [];

  for (const row of result.observations) {
    if (!isCategory(row.category)) continue;
    const photoIndex = indexById.get(row.photoId);
    if (photoIndex === undefined) continue;
    const copy = CATEGORY_COPY[row.category];
    const resolvedRoom = resolvedRooms[photoIndex];
    const where = (resolvedRoom && resolvedRoom !== UNCLASSIFIED_ROOM ? resolvedRoom : "")
      || photos[photoIndex]?.room?.trim()
      || photos[photoIndex]?.name?.trim()
      || `照片 ${photoIndex + 1}`;
    const evidence = row.evidence.filter(Boolean).join("；") || "画面中看不到足以判断这一项的内容。";
    const meta: ObservationMeta = {
      category: row.category, state: row.evidence.some(item => item.trim()) ? row.state : "unknown",
    };

    if (meta.state === "present") {
      // 采光项即使“可见”也不是风险，只作为可见事实记录。
      if (row.category === "daylight_cue") {
        visible.push({ ...meta, title: `${where} · ${copy.label}`, text: evidence, photoIndex });
        continue;
      }
      // present 表示画面中确有可见迹象；原因未知时保留现象与对应核查动作。
      observations.push({
        ...meta,
        type: "pending",
        title: `${where} · ${copy.label}`,
        phenomenon: evidence,
        limitation: copy.limitation,
        advice: copy.advice,
        photoIndex,
      });
      continue;
    }

    if (meta.state === "absent") {
      visible.push({
        ...meta,
        title: `${where} · 未见${copy.label}`,
        text: `${evidence}（只代表这张照片的画面，不等于现场不存在。）`,
        photoIndex,
      });
      continue;
    }

    // unknown（含自动补齐）只说明画面限制，不计待核实，也不进入现场清单。
    limitations.push({
      ...meta,
      type: "unassessable",
      title: `${where} · ${copy.label}无法判断`,
      phenomenon: evidence,
      limitation: copy.limitation,
      advice: "",
      photoIndex,
    });
  }

  const pendingCount = verificationObservations({ observations }).length;
  const status = buildStatus(photos, observations, visible, limitations, resolvedRooms);
  let summary = "本次没有可分析的照片。";
  if (status?.level === "warning") {
    summary = "照片信息不足，无法判断房屋状况。请补充清晰的全景和重点部位近照。";
  } else if (pendingCount > 0) {
    summary = `已记录 ${photos.length} 张照片的可见现象，其中 ${pendingCount} 项需要到现场核实。`;
  } else if (photos.length) {
    summary = "仅记录拍到的部位。照片中未见异常也不能排除房屋隐患，请现场核实。";
  }

  return {
    observations,
    limitations,
    visible,
    summary,
    // 我们的规则分数未经数据校准，界面上的“风险指数”宁可不给。
    overallScore: null as number | null,
    photoRooms: result.photoRooms ?? [],
    crossRoomObservations: buildCrossRoomObservations(photos, indexById, result),
    // 请求成功但结果异常/降级时的状态标识与提示；正常结果为 null / 空数组。
    status,
    notices: buildNotices(result),
  };
}

export interface HomeSafePhotoService {
  label: string;
  run(input: ServiceInput): Promise<ReturnType<typeof buildReport>>;
  resolveRooms: typeof resolvePhotoRooms;
}

export function installPhotoService(): HomeSafePhotoService {
  const service: HomeSafePhotoService = {
    label: "DeepSeek（deepseek-flash，由开发者本机配置）",
    resolveRooms: resolvePhotoRooms,
    async run({ photos, signal }) {
      const prepared = photos.map(toPrepared);
      if (prepared.some((photo) => photo === null) || prepared.length === 0) {
        throw new Error("照片读取失败，请重新选择后再试。");
      }

      let response: Response;
      try {
        response = await fetch("/api/photo-observations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: signal ?? new AbortController().signal,
          body: JSON.stringify({ photos: prepared }),
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw new Error("本地照片分析接口不可用，请确认开发者已启动 npm run dev 后重试。");
      }
      if (!response.ok) throw await responseError(response, photos.length);

      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw new Error("模型没有返回可用的结果，请稍后重试。");
      }
      if (!isObservationResult(result)) throw new Error("模型没有返回可用的结果，请稍后重试。");
      return buildReport(photos, result);
    },
  };
  const scope = window as unknown as { HomeSafePhotoService?: HomeSafePhotoService };
  scope.HomeSafePhotoService = service;
  return service;
}

export { MAX_SIDE };
