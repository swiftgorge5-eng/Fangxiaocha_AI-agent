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
import type { CrossRoomObservation } from "../photo/validate.ts";
import { resolvePhotoRooms, UNCLASSIFIED_ROOM } from "./photo-rooms.ts";
import { verificationObservations } from "./verification.ts";

interface PhotoObservationWithRoomsResult extends PhotoObservationResult {
  photoRooms?: PhotoRoom[];
  crossRoomObservations?: CrossRoomObservation[];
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

interface ReportObservation {
  type: "risk" | "pending" | "unassessable";
  title: string;
  phenomenon: string;
  limitation: string;
  advice: string;
  photoIndex: number;
}

interface ReportVisible {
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

const API_ERROR_MESSAGES: Record<string, string> = {
  SERVER_NOT_CONFIGURED: "开发者尚未配置模型服务，请联系开发者完成本机配置后重试。",
  UPSTREAM_FAILED: "模型服务暂时无法完成分析，请稍后重试。",
  UPSTREAM_TIMEOUT: "模型服务响应超时，照片已发送但没有拿到结果，请稍后重试。",
  INVALID_REQUEST: "照片读取失败，请重新选择后再试。",
  PAYLOAD_TOO_LARGE: "照片请求超过大小限制，请减少照片后重试。",
  RATE_LIMITED: "今天的线上分析次数已用完，请明天再试，或先查看示例报告。",
};

async function responseError(response: Response): Promise<Error> {
  let code = "";
  try {
    const payload = await response.json() as { code?: unknown };
    if (typeof payload.code === "string") code = payload.code;
  } catch {
    // A static host or unavailable local middleware need not return JSON.
  }
  const message = API_ERROR_MESSAGES[code];
  return new Error(typeof message === "string"
    ? message
    : "本地照片分析接口不可用，请确认开发者已启动 npm run dev 后重试。");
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

const FACILITY_NOUN_WHITELIST = [
  "浴室柜",
  "浴室镜",
  "浴室门",
  "厨房纸巾架",
  "厨房纸",
  "厨房秤",
  "厨房门",
  "阳台柜",
  "阳台门",
  "阳台栏杆",
  "卫生间门",
  "卫生间镜柜",
  "玄关柜",
  "餐边柜",
  "客厅灯",
  "客厅吊灯",
  "卧室门",
  "主卧门",
  "次卧门",
] as const;

const LEADING_LOCATOR_RE = /^(?:在|位于)/u;
const LEADING_ROOM_PREFIX_RE =
  /^(?:在|位于)?(客厅|主卧|次卧|卧室|厨房|卫生间|洗手间|厕所|浴室|阳台|餐厅|书房|玄关|走廊)(?:里|内|中|的|处|[：:、，,\s])*/u;

/**
 * 消除手动空间分类与模型观察正文句首房间名的冲突（修复 BUG-009）：
 * - 命中具体设施名词白名单（如“浴室柜”“厨房纸巾架”“阳台柜”）时完整保留，不做误剥；
 * - 与最终生效房间一致（含主卧/次卧↔卧室、洗手间/厕所/浴室↔卫生间）时不剥；
 * - 其余冲突句首房间前缀一律剥离（包括短句，如“厨房有霉斑”→“有霉斑”），仅当剥离后为空串时保留原文。
 */
export function stripConflictingLeadingRoom(text: string, resolvedRoom: string): string {
  const trimmed = text.trim();
  if (!trimmed || !resolvedRoom || resolvedRoom === UNCLASSIFIED_ROOM) return trimmed;
  const withoutLocator = trimmed.replace(LEADING_LOCATOR_RE, "");
  if (FACILITY_NOUN_WHITELIST.some((noun) => withoutLocator.startsWith(noun))) {
    return trimmed;
  }
  const match = LEADING_ROOM_PREFIX_RE.exec(trimmed);
  if (!match) return trimmed;
  const mentioned = match[1];
  const sameRoom =
    mentioned === resolvedRoom ||
    (resolvedRoom === "卧室" && (mentioned === "主卧" || mentioned === "次卧")) ||
    (resolvedRoom === "卫生间" && (mentioned === "洗手间" || mentioned === "厕所" || mentioned === "浴室"));
  if (sameRoom) return trimmed;
  const rest = trimmed.slice(match[0].length).trim();
  return rest.length > 0 ? rest : trimmed;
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
    const maybeObservation = (row as { observation?: unknown }).observation;
    const rawObservation =
      typeof maybeObservation === "string"
        ? stripConflictingLeadingRoom(maybeObservation, resolvedRoom)
        : "";
    const cleanedEvidence = row.evidence
      .filter(Boolean)
      .map((item) => stripConflictingLeadingRoom(item, resolvedRoom));
    const evidenceParts = [...cleanedEvidence];
    if (rawObservation && !evidenceParts.includes(rawObservation)) {
      evidenceParts.unshift(rawObservation);
    }
    const evidence = evidenceParts.join("；") || "画面中看不到足以判断这一项的内容。";

    if (row.state === "present") {
      // 采光项即使“可见”也不是风险，只作为可见事实记录。
      if (row.category === "daylight_cue") {
        visible.push({ title: `${where} · ${copy.label}`, text: evidence, photoIndex });
        continue;
      }
      // present 表示画面中确有可见迹象；原因未知时保留现象与对应核查动作。
      observations.push({
        type: "pending",
        title: `${where} · ${copy.label}`,
        phenomenon: evidence,
        limitation: copy.limitation,
        advice: copy.advice,
        photoIndex,
      });
      continue;
    }

    if (row.state === "absent") {
      visible.push({
        title: `${where} · 未见${copy.label}`,
        text: `${evidence}（只代表这张照片的画面，不等于现场不存在。）`,
        photoIndex,
      });
      continue;
    }

    // unknown（含自动补齐）只说明画面限制，不计待核实，也不进入现场清单。
    limitations.push({
      type: "unassessable",
      title: `${where} · ${copy.label}无法判断`,
      phenomenon: evidence,
      limitation: copy.limitation,
      advice: "",
      photoIndex,
    });
  }

  const pendingCount = verificationObservations({ observations }).length;
  const summary = photos.length
    ? `已记录 ${photos.length} 张照片的可见现象，其中 ${pendingCount} 项需要到现场核实。风险指数未做校准，因此不给出数字分数。`
    : "本次没有可分析的照片。";

  return {
    observations,
    limitations,
    visible,
    summary,
    // 我们的规则分数未经数据校准，界面上的“风险指数”宁可不给。
    overallScore: null as number | null,
    photoRooms: result.photoRooms ?? [],
    crossRoomObservations: buildCrossRoomObservations(photos, indexById, result),
  };
}

export interface HomeSafePhotoService {
  label: string;
  run(input: ServiceInput): Promise<ReturnType<typeof buildReport>>;
  resolveRooms: typeof resolvePhotoRooms;
}

/** 线上 Worker/Vercel 基地址；空字符串表示走本机同源 Vite 接口。 */
export function resolvePhotoApiUrl(base?: string): string {
  const trimmed = String(base ?? "").trim().replace(/\/+$/u, "");
  return trimmed ? `${trimmed}/api/photo-observations` : "/api/photo-observations";
}

const photoApiBase = String(import.meta.env?.VITE_PHOTO_API_BASE ?? "").trim();
const photoApiUrl = resolvePhotoApiUrl(photoApiBase);

export function installPhotoService(): HomeSafePhotoService {
  const service: HomeSafePhotoService = {
    label: photoApiBase ? "DeepSeek（线上代理，服务端托管 Key）" : "DeepSeek（deepseek-flash，由开发者本机配置）",
    resolveRooms: resolvePhotoRooms,
    async run({ photos, signal }) {
      const prepared = photos.map(toPrepared);
      if (prepared.some((photo) => photo === null) || prepared.length === 0) {
        throw new Error("照片读取失败，请重新选择后再试。");
      }

      let response: Response;
      try {
        response = await fetch(photoApiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: photoApiBase ? "omit" : "same-origin",
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: signal ?? new AbortController().signal,
          body: JSON.stringify({ photos: prepared }),
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw new Error(photoApiBase
          ? "线上照片分析服务不可用，请检查网络后重试。"
          : "本地照片分析接口不可用，请确认开发者已启动 npm run dev 后重试。");
      }
      if (!response.ok) throw await responseError(response);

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
