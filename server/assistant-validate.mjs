import { SYSTEM_PROMPT } from "./assistant-prompt.mjs";

function fields(value, allowed) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.includes(key));
}

const blocked = /data\s*:\s*image|base64\s*[,;:]|(?:api[_ -]?key|bearer)\s*[:= ]|sk-[\w-]{6,}|(?:\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)|[A-Za-z0-9+/]{100,}={0,2}|1[3-9]\d{9}|(?:路|街|巷|弄)\s*\d+号/i;

function safe(text, max, key) {
  return typeof text === "string" && text.length <= max && text.trim().length > 0
    && !blocked.test(text) && !(key && text.includes(key));
}

function identifier(value, key) {
  return safe(value, 64, key) && /^[a-zA-Z0-9_-]+$/.test(value);
}

function validReport(report, key) {
  if (!fields(report, ["kind", "evidence"]) || report.kind !== "photo"
      || !Array.isArray(report.evidence) || !report.evidence.length || report.evidence.length > 8) return false;
  const ids = new Set();
  for (const item of report.evidence) {
    if (!fields(item, ["id", "source", "room", "state", "fact"])
        || typeof item.id !== "string" || !/^E[1-9]\d{0,3}$/.test(item.id) || ids.has(item.id)
        || item.source !== "photo" || !safe(item.room, 24, key) || !safe(item.fact, 240, key)
        || !["present", "absent", "unknown"].includes(item.state)) return false;
    ids.add(item.id);
  }
  return true;
}

export function validateRequest(data, key) {
  if (!fields(data, ["version", "requestId", "scope", "epoch", "consent", "question", "history", "report"])
      || data.version !== 1 || !identifier(data.requestId, key) || !safe(data.question, 400, key)) return false;

  const { history = [], report, scope, epoch, consent } = data;
  if (!Array.isArray(history) || history.length > 12 || history.length % 2 !== 0) return false;
  for (const [i, message] of history.entries()) {
    if (!fields(message, ["role", "text"]) || message.role !== (i % 2 ? "assistant" : "user")
        || !safe(message.text, i % 2 ? 1600 : 400, key)) return false;
  }
  if (report !== undefined && !validReport(report, key)) return false;
  if (report || history.length || scope !== undefined || epoch !== undefined) {
    if (!identifier(scope, key) || !Number.isSafeInteger(epoch) || epoch < 0) return false;
  }
  const parts = ["question"];
  if (history.length) parts.push("history");
  if (report) parts.push("report");
  if (!fields(consent, ["policy", "parts"]) || consent.policy !== "v1"
      || !Array.isArray(consent.parts) || consent.parts.length !== parts.length
      || !parts.every(part => consent.parts.includes(part))) return false;

  return JSON.stringify([data.question, history, report]).length <= 4000;
}

export function parseCompletion(payload, request, key) {
  const choice = payload?.choices?.[0];
  if (choice?.finish_reason !== "stop" || choice.message?.role !== "assistant"
      || typeof choice.message.content !== "string") return null;
  const content = choice.message.content;
  if (!content.trim()) return null;
  let result;
  try { result = JSON.parse(content); } catch { return null; }
  if (!fields(result, ["answer", "citations"]) || !safe(result.answer, 1600, key)) return null;
  const answer = result.answer.trim();
  if (SYSTEM_PROMPT.split("\n").some(line => line && answer.includes(line))
      || /(?:[A-Za-z]:[\\/]|\/(?:home|Users|srv|var|tmp|app|root|opt)\/|\bat .+:\d+:\d+|\[E\d+\])/.test(answer)) return null;
  if (!Object.hasOwn(result, "citations")) {
    // Scope is opaque. Only a valid report-free request with matching consent is general.
    if (!validateRequest(request, key) || Object.hasOwn(request, "report")
        || request.consent.parts.includes("report") || /\bE\d+\b/.test(answer)) return null;
    return { answer, citations: [], normalized: true };
  }
  if (!Array.isArray(result.citations)) return null;
  const allowed = new Set(request.report?.evidence.map(item => item.id));
  if (result.citations.length > 16 || result.citations.some(id => !allowed.has(id))) return null;
  return { answer, citations: [...new Set(result.citations)] };
}
