/**
 * Parses the human-maintained RAG/小区历史问题.md library without breaking an
 * event into fragments. The Markdown file is authoritative; this is an index.
 *
 * 出错时抛 RagParseError，带错误码、行号与记录编号，便于内容同学直接定位。
 */
export interface HistoricalMetadata {
  id: string;
  city: string;
  district: string;
  entity_name: string;
  entity_aliases: string[];
  entity_members: string[];
  address: string | null;
  building: string | null;
  scope: string;
  /** 五大标准风险维度；内容扩充后才会出现，缺失不算解析失败，由 lint 负责提醒。 */
  category?: string | null;
  published_at: string | null;
  issued_at: string | null;
  record_date: string | null;
  historical_handling_status: string;
  current_status_verified: boolean;
  source_name: string;
  source_type: string;
  source_url: string;
  tags: string[];
}

export interface HistoricalRecord {
  metadata: HistoricalMetadata;
  /** Entire original record, including handling, limitations and citations. */
  text: string;
  overview: string;
  affectedScope: string;
  handling: string;
  limitations: string;
}

/** FR-2.1 规定的五大标准风险维度，取值必须逐字一致。 */
export const RAG_CATEGORIES = [
  "建筑与隐蔽工程质量",
  "群租与违规隔断治理",
  "消防与治安隐患",
  "物业管理与业委会纠纷",
  "周边环境与配套缺陷",
] as const;
export type RagCategory = (typeof RAG_CATEGORIES)[number];
const CATEGORY_SET = new Set<string>(RAG_CATEGORIES);
const DATE_PATTERN = /^\d{4}(-\d{2}(-\d{2})?)?$/;

export class RagParseError extends Error {
  readonly code: string;
  readonly line: number;
  readonly recordId: string | null;

  constructor(code: string, message: string, line: number, recordId: string | null = null) {
    const where = recordId ? `第 ${line} 行（${recordId}）` : `第 ${line} 行`;
    super(`[${code}] ${where}：${message}`);
    this.name = "RagParseError";
    this.code = code;
    this.line = line;
    this.recordId = recordId;
  }
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function section(block: string, heading: string, line: number, recordId: string): string {
  const prefix = "### " + heading;
  const index = block.indexOf(prefix + "\n");
  if (index < 0) {
    throw new RagParseError("E109", `缺少必需章节「### ${heading}」`, line, recordId);
  }
  const start = index + prefix.length + 1;
  const next = block.indexOf("\n### ", start);
  return block.slice(start, next < 0 ? undefined : next).trim();
}

function requiredString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(requiredString);
}

const REQUIRED_TEXT_FIELDS = ["city", "district", "entity_name", "scope", "source_name", "source_url"] as const;
const REQUIRED_ARRAY_FIELDS = ["entity_aliases", "entity_members", "tags"] as const;
const DATE_FIELDS = ["published_at", "issued_at", "record_date"] as const;

function assertMetadata(metadata: HistoricalMetadata, headingId: string, line: number, seen: Set<string>): void {
  const id = headingId;
  if (metadata.id !== headingId) {
    throw new RagParseError("E103", `JSON 中的 id「${String(metadata.id)}」与标题「${headingId}」不一致`, line, id);
  }
  if (seen.has(metadata.id)) {
    throw new RagParseError("E104", "记录编号重复", line, id);
  }
  for (const field of REQUIRED_TEXT_FIELDS) {
    if (!requiredString((metadata as unknown as Record<string, unknown>)[field])) {
      throw new RagParseError("E105", `必填字段「${field}」缺失或为空`, line, id);
    }
  }
  if (!/^https:\/\//.test(metadata.source_url)) {
    throw new RagParseError("E106", "source_url 必须是 https 链接", line, id);
  }
  for (const field of REQUIRED_ARRAY_FIELDS) {
    const value = (metadata as unknown as Record<string, unknown>)[field];
    if (!stringArray(value)) {
      throw new RagParseError("E107", `字段「${field}」必须是字符串数组`, line, id);
    }
  }
  if (metadata.current_status_verified !== false) {
    throw new RagParseError("E108", "current_status_verified 必须为 false（历史资料不代表当前状态）", line, id);
  }
  if (metadata.entity_aliases.includes(metadata.entity_name)) {
    throw new RagParseError("E112", "别名与标准名重复", line, id);
  }
  if (metadata.category != null && !CATEGORY_SET.has(String(metadata.category))) {
    throw new RagParseError("E110", `分类「${String(metadata.category)}」不在五大标准维度内`, line, id);
  }
  for (const field of DATE_FIELDS) {
    const value = metadata[field];
    if (value != null && !DATE_PATTERN.test(String(value))) {
      throw new RagParseError("E111", `字段「${field}」日期格式应为 YYYY-MM-DD，实为「${String(value)}」`, line, id);
    }
  }
}

