/**
 * Turns whatever the model returned into something D will accept.
 *
 * D 的校验是白名单式的：只能有 photoId/category/state/evidence 四个键、只能是四个类别、
 * evidence 命中敏感词表整份报告就作废。所以这里做三件事：
 *   1. 补全缺失类别（unknown）
 *   2. 清洗文本（去控制字符/尖括号、限长、去重）
 *   3. 命中敏感词的原因直接丢弃，若全被丢弃则把该类别降级为 unknown
 */
import { OBSERVATION_CATEGORIES, PHOTO_ROOMS, type ObservationCategory, type PhotoRoom, type Room } from "./prompt.ts";
import type { PhotoObservation, PhotoObservationResult } from "../core/types.internal.ts";

const STATES = ["present", "absent", "unknown"] as const;
type State = (typeof STATES)[number];

/** 与 core/report-validation.ts 完全一致；命中即整条作废。 */
const FORBIDDEN = /串串房|甲醛|承重墙|产权|合同真实|违法|违规|结构安全/u;
/** 与 core/report-validation.ts 的 UNSAFE 同源，防止把密钥或图片流写进说明。 */
const UNSAFE = /(?:data:[^,\s]*base64|file:\/\/|\b[a-z]:[\\/]|(?:^|\s)\/(?:Users|home|tmp|private|mnt)\/|\b(?:api[_-]?key|access[_-]?token|password)\s*[:=]|\bBearer\s+\S+|\bAIza[\w-]{20,}|\bsk-(?:proj-)?[\w-]{15,}|\b(?:gh[pousr]_|github_pat_)[\w]{15,}|[A-Za-z0-9+/]{80,}={0,2})/iu;
const CONTROL = /[\u0000-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/gu;

const MAX_REASONS = 3;
const MAX_REASON_LENGTH = 120;
const FALLBACK_REASON = "照片中看不到足以判断这一项的画面";

export const SAFE_UNKNOWN_REASON = FALLBACK_REASON;

// 无法辨认的整图只保留固定限制，避免同时输出臆造轮廓。局部暗处、黑色家具不触发。
const UNREADABLE = /^(?:整张照片无法辨认|(?:整张照片|整幅画面|全图|画面|照片|图片|图像)?(?:整体|几乎|完全)?(?:呈现|呈|为|是|一片)?(?:纯黑|纯白|全黑|全白|漆黑一片|全黑一片)(?:色)?(?:画面|照片|图片|图)?(?:[，。；、, ]|$))/u;
// 仅拦截常见越界断言。保留“通风口可见”等真实构件描述。
const UNSUPPORTED = [
  /(?:通风|隔音)(?:效率|效果|条件|性能)?(?:很|较|非常|比较)?(?:好|差|良好|一般|优越|不佳|不足|顺畅)|空气流通(?:尚可|好|差|良好)/u,
  /(?:无|没有)(?:任何)?(?:安全隐患|风险|异味)|放心入住|适合入住|风险(?:很低|较低)/u,
  /全天采光(?:充足|良好)|(?:确认|确定|正在)渗[漏水]|设备(?:运行)?(?:正常|状态良好)/u,
];

function clean(value: unknown, secrets: readonly string[]): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL, " ").replace(/\s+/gu, " ").trim();
  for (const secret of secrets) {
    if (secret && secret.length >= 8 && text.includes(secret)) return "";
  }
  if (!text) return "";
  if (FORBIDDEN.test(text) || UNSUPPORTED.some(pattern => pattern.test(text))) return "";
  if (UNSAFE.test(text)) return "";
  if (text.length > MAX_REASON_LENGTH) text = text.slice(0, MAX_REASON_LENGTH);
  return text;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  return value as Record<string, unknown>;
}

const isCategory = (value: unknown): value is ObservationCategory =>
  typeof value === "string" && (OBSERVATION_CATEGORIES as readonly string[]).includes(value);
const isState = (value: unknown): value is State =>
  typeof value === "string" && (STATES as readonly string[]).includes(value);
const isRoom = (value: unknown): value is Room =>
  typeof value === "string" && (PHOTO_ROOMS as readonly string[]).includes(value);

/**
 * 把模型返回的 photoRooms 归一化为「按提交顺序、每张一条」的空间标签。
 * 只取本次提交的 photoId；冲突标签、非法 room 都降级为 unknown。
 */
export function normalizePhotoRooms(
  parsed: unknown,
  photoIds: readonly string[],
): PhotoRoom[] {
  const root = asRecord(parsed);
  const allowed = new Set(photoIds);
  const roomsById = new Map<string, Room>();
  // 真实模型偶尔会把 photoRooms 嵌进 observations 的每一行；
  // 只接受 photoId 与所属 observation 一致且合法的嵌套标签，避免跨照片污染。
  const nestedRooms = Array.isArray(root?.observations)
    ? root.observations.flatMap(row => {
        const record = asRecord(row);
        if (!record || typeof record.photoId !== "string" || !allowed.has(record.photoId)) return [];
        if (!Array.isArray(record.photoRooms)) return [];
        return record.photoRooms.filter(entry => {
          const roomRecord = asRecord(entry);
          return roomRecord !== null && roomRecord.photoId === record.photoId;
        });
      })
    : [];
  const roomRows = [
    ...(Array.isArray(root?.photoRooms) ? root.photoRooms : []),
    ...nestedRooms,
  ];
  for (const row of roomRows) {
    const record = asRecord(row);
    if (!record || typeof record.photoId !== "string" || !allowed.has(record.photoId) || !isRoom(record.room)) continue;
    const previous = roomsById.get(record.photoId);
    // 同一 photoId 出现冲突标签时视为无法判断。
    roomsById.set(record.photoId, previous === undefined || previous === record.room ? record.room : "unknown");
  }
  return [...allowed].map((photoId): PhotoRoom => ({
    photoId,
    room: roomsById.get(photoId) ?? "unknown",
  }));
}

