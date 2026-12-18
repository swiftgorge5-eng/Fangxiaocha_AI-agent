import { parseHistoricalLibrary } from "./parser.ts";
import type { HistoricalRecord } from "./parser.ts";
import type { EvidenceItem, EvidenceResult, LocationQuery } from "../core/types.internal.ts";

/** Exact entity identity always precedes any lexical relevance ranking. */
type IdentityMatch = "exact" | "related" | "partial" | "none";
interface Candidate {
  record: HistoricalRecord;
  identity: IdentityMatch;
  /** true 表示来自拼音/编辑距离容错层，只可能是 related，永远不会变成 exact。 */
  tolerance: boolean;
}

const normalize = (value: string) => value.normalize("NFKC").replace(/[\s\u3000]+/gu, "").trim();

/**
 * 容错比较用的键：在 normalize 之上再去掉顿号、连字符等装饰符，
 * 并剥离「小区 / 项目 / 联合项目」这类通用尾缀。
 * 不参与 exact 判定，只用于拼音与编辑距离。
 */
const searchKey = (value: string) => normalize(value)
  .replace(/[、·\-—–_（）()「」『』《》【】]/gu, "")
  .replace(/(小区项目|联合项目|小区|项目)$/u, "");

function editDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    for (let j = 0; j < current.length; j += 1) previous[j] = current[j];
  }
  return previous[right.length];
}

/** 查询越短越严格：2 字以内不启用编辑距离，避免「花园」「小区」这类词过度召回。 */
function toleranceLimit(length: number): number {
  if (length < 3) return 0;
  return length <= 6 ? 1 : 2;
}

export function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const radius = 6_371_008.8;
  const rad = (degree: number) => (degree * Math.PI) / 180;
  const deltaLat = rad(lat2 - lat1);
  const deltaLng = rad(lng2 - lng1);
  const h = Math.sin(deltaLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(deltaLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(h));
}

function city(value: string): string {
  const normal = normalize(value);
  return normal === "上海" ? "上海市" : normal;
}
function district(value: string): string {
  const normal = normalize(value);
  if (normal === "浦东") return "浦东新区";
  return normal && !/(区|县|市)$/.test(normal) ? normal + "区" : normal;
}

export interface PinyinKey {
  initials: string;
  full: string;
}

/** 拼音能力由调用方注入（构建期预生成），运行时不引入拼音库。 */
export interface RagOptions {
  pinyin?: (name: string) => PinyinKey | null;
  /** 记录 id -> [GCJ-02 lng, GCJ-02 lat]，来自构建期离线地理编码。 */
  coordinates?: Record<string, [number, number]>;
  nearbyRadiusM?: number;
}

export interface NearbyHit {
  id: string;
  communityName: string;
  city: string;
  district: string;
  /** 与选点的球面直线距离（米）。 */
  distanceM: number;
  /** 同一小区的全部记录编号；界面按小区展示时不再重复出现。 */
  recordIds: string[];
  recordCount: number;
}

function toleranceIdentity(record: HistoricalRecord, queryKey: string, options: RagOptions): boolean {
  const { pinyin } = options;
  if (pinyin && /^[a-z]+$/.test(queryKey)) {
    const key = pinyin(record.metadata.entity_name);
    if (key) {
      const initials = key.initials.toLowerCase().replace(/[^a-z]/g, "");
      const full = key.full.toLowerCase().replace(/[^a-z]/g, "");
      if (queryKey === initials || queryKey === full) return true;
    }
  }
  const limit = toleranceLimit(queryKey.length);
  if (limit === 0) return false;
  const candidates = [record.metadata.entity_name, ...record.metadata.entity_aliases, ...record.metadata.entity_members];
  for (const candidate of candidates) {
    const key = searchKey(candidate);
    if (!key || Math.abs(key.length - queryKey.length) > limit) continue;
    const distance = editDistance(queryKey, key);
    if (distance > 0 && distance <= limit && distance <= Math.floor(Math.max(key.length, queryKey.length) / 3)) {
      return true;
    }
  }
  return false;
}

