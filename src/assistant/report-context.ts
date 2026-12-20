import { REPORT_CATEGORIES } from "../core/report-rules.ts";
import { integrityOf, safeReportId, type Summary } from "./context.ts";
import { collectTargets, comparisons, describe, record, roomsFor, rows, type Target } from "./evidence.ts";
import { createSessions } from "./session.ts";
import type { Client } from "./client.ts";

// Local change detector only. Neither a credential nor an authorization boundary.
function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0");
}

function limited(reason: "sample" | "failed" | "unsupported" | "empty" | "invalid") {
  return { ready: false as const, reason };
}

export function buildReportContext(input: unknown) {
  const report = record(input);
  const photos = rows(report.photos);
  if (report.demo || report.homeExample || report.sampleRooms || report.mode === "mock"
      || photos.some(p => p.sample) || (Array.isArray(report.issues) && "report" in report && !report.type)) {
    return limited("sample");
  }
  if (report.type !== "photo") return limited("unsupported");
  const raw = record(report.analysisIntegrity);
  if (report.status === "failed" || raw.status === "failed" || raw.validCount === 0) return limited("failed");
  if (!safeReportId(report.id)) return limited("invalid");
  if (!photos.length) return limited("empty");
  const ids = photos.map(p => p.id).filter(id => typeof id === "string" && id);
  if (new Set(ids).size !== ids.length) return limited("invalid");
  const rooms = roomsFor(photos, rows(report.photoRooms));
  const { items, consistent, unavailableCount } = collectTargets(report, rooms);
  if (!items.length) return limited("empty");
  const parsed = integrityOf(report.analysisIntegrity);
  const unknowns = items.filter(t => t.state === "unknown").length;
  // Older P2 snapshots retained group counts but no category/state per item.
  const oldGroups = items.every(t => !t.category) && parsed?.status === "partial";
  const verified = parsed && (consistent || oldGroups) && parsed.expectedCount === photos.length * REPORT_CATEGORIES.length
    && parsed.expectedCount === items.length && parsed.fallbackCount + parsed.modelUnknownCount === unavailableCount
    ? parsed : undefined;
  const status = verified?.status ?? ("analysisIntegrity" in report ? "unverified" : "legacy");
  const insufficient = unknowns === items.length;
  const completeness = !verified ? (status === "legacy" ? "无完整性统计。" : "完整性未核实。")
    : verified.status === "partial" ? "仅部分完成，缺失" + verified.fallbackCount + "项，缺失不代表安全。"
    : "观察槽位完整，不代表安全。";
  const notice = completeness + (insufficient ? "证据不足。" : "")
    + (unknowns && (!verified || verified.fallbackCount) ? "无法逐项区分补齐与主动未知。" : "");
  const groups = comparisons(report, rooms, items);
  const revision = "v-" + fingerprint([report.revision, report.updatedAt, report.createdAt,
    photos.map(p => p.id), rooms, status, verified, items, groups]);
  const selected = items.filter(t => t.state === "present").slice(0, 8);
  for (const group of groups) {
    if (selected.length + group.length <= 8) selected.push(...group);
  }
  for (const state of ["absent", "unknown"]) {
    for (const t of items) if (t.state === state && selected.length < 8) selected.push(t);
  }
  selected.sort((a, b) => a.photoIndex - b.photoIndex);
  const targets: Record<string, Target> = {};
  const offset = parseInt(fingerprint([report.id, revision]), 16) % 9999;
  const summary: Summary = { kind: "photo", evidence: selected.map((t, i) => {
    const id = "E" + (1 + (offset + i) % 9999);
    targets[id] = t;
    return { id, room: t.room, source: "photo", state: t.state, fact: describe(t, notice) };
  }) };
  const omitted = items.length + groups.flat().length - selected.length;
  const preview = [notice, ...(omitted ? ["仅发送选中条目，另有" + omitted + "条未发送。"] : []),
    ...summary.evidence.map(e => e.id + " " + e.room + " " + e.fact)].join("\n");
  return {
    ready: true as const, status, insufficient, omitted, targets, preview,
    binding: { kind: "report" as const, reportId: report.id, revision, summary, analysisIntegrity: verified },
  };
}

type Ready = Extract<ReturnType<typeof buildReportContext>, { ready: true }>;
type Reference = { scope: string; epoch: number; revision: string; ids: readonly string[] };

// Keep only the active map. Returning to a saved report rebuilds it deterministically.
export function createReportSessions(client?: Client) {
  const sessions = createSessions(client);
  let active: Ready | undefined;
  let blocked = false;

  function general() {
    active = undefined;
    blocked = false;
    return sessions.open({ kind: "general" });
  }

  function openReport(input: unknown) {
    const result = buildReportContext(input);
    active = result.ready ? result : undefined;
    blocked = !result.ready;
    if (result.ready) sessions.open(result.binding);
    else {
      const id = record(input).id;
      if (typeof id === "string" && result.reason !== "sample") sessions.removeReport(id);
      sessions.cancel();
      sessions.open({ kind: result.reason === "sample" ? "sample" : "general" });
    }
    return structuredClone(result);
  }

  function removeReport(id: string) {
    if (active?.binding.reportId === id) active = undefined;
    sessions.removeReport(id);
  }

  function resolve(ref: Reference) {
    const view = sessions.view();
    const context = active;
    if (!context || !ref || ref.scope !== view.id || ref.epoch !== view.epoch || ref.revision !== context.binding.revision
        || !Array.isArray(ref.ids) || ref.ids.length > 8 || new Set(ref.ids).size !== ref.ids.length
        || ref.ids.some(id => typeof id !== "string" || !Object.hasOwn(context.targets, id))) return null;
    return structuredClone(ref.ids.map(id => context.targets[id]));
  }

  function prepare(...args: Parameters<typeof sessions.prepare>) {
    if (blocked) throw Error("LOCAL_ONLY");
    return sessions.prepare(...args);
  }
  function prepareRetry(...args: Parameters<typeof sessions.prepareRetry>) {
    if (blocked) throw Error("LOCAL_ONLY");
    return sessions.prepareRetry(...args);
  }
  const { view, submit, preset, clear, cancel, newConversation } = sessions;
  return { general, openReport, removeReport, resolve, prepare, prepareRetry,
    view, submit, preset, clear, cancel, newConversation };
}
