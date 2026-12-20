export type Evidence = {
  id: string; source: "photo"; room: string; fact: string;
  state: "present" | "absent" | "unknown";
};
export type Summary = { kind: "photo"; evidence: Evidence[] };
export type ReportInput = {
  reportId: string;
  revision: string;
  summary: { kind: "photo"; evidence: Array<Omit<Evidence, "state"> & { state?: Evidence["state"] }> };
  analysisIntegrity?: unknown;
};
export type Binding = { kind: "general" | "sample" } | ({ kind: "report" } & ReportInput);
export type Message = { role: "user" | "assistant"; text: string };
export type Turn = {
  question: string;
  status: "pending" | "model" | "cancelled" | "failed" | "preset";
  answer?: string;
  citations?: string[];
};
export type Payload = {
  version: 1; requestId: string; scope: string; epoch: number;
  question: string; history: Message[]; report?: Summary;
  consent: { policy: "v1"; parts: ("question" | "history" | "report")[] };
};

// Mirrors P5-B without importing the server prompt into the browser.
const blocked = /data\s*:\s*image|base64\s*[,;:]|(?:api[_ -]?key|bearer)\s*[:= ]|sk-[\w-]{6,}|(?:\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)|[A-Za-z0-9+/]{100,}={0,2}|1[3-9]\d{9}|(?:路|街|巷|弄)\s*\d+号/i;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function safe(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && !!value.trim() && !blocked.test(value);
}
export function safeReportId(value: unknown): value is string {
  return typeof value === "string" && (uuid.test(value) || (safe(value, 128) && !/\.(?:jpe?g|png|webp|heic|pdf|json)$/i.test(value)));
}

// Random UUID digits can occasionally match the server's phone-number filter.
export function opaqueId(): string {
  let id;
  do { id = crypto.randomUUID(); } while (!safe(id, 64));
  return id;
}

export function integrityOf(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { status, expectedCount: n, validCount: v, modelUnknownCount: u, fallbackCount: f } =
    value as Record<string, unknown>;
  const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  if (!count(n) || !count(v) || !count(u) || !count(f) || v < 1 || u > v || v + f !== n) return;
  if (status !== "partial" && !(status === "complete" && f === 0)) return;
  return { status, expectedCount: n, validCount: v, modelUnknownCount: u, fallbackCount: f };
}

export function snapshot(input: Binding) {
  if (input.kind === "general" || input.kind === "sample") return { kind: input.kind };
  if (input.kind !== "report" || !safeReportId(input.reportId) || !safe(input.revision, 128)
      || input.summary?.kind !== "photo" || !Array.isArray(input.summary.evidence)
      || !input.summary.evidence.length || input.summary.evidence.length > 8) throw Error("INVALID_REPORT");
  const ids = new Set<string>();
  const evidence = input.summary.evidence.map(({ id, source, room, state, fact }): Evidence => {
    if (typeof id !== "string" || !/^E[1-9]\d{0,3}$/.test(id) || ids.has(id)
        || source !== "photo" || !safe(room, 24) || !safe(fact, 240)) throw Error("INVALID_EVIDENCE");
    ids.add(id);
    return { id, source, room, state: state === "present" || state === "absent" ? state : "unknown", fact };
  });
  const summary: Summary = { kind: "photo", evidence };
  const analysisIntegrity = integrityOf(input.analysisIntegrity);
  return {
    kind: input.kind, reportId: input.reportId, revision: input.revision,
    integrity: analysisIntegrity?.status ?? "unknown", analysisIntegrity, summary,
  };
}

export type Snapshot = ReturnType<typeof snapshot>;

export function payload(scope: string, epoch: number, question: string, turns: readonly Turn[], report?: Summary): Payload {
  if (!safe(question, 400)) throw Error("INVALID_QUESTION");
  const history: Message[] = [];
  const fits = () => JSON.stringify([question, history, report]).length <= 4000;
  if (!fits()) throw Error("CONTEXT_TOO_LARGE");
  for (let i = turns.length - 1; i >= 0 && history.length < 12; i--) {
    const turn = turns[i];
    if (turn.status !== "model" || !safe(turn.question, 400) || !safe(turn.answer, 1600)) continue;
    history.unshift({ role: "user", text: turn.question }, { role: "assistant", text: turn.answer });
    if (!fits()) {
      history.splice(0, 2);
      break;
    }
  }
  const parts: Payload["consent"]["parts"] = ["question"];
  if (history.length) parts.push("history");
  if (report) parts.push("report");
  const body: Payload = {
    version: 1, scope, epoch, requestId: opaqueId(), question, history,
    ...(report ? { report: structuredClone(report) } : {}), consent: { policy: "v1", parts },
  };
  if (new TextEncoder().encode(JSON.stringify(body)).length > 32768) throw Error("CONTEXT_TOO_LARGE");
  return body;
}