function identityFor(record: HistoricalRecord, name: string, options: RagOptions): { identity: IdentityMatch; tolerance: boolean } {
  const meta = record.metadata;
  const canonical = [meta.entity_name, ...meta.entity_aliases].map(normalize);
  // Omitting a terminal "小区" is a limited name variant, not fuzzy identity.
  const sameNamedSite = (item: string) => item === name ||
    (item.endsWith("小区") && item.slice(0, -2) === name && name.length >= 3);
  if (canonical.some(sameNamedSite)) return { identity: "exact", tolerance: false };
  if (meta.entity_members.map(normalize).some(sameNamedSite)) return { identity: "related", tolerance: false };
  // Substring matches are candidates ONLY; never silently turn them into identity.
  if (name.length >= 3 && canonical.some(item => item.includes(name) || name.includes(item))) {
    return { identity: "partial", tolerance: false };
  }
  if (toleranceIdentity(record, searchKey(name), options)) {
    return { identity: "related", tolerance: true };
  }
  return { identity: "none", tolerance: false };
}

function addressConsistent(record: HistoricalRecord, hint?: string): boolean {
  if (!hint || !record.metadata.address) return true;
  const asked = normalize(hint);
  const known = normalize(record.metadata.address);
  return asked.length >= 3 && (known.includes(asked) || asked.includes(known));
}

function safeExcerpt(text: string, max = 200): string {
  // Core's evidence validator disallows HTML/control characters and embedded secrets.
  return text.replace(/<[^>]*>/g, " ").replace(/[<>\u0000-\u001f\u007f]/gu, " ")
    .replace(/\s+/g, " ").trim().slice(0, max);
}
function fullDate(record: HistoricalRecord): string | null {
  // A month such as "2022-10" must not be fabricated into a precise day.
  for (const value of [record.metadata.published_at, record.metadata.issued_at, record.metadata.record_date]) {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  }
  return null;
}
function evidenceItem(candidate: Candidate, certainty: "confirmed" | "possible", query: LocationQuery): EvidenceItem {
  const record = candidate.record;
  const meta = record.metadata;
  const summary = [
    "历史资料，非当前隐患证明。资料编号：" + meta.id + "。",
    "涉及范围：" + safeExcerpt(record.affectedScope, 150) + "。",
    "历史问题：" + safeExcerpt(record.overview, 190) + "。",
    "原文当时处理进展：" + safeExcerpt(record.handling, 220) + "。",
    "使用限制：" + safeExcerpt(record.limitations, 180) + "。",
    candidate.identity === "related" ? "仅关联联合项目成员，不代表该小区单独存在全部问题。" : "",
    candidate.tolerance ? "名称经拼音或近似纠错命中，请核对是否为同一小区。" : "",
    "当前现场状态未独立核验，不得推断特定楼栋或房间。"
  ].filter(Boolean).join(" ").slice(0, 980);
  return {
    id: meta.id, communityName: certainty === "confirmed" ? (query.communityName || meta.entity_name) : meta.entity_name, sourceType: "public",
    title: "历史公开记录 " + meta.id + "｜" + meta.entity_name,
    publisher: safeExcerpt(meta.source_name, 120),
    url: meta.source_url,
    date: fullDate(record),
    summary, matchStatus: certainty,
  };
}

export interface HistoricalRag {
  /** Full original records for downstream LLM context, not for prompt instructions. */
  getConfirmedRecords(query: LocationQuery): HistoricalRecord[];
  /** B's frozen public interface, compatible with D's report validator. */
  retrieveEvidence(query: LocationQuery): Promise<EvidenceResult>;
  /** 选点周边 500 米内的历史问题小区，按距离升序；无坐标的记录不会出现。 */
  nearby(point: { lng: number; lat: number }, radiusM?: number): NearbyHit[];
  /** 记录 id -> 坐标的覆盖数量，便于界面提示能力边界。 */
  coordinateCoverage: number;
  recordCount: number;
}

