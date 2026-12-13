/**
 * Cloudflare Worker 适配层（也可照此改写成 Vercel Function）。
 *
 * 业务逻辑全部在 server/photo-handler.mjs；这里只做：
 * - CORS / Origin 白名单
 * - 每 IP 每天 5 次限流（优先 KV，未绑定则用 isolate 内存，明确非持久）
 * - 把 Request 文本交给共享 handler，再把结果写成 JSON Response
 *
 * 部署：
 *   wrangler secret put DEEPSEEK_API_KEY
 *   wrangler deploy
 */
import { createPhotoRequestHandler, MAX_BODY_BYTES, PHOTO_API_PATH } from "../server/photo-handler.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 5;
const memoryCounters = new Map();

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function parseOrigins(value) {
  return String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function corsHeaders(origin) {
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function clientIp(request) {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

async function bumpCounter({ counters, kv, key, limit, now }) {
  const day = Math.floor(now() / DAY_MS);
  const counterKey = `${key}:${day}`;
  if (kv && typeof kv.get === "function") {
    const current = Number(await kv.get(counterKey)) || 0;
    if (current >= limit) return { allowed: false, remaining: 0 };
    await kv.put(counterKey, String(current + 1), { expirationTtl: 2 * 24 * 60 * 60 });
    return { allowed: true, remaining: Math.max(0, limit - current - 1) };
  }
  const current = counters.get(counterKey) ?? 0;
  if (current >= limit) return { allowed: false, remaining: 0 };
  counters.set(counterKey, current + 1);
  return { allowed: true, remaining: Math.max(0, limit - current - 1) };
}

/**
 * @param {{ apiKey?: string, fetchImpl?: typeof fetch, allowedOrigins?: string[], limit?: number, kv?: unknown, counters?: Map<string, number>, now?: () => number }} options
 */
export function createWorkerHandler({
  apiKey = "",
  fetchImpl,
  allowedOrigins = [],
  limit = DEFAULT_LIMIT,
  kv,
  counters = memoryCounters,
  now = () => Date.now(),
} = {}) {
  const handle = createPhotoRequestHandler({ apiKey, fetchImpl });
  const origins = new Set(allowedOrigins);

  return async function workerFetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== PHOTO_API_PATH) {
      return json({ code: "NOT_FOUND", message: "接口不存在。" }, 404);
    }

    const origin = request.headers.get("Origin") ?? "";
    const allowOrigin = origins.has(origin) ? origin : "";
    if (request.method === "OPTIONS") {
      if (origin && !allowOrigin) return json({ code: "ORIGIN_DENIED", message: "来源不被允许。" }, 403);
      return new Response(null, { status: 204, headers: corsHeaders(allowOrigin) });
    }
    if (origin && !allowOrigin) {
      return json({ code: "ORIGIN_DENIED", message: "来源不被允许。" }, 403);
    }

    const rate = await bumpCounter({ counters, kv, key: clientIp(request), limit, now });
    if (!rate.allowed) {
      return json({ code: "RATE_LIMITED", message: "今天的分析次数已用完，请明天再试。" }, 429, {
        ...corsHeaders(allowOrigin),
        "Retry-After": String(Math.ceil((DAY_MS - (now() % DAY_MS)) / 1000)),
      });
    }

    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) {
      return json({ code: "PAYLOAD_TOO_LARGE", message: "照片请求超过大小限制。" }, 413, corsHeaders(allowOrigin));
    }

    const result = await handle({
      method: request.method,
      pathname: url.pathname,
      body,
      signal: request.signal,
    });
    return json(result.body, result.status, { ...corsHeaders(allowOrigin), ...(result.headers ?? {}) });
  };
}

export default {
  async fetch(request, env = {}) {
    const handler = createWorkerHandler({
      apiKey: env.DEEPSEEK_API_KEY ?? "",
      allowedOrigins: parseOrigins(env.ALLOWED_ORIGINS),
      limit: Number(env.PHOTO_RATE_LIMIT ?? DEFAULT_LIMIT),
      kv: env.PHOTO_RATE_KV,
    });
    return handler(request);
  },
};