export function parseHistoricalLibrary(markdown: string): HistoricalRecord[] {
  if (typeof markdown !== "string") throw new RagParseError("E001", "RAG 源必须是 Markdown 文本", 1);
  const text = markdown.replace(/\r\n/g, "\n");
  const headings = [...text.matchAll(/^## (SH\d{3,})｜/gm)];
  if (!headings.length) throw new RagParseError("E002", "RAG 源中没有任何记录标题", 1);

  const records: HistoricalRecord[] = [];
  const ids = new Set<string>();
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    const start = heading.index ?? 0;
    const end = index + 1 < headings.length ? (headings[index + 1].index ?? text.length) : text.length;
    const block = text.slice(start, end);
    const id = heading[1];
    const line = lineOf(text, start);

    const json = /^\x60{3}json[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}/m.exec(block);
    if (!json) throw new RagParseError("E101", "记录缺少 ```json 元数据块", line, id);

    let value: unknown;
    try {
      value = JSON.parse(json[1]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "未知错误";
      throw new RagParseError("E102", `元数据 JSON 无法解析：${reason}`, line, id);
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new RagParseError("E102", "元数据必须是 JSON 对象", line, id);
    }

    const metadata = value as HistoricalMetadata;
    assertMetadata(metadata, id, line, ids);
    ids.add(metadata.id);

    records.push({
      metadata,
      text: block.trim(),
      overview: section(block, "历史问题概括（整理者归纳）", line, id),
      affectedScope: section(block, "涉及范围", line, id),
      handling: section(block, "当时处理进展", line, id),
      limitations: section(block, "使用限制", line, id),
    });
  }
  return records;
}

export interface LibraryLintIssue {
  code: string;
  id: string;
  line: number;
  message: string;
}

export interface LibraryLintReport {
  total: number;
  issues: LibraryLintIssue[];
  /** 便于内容同学跑进度：命中各分类的记录数。 */
  categoryCounts: Record<string, number>;
}

/**
 * 内容质量体检：不阻断构建，只列出待补项。
 * 严格性错误（缺章节、JSON 坏、URL 非 https）由 parseHistoricalLibrary 直接抛错。
 */
export function lintLibrary(markdown: string): LibraryLintReport {
  const text = markdown.replace(/\r\n/g, "\n");
  const records = parseHistoricalLibrary(markdown);
  const issues: LibraryLintIssue[] = [];
  const categoryCounts: Record<string, number> = Object.fromEntries(RAG_CATEGORIES.map((item) => [item, 0]));
  const nameByDistrict = new Map<string, Set<string>>();

  const positions = [...text.matchAll(/^## (SH\d{3,})｜/gm)].map((match) => match.index ?? 0);
  records.forEach((record, index) => {
    const line = lineOf(text, positions[index] ?? 0);
    const { metadata } = record;
    if (!metadata.category) {
      issues.push({ code: "E201", id: metadata.id, line, message: "缺少分类（category）" });
    } else {
      categoryCounts[String(metadata.category)] = (categoryCounts[String(metadata.category)] ?? 0) + 1;
    }
    if (!metadata.entity_aliases.length) {
      issues.push({ code: "E202", id: metadata.id, line, message: "没有别名，同音错字或后缀差异时易漏检" });
    }
    if (!metadata.address) {
      issues.push({ code: "E203", id: metadata.id, line, message: "无地址，地址辅助校验不可用" });
    }
    const key = `${metadata.city}|${metadata.district}`;
    const names = nameByDistrict.get(key) ?? new Set<string>();
    if (names.has(metadata.entity_name)) {
      issues.push({ code: "E204", id: metadata.id, line, message: "同区存在同名小区，需用别名或分期名区分" });
    }
    names.add(metadata.entity_name);
    nameByDistrict.set(key, names);
  });

  return { total: records.length, issues, categoryCounts };
}
