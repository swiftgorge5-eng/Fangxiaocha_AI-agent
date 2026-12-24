import { safe, type Payload } from "./context.ts";

export type Failure = "cancelled" | "timeout" | "network" | "invalid-response" | "mismatch"
  | "completion" | "connection" | "gateway" | "invalid-request" | "unavailable" | "rate-limited" | "upstream" | "forbidden";
export type Result = { ok: true; answer: string; citations: string[] } |
  { ok: false; error: Failure; reason?: "not-configured" | "static" };
export type Client = (body: Payload, signal: AbortSignal) => Promise<Result>;
const fail = (error: Failure): Result => ({ ok: false, error });

const errors: Record<number, Failure> = {
  400: "invalid-request", 403: "forbidden", 404: "unavailable", 405: "invalid-request",
  413: "invalid-request", 415: "invalid-request", 429: "rate-limited",
  502: "upstream", 503: "unavailable", 504: "timeout",
};

async function decode(response: Response, body: Payload): Promise<Result> {
  if (response.status === 503) return { ok: false, error: "unavailable", reason: "not-configured" };
  if (response.status === 404 || (response.ok && response.headers.get("content-type")?.includes("text/html"))) {
    return { ok: false, error: "unavailable", reason: "static" };
  }
  if (response.status === 502) {
    // Only map known codes. Never display provider messages or native exceptions.
    const detail = await response.json().catch(() => null);
    switch (detail?.code) {
      case "INVALID_COMPLETION": return fail("completion");
      case "ANDROID_CONNECTION_FAILED": return fail("connection");
      case "ANDROID_NON_JSON": return fail("gateway");
    }
  }
  if (!response.ok) return fail(errors[response.status] ?? "upstream");
  if (!/^application\/json(?:;|$)/i.test(response.headers.get("content-type") ?? "")) return fail("unavailable");
  let data;
  try {
    data = await response.json();
  } catch {
    return fail("invalid-response");
  }
  if (response.status !== 200 || !data || data.mode !== "model" || !safe(data.answer, 1600)
      || !Array.isArray(data.citations)
      || Object.keys(data).some(k => !["requestId", "scope", "epoch", "mode", "answer", "citations"].includes(k))) {
    return fail("invalid-response");
  }
  if (data.requestId !== body.requestId || data.scope !== body.scope || data.epoch !== body.epoch) {
    return fail("mismatch");
  }
  const allowed = new Set(body.report?.evidence.map(e => e.id));
  for (const id of data.citations) {
    if (!allowed.delete(id)) return fail("invalid-response");
  }
  return { ok: true, answer: data.answer, citations: [...data.citations] };
}

export function createClient(fetchImpl: typeof fetch = fetch, timeoutMs = 25000): Client {
  return async (body, signal) => {
    if (signal.aborted) return fail("cancelled");
    const controller = new AbortController();
    let stop!: (result: Result) => void;
    const stopped = new Promise<Result>(resolve => { stop = resolve; });
    function interrupt(reason: Failure) {
      stop(fail(reason));
      controller.abort();
    }
    const cancel = () => interrupt("cancelled");
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => interrupt("timeout"), timeoutMs);
    try {
      const pending = fetchImpl("/api/assistant", {
        method: "POST", signal: controller.signal, redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }).then(response => decode(response, body));
      return await Promise.race([pending, stopped]);
    } catch {
      return fail("network");
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  };
}