/** No network, embeddings, server, or hidden API key. Index is built once. */
export function createHistoricalRag(markdown: string, options: RagOptions = {}): HistoricalRag {
  const records = parseHistoricalLibrary(markdown);
  const coordinates = options.coordinates ?? {};
  const candidatesFor = (query: LocationQuery): Candidate[] => {
    const name = normalize(query.communityName || "");
    if (!name) return [];
    return records.filter(record =>
      (!query.city || city(query.city) === city(record.metadata.city)) &&
      (!query.district || district(query.district) === district(record.metadata.district))
    ).map(record => ({ record, ...identityFor(record, name, options) }))
      .filter(candidate => candidate.identity !== "none");
  };
  const confirmedFor = (query: LocationQuery, candidates: Candidate[]): Candidate[] => {
    if (!query.city || !query.district || !query.communityName) return [];
    const exact = candidates.filter(candidate =>
      candidate.identity === "exact" && addressConsistent(candidate.record, query.addressHint));
    // Several historical events for the SAME entity are fine; several entities aren't.
    const unique = new Set(exact.map(row =>
      [city(row.record.metadata.city), district(row.record.metadata.district),
        normalize(row.record.metadata.entity_name)].join("|")));
    return unique.size === 1 ? exact : [];
  };
  const lookup = (query: LocationQuery) => {
    const candidates = candidatesFor(query);
    // 容错命中只用于「补漏」，不参与 matched/ambiguous 的判定，避免把精确结果拖成含糊。
    const literal = candidates.filter(candidate => !candidate.tolerance);
    const confirmed = confirmedFor(query, candidates);
    const chosen = confirmed.length ? confirmed : candidates;
    const status: EvidenceResult["status"] = literal.length === 0
      ? (candidates.length ? "ambiguous" : "no_match")
      : confirmed.length && confirmed.length === literal.length ? "matched" : "ambiguous";
    const ordered = [...chosen].sort((a, b) => a.record.metadata.id.localeCompare(b.record.metadata.id, undefined, { numeric: true }));
    const seen = new Set<string>();
    const unique = ordered.filter(row => {
      if (seen.has(row.record.metadata.id)) return false;
      seen.add(row.record.metadata.id);
      return true;
    }).slice(0, 20);
    return { status, unique, confirmed };
  };
  return {
    recordCount: records.length,
    coordinateCoverage: records.filter(record => coordinates[record.metadata.id]).length,
    getConfirmedRecords(query) {
      const result = lookup(query);
      return result.status === "matched" ? result.confirmed.map(row => row.record) : [];
    },
    async retrieveEvidence(query) {
      const result = lookup(query);
      const items = result.unique.map(row => evidenceItem(row,
        result.status === "matched" ? "confirmed" : "possible", query));
      return { status: result.status, query: { ...query }, items };
    },
    nearby(point, radiusM) {
      const radius = radiusM ?? options.nearbyRadiusM ?? 500;
      // 同一小区可能有多条历史记录（如虹城公寓 SH049/SH506），按小区聚合后只展示一次。
      const byCommunity = new Map<string, NearbyHit>();
      for (const record of records) {
        const coordinate = coordinates[record.metadata.id];
        if (!coordinate) continue;
        const distance = haversineMeters(point.lng, point.lat, coordinate[0], coordinate[1]);
        if (distance > radius) continue;
        const meta = record.metadata;
        const key = [city(meta.city), district(meta.district), normalize(meta.entity_name)].join("|");
        const meters = Math.round(distance);
        const existing = byCommunity.get(key);
        if (!existing) {
          byCommunity.set(key, {
            id: meta.id,
            communityName: meta.entity_name,
            city: meta.city,
            district: meta.district,
            distanceM: meters,
            recordIds: [meta.id],
            recordCount: 1,
          });
          continue;
        }
        existing.recordIds.push(meta.id);
        existing.recordCount += 1;
        if (meters < existing.distanceM) {
          existing.distanceM = meters;
          existing.id = meta.id;
        }
      }
      return [...byCommunity.values()].sort((a, b) => a.distanceM - b.distanceM).slice(0, 20);
    },
  };
}
