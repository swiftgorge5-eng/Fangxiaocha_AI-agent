/**
 * 综合研判 MVP：把“照片可见事实 + 小区历史 + 500m 空间记录 + 可选挂牌文案”
 * 合成一份按优先级排序的现场核验清单、要问中介/房东的话术、以及仍然缺失的证据。
 *
 * 边界：
 * - 纯函数，不读网络/存储/时间，不修改入参；
 * - 不输出甲醛、承重墙、产权、违法等结论；
 * - 历史/空间只作“到现场核实”的线索，不当成当前事实；
 * - 没有证据时明确写“无法判断/未关联”，不编。
 */

export type SynthesisSource = "photo" | "history" | "spatial" | "listing";
export type SynthesisSeverity = "high" | "medium" | "low";

export interface PhotoSignal {
  title?: string;
  phenomenon?: string;
  advice?: string;
  limitation?: string;
}

export interface HistoryRecord {
  title?: string;
  issue_summary?: string;
  status_label?: string;
  record_date?: string;
  tags?: string[];
  source_name?: string;
  source_url?: string;
}

export interface SpatialRecord {
  communityName?: string;
  title?: string;
  distanceM?: number;
  tags?: string[];
}

export interface SynthesisInput {
  photoObservations?: PhotoSignal[];
  photoLimitations?: PhotoSignal[];
  history?: { communityName?: string; records?: HistoryRecord[] };
  spatial?: { communityName?: string; records?: SpatialRecord[] };
  listingText?: string;
}

export interface PriorityItem {
  id: string;
  title: string;
  reason: string;
  action: string;
  severity: SynthesisSeverity;
  sources: SynthesisSource[];
}

export interface SynthesisResult {
  priorities: PriorityItem[];
  questions: string[];
  missingEvidence: string[];
  summary: string;
}

const SEVERITY_ORDER: Record<SynthesisSeverity, number> = { high: 0, medium: 1, low: 2 };

const TOPIC_RULES: Array<{ topic: string; re: RegExp }> = [
  { topic: "潮湿", re: /(渗水|漏水|水渍|返潮|霉|潮湿|起皮|鼓包)/u },
  { topic: "隔断", re: /(隔断|加建|拼接|承重|户型改动)/u },
  { topic: "翻新", re: /(翻新|补漆|新装|装修|收边|打胶)/u },
  { topic: "采光", re: /(采光|窗|遮光|朝向)/u },
  { topic: "排水", re: /(排水|地漏|积水|下水)/u },
  { topic: "消防", re: /(消防|烟感|通道|群租)/u },
];

