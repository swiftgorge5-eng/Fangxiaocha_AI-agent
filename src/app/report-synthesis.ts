import { synthesize, type SynthesisResult } from "../agent/synthesize.ts";

export interface ReportPhotoSignal {
  title?: string;
  phenomenon?: string;
  advice?: string;
  limitation?: string;
}

export interface ReportHistoryLike {
  entity_name?: string;
  title?: string;
  issue_summary?: string;
  overview?: string;
  record_date?: string;
  published_at?: string;
  tags?: string[];
  source_name?: string;
  source_url?: string;
}

export interface ReportLike {
  type?: string;
  name?: string;
  communityLabel?: string;
  listingText?: string;
  observations?: ReportPhotoSignal[];
  limitations?: ReportPhotoSignal[];
  items?: ReportHistoryLike[];
  synthesis?: SynthesisResult | null;
}

export interface CorpusRecordLike {
  entity_name?: string;
  entity_aliases?: string[];
  issue_summary?: string;
  overview?: string;
  record_date?: string;
  published_at?: string;
  tags?: string[];
  source_name?: string;
  source_url?: string;
}

function historyRecord(item: ReportHistoryLike) {
  return {
    title: item.entity_name ?? item.title ?? "",
    issue_summary: item.issue_summary ?? item.overview ?? "",
    record_date: item.record_date ?? item.published_at ?? "",
    tags: Array.isArray(item.tags) ? item.tags : [],
    source_name: item.source_name ?? "",
    source_url: item.source_url ?? "",
  };
}

/** 从报告对象 + 当前知识库记录生成综合研判（纯函数，不修改 report）。 */
export function buildReportSynthesis(report: ReportLike, corpus: readonly CorpusRecordLike[]): SynthesisResult {
  const photoObservations = (report.observations ?? [])
    .filter((item) => item && item.advice)
    .map((item) => ({ title: item.title, phenomenon: item.phenomenon, advice: item.advice }));
  const photoLimitations = (report.limitations ?? [])
    .map((item) => ({ title: item.title, phenomenon: item.phenomenon, limitation: item.limitation }));

  let historyRecords: ReturnType<typeof historyRecord>[] = [];
  if (report.type === "community") {
    historyRecords = (report.items ?? []).map(historyRecord);
  } else if (report.communityLabel) {
    historyRecords = corpus
      .filter((record) =>
        record.entity_name === report.communityLabel ||
        (record.entity_aliases ?? []).includes(report.communityLabel as string))
      .slice(0, 3)
      .map(historyRecord);
  }

  return synthesize({
    photoObservations,
    photoLimitations,
    history: { communityName: report.communityLabel ?? report.name ?? "", records: historyRecords },
    listingText: report.listingText ?? "",
  });
}

const SEVERITY_LABELS = { high: "优先核实", medium: "建议核实", low: "了解" } as const;

/** 生成报告页的综合研判 HTML；escape 由调用方注入，避免本模块依赖 DOM。 */
export function renderSynthesisCard(result: SynthesisResult, escape: (value: string) => string, note = ""): string {
  const priorities = result.priorities
    .map((item) => `<li class="synthesis-priority synthesis-${item.severity}"><span class="synthesis-badge">${SEVERITY_LABELS[item.severity]}</span><strong>${escape(item.title)}</strong>${item.reason ? `<p>${escape(item.reason)}</p>` : ""}<p class="synthesis-action">${escape(item.action)}</p></li>`)
    .join("");
  const questions = result.questions.length
    ? `<div class="synthesis-block"><h3>要问中介/房东</h3><ul>${result.questions.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></div>`
    : "";
  const missing = result.missingEvidence.length
    ? `<div class="synthesis-block"><h3>还缺什么</h3><ul>${result.missingEvidence.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></div>`
    : "";
  if (!priorities && !questions && !missing) return "";
  const recheck = `<div class="synthesis-block synthesis-recheck"><h3>现场复核记录</h3><textarea id="report-note" class="input listing-input" maxlength="500" placeholder="记录现场看到的情况、已核实/未核实项…">${escape(note)}</textarea><button type="button" class="btn secondary" data-action="save-report-note">保存复核</button></div>`;
  return `<section class="pa-report-section synthesis-card"><div class="pa-title-row"><h2 class="pa-section-title">综合研判</h2><span class="pa-hint">规则版 · 历史/周边只作线索</span></div><p class="synthesis-summary">${escape(result.summary)}</p>${priorities ? `<ol class="synthesis-list">${priorities}</ol>` : ""}${questions}${missing}${recheck}</section>`;
}