export interface CrossRoomEvidence {
  photoId: string;
  phenomenon: string;
}

export interface CrossRoomObservation {
  evidence: CrossRoomEvidence[];
  verification: string;
}

export interface MultiroomPhotoResult extends PhotoObservationResult {
  photoRooms: PhotoRoom[];
  crossRoomObservations: CrossRoomObservation[];
}

/**
 * 跨房间对照只保留有依据的条目：至少两张本次提交的不同照片、各自写明可见现象，
 * 逐字引用本图已通过校验的证据。任一引用失效、重复或空间不明确，整条对照作废。
 */
export function normalizeCrossRoomObservations(
  parsed: unknown,
  photoIds: readonly string[],
  photoRooms: readonly PhotoRoom[],
  secrets: readonly string[] = [],
  observations: readonly PhotoObservation[] = normalizeObservations(parsed, photoIds, secrets).observations,
): CrossRoomObservation[] {
  const root = asRecord(parsed);
  const allowed = new Set(photoIds);
  const roomsById = new Map(photoRooms.map((row) => [row.photoId, row.room]));
  const list: CrossRoomObservation[] = [];
  const facts = new Map<string, Set<string>>();
  for (const row of observations) {
    if (row.state === "unknown") continue;
    const bucket = facts.get(row.photoId) ?? new Set<string>();
    for (const reason of row.evidence) bucket.add(reason);
    facts.set(row.photoId, bucket);
  }

  for (const row of Array.isArray(root?.crossRoomObservations) ? root.crossRoomObservations : []) {
    const record = asRecord(row);
    if (!record || !Array.isArray(record.evidence)) continue;
    const verification = clean(record.verification, secrets);
    if (!verification) continue;

    const evidence = new Map<string, CrossRoomEvidence>();
    const rooms = new Set<Room>();
    for (const entry of record.evidence) {
      const item = asRecord(entry);
      if (!item || typeof item.photoId !== "string" || !allowed.has(item.photoId) || evidence.has(item.photoId)) continue;
      const phenomenon = clean(item.phenomenon, secrets);
      if (!phenomenon || !facts.get(item.photoId)?.has(phenomenon)) continue;
      evidence.set(item.photoId, { photoId: item.photoId, phenomenon });
      const room = roomsById.get(item.photoId);
      if (room && room !== "unknown") rooms.add(room);
    }

    // 两个不同的已知空间意味着至少两张不同照片，单图自比不成立。
    if (evidence.size >= 2 && evidence.size === record.evidence.length && rooms.size === evidence.size) {
      list.push({ evidence: [...evidence.values()], verification });
    }
  }
  return list;
}

/**
 * @param parsed  model output, already JSON.parsed
 * @param photos  本次提交的 photoId 列表
 * @param secrets 需要确保不回显的字符串（apiKey）
 */
export function normalizeObservations(
  parsed: unknown,
  photos: readonly string[],
  secrets: readonly string[] = [],
): PhotoObservationResult {
  const root = asRecord(parsed);
  const rawRows = Array.isArray(root?.observations) ? root.observations : [];
  const allowed = new Set(photos);
  const unreadable = new Set<string>();
  const conflicts = new Set<string>();
  const collected = new Map<string, { state: State; reasons: string[] }>();

  for (const row of rawRows) {
    const record = asRecord(row);
    if (!record) continue;
    const photoId = typeof record.photoId === "string" ? record.photoId : "";
    if (!allowed.has(photoId)) continue;
    if (!isCategory(record.category) || !isState(record.state)) continue;

    const key = `${photoId}:${record.category}`;
    const reasons = (Array.isArray(record.evidence) ? record.evidence : [])
      .map((value) => clean(value, secrets))
      .filter(Boolean);
    if (reasons.some(reason => UNREADABLE.test(reason))) unreadable.add(photoId);
    if (!reasons.length || conflicts.has(key)) continue;

    // 同一类别的相反断言不能靠返回顺序裁决。无证据的空行也不能覆盖有效观察。
    const previous = collected.get(key);
    if (previous && previous.state !== record.state) {
      if (record.state === "unknown") continue;
      if (previous.state !== "unknown") {
        conflicts.add(key);
        collected.delete(key);
        continue;
      }
    }
    const prior = previous?.state === record.state ? previous.reasons : [];
    const unique = [...new Set([...prior, ...reasons])].sort().slice(0, MAX_REASONS);
    collected.set(key, { state: record.state, reasons: unique });
  }

  const observations: PhotoObservation[] = [];
  for (const photoId of photos) {
    for (const category of OBSERVATION_CATEGORIES) {
      const hit = unreadable.has(photoId) ? undefined : collected.get(`${photoId}:${category}`);
      observations.push({ photoId, category, state: hit?.state ?? "unknown", evidence: hit?.reasons ?? [FALLBACK_REASON] });
    }
  }

  return { schema_version: 1, observations };
}

/** 模型完全不可用时，返回一份"全部无法判断"的合法结果。 */
export function fallbackObservations(
  photos: readonly string[],
  reason: string = FALLBACK_REASON,
): PhotoObservationResult {
  const observations: PhotoObservation[] = [];
  for (const photoId of photos) {
    for (const category of OBSERVATION_CATEGORIES) {
      observations.push({ photoId, category, state: "unknown", evidence: [reason] });
    }
  }
  return { schema_version: 1, observations };
}