function text(value: unknown): string {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function topicsOf(...values: unknown[]): string[] {
  const source = values.map(text).join(" ");
  return TOPIC_RULES.filter((rule) => rule.re.test(source)).map((rule) => rule.topic);
}

function normalizeKey(value: string): string {
  return value.replace(/[\s·\-—、，,：:；;（）()【】[\]]/gu, "").toLowerCase();
}

function addPriority(list: PriorityItem[], item: PriorityItem): void {
  const key = normalizeKey(item.title);
  const existing = list.find((entry) => normalizeKey(entry.title) === key);
  if (existing) {
    for (const source of item.sources) if (!existing.sources.includes(source)) existing.sources.push(source);
    if (SEVERITY_ORDER[item.severity] < SEVERITY_ORDER[existing.severity]) existing.severity = item.severity;
    return;
  }
  list.push(item);
}

function dedupe(list: string[]): string[] {
  return [...new Set(list.map((item) => text(item)).filter(Boolean))];
}

function listingQuestions(listingText: string): string[] {
  const value = text(listingText);
  if (!value) return [];
  const questions: string[] = [];
  if (/(首次出租|全新|拎包入住|精装)/u.test(value)) {
    questions.push("房源是否为首次出租？装修完成多久、是否做过空气质量检测？");
  }
  if (/(零甲醛|无甲醛|环保材料)/u.test(value)) {
    questions.push("“零甲醛/无甲醛”是否有第三方检测报告？检测时间与封闭条件是什么？");
  }
  if (/(低于市场|低价|急租|特价)/u.test(value)) {
    questions.push("租金明显偏低的原因是什么？是否存在额外费用或短期转租？");
  }
  if (/(押一付一|月付|押零)/u.test(value)) {
    questions.push("付款方式、合同期限与退租条款分别是什么？");
  }
  const rent = /(\d{3,6})\s*(?:元|块)\s*\/?\s*月/u.exec(value);
  if (rent) questions.push(`月租 ${rent[1]} 元是否包含物业费、水电与网络？`);
  const area = /(\d{2,3})\s*(?:平米|平方米|㎡)/u.exec(value);
  if (area) questions.push(`面积 ${area[1]} 平米是建筑面积还是使用面积？`);
  return dedupe(questions);
}

export function synthesize(input: SynthesisInput): SynthesisResult {
  const priorities: PriorityItem[] = [];
  const questions: string[] = [];
  const missing: string[] = [];

  const observations = Array.isArray(input.photoObservations) ? input.photoObservations : [];
  const limitations = Array.isArray(input.photoLimitations) ? input.photoLimitations : [];
  const historyRecords = Array.isArray(input.history?.records) ? input.history?.records ?? [] : [];
  const spatialRecords = Array.isArray(input.spatial?.records) ? input.spatial?.records ?? [] : [];

  const historyText = historyRecords.map((record) =>
    [record.title, record.issue_summary, ...(record.tags ?? [])].map(text).join(" ")).join(" ");
  const historyTopics = topicsOf(historyText);

  for (const observation of observations) {
    const title = text(observation.title) || "照片可见的待核实项";
    const phenomenon = text(observation.phenomenon);
    const advice = text(observation.advice);
    if (!advice) continue;
    const topics = topicsOf(title, phenomenon);
    const matchedHistory = topics.some((topic) => historyTopics.includes(topic));
    addPriority(priorities, {
      id: `photo:${normalizeKey(title)}`,
      title,
      reason: [phenomenon, matchedHistory ? "小区历史记录出现过同类问题，需重点核对" : ""].filter(Boolean).join("；"),
      action: advice,
      severity: matchedHistory || topics.some((topic) => ["潮湿", "隔断", "消防"].includes(topic))
        ? "high"
        : "medium",
      sources: matchedHistory ? ["photo", "history"] : ["photo"],
    });
  }

  for (const record of historyRecords) {
    const summary = text(record.issue_summary) || text(record.title);
    if (!summary) continue;
    const topics = topicsOf(summary, ...(record.tags ?? []));
    const severe = topics.some((topic) => ["潮湿", "隔断", "消防"].includes(topic));
    if (!severe) continue;
    addPriority(priorities, {
      id: `history:${normalizeKey(record.title ?? summary)}`,
      title: `历史线索：${text(record.title) || "小区历史记录"}`,
      reason: [
        summary,
        record.record_date ? `记录日期 ${text(record.record_date)}` : "",
        "历史记录只代表当时情况，不代表当前状态",
      ].filter(Boolean).join("；"),
      action: "向房东/中介/物业核实该问题是否已处理，并到现场看对应部位",
      severity: "high",
      sources: ["history"],
    });
  }

  for (const record of spatialRecords) {
    const distance = Number(record.distanceM);
    if (!Number.isFinite(distance) || distance < 0 || distance > 500) continue;
    const summary = text(record.title) || text(record.communityName) || "周边 500 米内的历史记录";
    addPriority(priorities, {
      id: `spatial:${normalizeKey(summary)}`,
      title: `周边 500 米：${summary}`,
      reason: `${Math.round(distance)} 米内的历史记录只作线索，需结合本房源实际情况核实`,
      action: "现场确认该点位与本房源是否同一小区/同一期，并核对问题现状",
      severity: "medium",
      sources: ["spatial"],
    });
  }

  questions.push(...listingQuestions(input.listingText ?? ""));

  if (!observations.length) missing.push("还没有可用于研判的照片观察；建议先上传客厅、厨房、卫生间、窗边等关键位置。");
  if (!input.history?.communityName) missing.push("还没有关联小区历史记录；可在报告里补充小区名后查询。");
  if (limitations.length) missing.push(`有 ${limitations.length} 项照片无法判断，建议补拍对应位置或到现场确认。`);
  if (!input.listingText) missing.push("还没有挂牌文案/租金信息；补充后可校验“低价、首次出租、精装”等宣传口径。");

  const sorted = priorities
    .sort((a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.title.localeCompare(b.title, "zh-CN"))
    .slice(0, 8);

  const summary = sorted.length
    ? `共 ${sorted.length} 项优先核实、${questions.length} 个要问的问题；历史与周边记录只作线索，不代表当前事实。`
    : "当前没有足够的照片/历史线索形成优先清单；请补充照片、小区名或挂牌信息后再研判。";

  return {
    priorities: sorted,
    questions: dedupe(questions).slice(0, 6),
    missingEvidence: dedupe(missing).slice(0, 4),
    summary,
  };
}
