import { PROVIDERS } from "../src/photo/providers.ts";
import { messagesFor } from "./assistant-prompt.mjs";
import { parseCompletion, validateRequest } from "./assistant-validate.mjs";

export const ASSISTANT_PATH = "/api/assistant";
const MAX_BYTES = 32 * 1024;

function reply(status, body) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...(status === 405 ? { Allow: "POST" } : {}) },
  });
}

function failure(status, code, requestId) {
  return reply(status, { requestId, code, retryable: [429, 502, 504].includes(status) });
}

async function readJson(message, limit) {
  const reader = message.body?.getReader();
  if (!reader) throw new SyntaxError();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new RangeError();
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

async function complete(data, key, fetchImpl, signal, onCompletion) {
  const { model, endpoint } = PROVIDERS.deepseek;
  const response = await fetchImpl(endpoint, {
    method: "POST", redirect: "error", signal,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({
      model, messages: messagesFor(data), stream: false, max_tokens: 512,
      thinking: { type: "disabled" }, response_format: { type: "json_object" },
    }),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    return response.status === 429 ? failure(429, "RATE_LIMITED", data.requestId)
      : failure(502, "UPSTREAM_FAILED", data.requestId);
  }
  const result = parseCompletion(await readJson(response, 64 * 1024), data, key);
  if (onCompletion && !signal.aborted) {
    // Diagnostic category only. No response content, report identifiers or secrets.
    const status = !result ? "invalid" : result.normalized ? "normalized" : "strict";
    void Promise.resolve().then(() => onCompletion(status)).catch(() => {});
  }
  if (!result) return failure(502, "INVALID_COMPLETION", data.requestId);
  const { requestId, scope, epoch } = data;
  return reply(200, { requestId, scope, epoch, mode: "model", answer: result.answer, citations: result.citations });
}

// One instance per local server. Only quota counters survive a request.
export function createAssistantHandler({
  apiKey = "", fetchImpl = fetch, onCompletion, timeoutMs = 20_000, limit = 30, now = Date.now,
} = {}) {
  const key = apiKey.trim();
  let resetAt = 0;
  let count = 0;
  let active = 0;

  return async function handle(request) {
    if (new URL(request.url).pathname !== ASSISTANT_PATH) return failure(404, "NOT_FOUND");
    if (request.method !== "POST") return failure(405, "METHOD_NOT_ALLOWED");
    const type = request.headers.get("content-type") ?? "";
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)) return failure(415, "JSON_REQUIRED");
    if (Number(request.headers.get("content-length")) > MAX_BYTES) return failure(413, "BODY_TOO_LARGE");
    let data;
    try {
      data = await readJson(request, MAX_BYTES);
    } catch (error) {
      return error instanceof RangeError ? failure(413, "BODY_TOO_LARGE") : failure(400, "INVALID_JSON");
    }
    if (!validateRequest(data, key)) return failure(400, "INVALID_REQUEST");
    const { requestId } = data;
    if (!key) return failure(503, "SERVER_NOT_CONFIGURED", requestId);
    request.signal.throwIfAborted();
    const time = now();
    if (time >= resetAt) {
      count = 0;
      resetAt = time + 60_000;
    }
    if (count >= limit || active >= 4) return failure(429, "RATE_LIMITED", requestId);
    count++;
    active++;
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeoutMs);
    const { signal } = controller;
    let onAbort;
    const stopped = new Promise((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([complete(data, key, fetchImpl, signal, onCompletion), stopped]);
    } catch {
      request.signal.throwIfAborted();
      return signal.aborted ? failure(504, "UPSTREAM_TIMEOUT", requestId)
        : failure(502, "UPSTREAM_FAILED", requestId);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      request.signal.removeEventListener("abort", abort);
      active--;
    }
  };
}
