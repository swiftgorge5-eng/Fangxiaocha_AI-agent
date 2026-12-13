/**
 * 照片观察接口的运行时无关核心：校验请求、调用观察器、映射错误。
 *
 * Vite middleware（server/photo-api.mjs）和 Cloudflare Worker / Vercel Function
 * 都只做“读 body → 调这里 → 写响应”的适配，避免两套协议再次分叉。
 */
import { CoreError } from "../src/core/errors.ts";
import { createMultiroomPhotoObserver } from "../src/photo/index.ts";

export const PHOTO_API_PATH = "/api/photo-observations";
export const MAX_BODY_BYTES = 16 * 1024 * 1024;

const MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function errorBody(error) {
  return { status: error.status, headers: { "Cache-Control": "no-store" }, body: { code: error.code, message: error.message } };
}

function validatedPhotos(payload) {
  const photos = payload && typeof payload === "object" && !Array.isArray(payload) ? payload.photos : null;
  if (!Array.isArray(photos) || photos.length < 1 || photos.length > 6) {
    throw new ApiError(400, "INVALID_REQUEST", "请提供 1 至 6 张照片。");
  }
  const ids = new Set();
  return photos.map((photo) => {
    if (!photo || typeof photo !== "object" || Array.isArray(photo)) {
      throw new ApiError(400, "INVALID_REQUEST", "照片字段无效。");
    }
    const { id, mimeType, data } = photo;
    if (
      typeof id !== "string" || !id.trim() || id.length > 128 || ids.has(id) ||
      typeof mimeType !== "string" || !MIME_TYPES.has(mimeType) ||
      typeof data !== "string" || !data || data.length % 4 !== 0 || !BASE64.test(data)
    ) {
      throw new ApiError(400, "INVALID_REQUEST", "照片字段无效。");
    }
    ids.add(id);
    return { id, mimeType, data };
  });
}

function upstreamError(error) {
  if (error instanceof CoreError && error.code === "TIMEOUT") {
    return new ApiError(504, "UPSTREAM_TIMEOUT", "模型服务响应超时，请稍后重试。");
  }
  return new ApiError(502, "UPSTREAM_FAILED", "模型服务暂时无法完成分析，请稍后重试。");
}

/**
 * @param {{ apiKey?: string, fetchImpl?: typeof fetch, timeoutMs?: number }} options
 * @returns {(request: { method?: string, pathname?: string, body?: string, signal?: AbortSignal }) => Promise<{status: number, headers?: Record<string,string>, body: unknown}>}
 */
export function createPhotoRequestHandler({ apiKey = "", fetchImpl, timeoutMs = 120_000 } = {}) {
  const configuredKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const observer = createMultiroomPhotoObserver({ provider: "deepseek", fetchImpl, timeoutMs });

  return async function handlePhotoRequest({ method = "POST", pathname = PHOTO_API_PATH, body = "", signal } = {}) {
    if (pathname !== PHOTO_API_PATH) {
      return { status: 404, headers: { "Cache-Control": "no-store" }, body: { code: "NOT_FOUND", message: "接口不存在。" } };
    }
    if (method !== "POST") {
      return {
        status: 405,
        headers: { "Cache-Control": "no-store", Allow: "POST" },
        body: { code: "METHOD_NOT_ALLOWED", message: "仅支持 POST 请求。" },
      };
    }
    if (!configuredKey) {
      return {
        status: 503,
        headers: { "Cache-Control": "no-store" },
        body: { code: "SERVER_NOT_CONFIGURED", message: "开发者尚未配置模型服务。" },
      };
    }
    if (signal?.aborted) {
      return { status: 499, headers: { "Cache-Control": "no-store" }, body: { code: "CANCELLED", message: "请求已取消。" } };
    }
    const effectiveSignal = signal ?? new AbortController().signal;
    const text = typeof body === "string" ? body : Buffer.from(body ?? "").toString("utf8");
    if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
      return errorBody(new ApiError(413, "PAYLOAD_TOO_LARGE", "照片请求超过大小限制。"));
    }

    try {
      const payload = JSON.parse(text);
      const photos = validatedPhotos(payload);
      const result = await observer({
        photos,
        apiKey: configuredKey,
        // observer 的 provider 在构造时固定为 deepseek；这里保留旧字段以兼容契约。
        provider: "gemini",
        signal: effectiveSignal,
      });
      if (effectiveSignal.aborted) {
        return { status: 499, headers: { "Cache-Control": "no-store" }, body: { code: "CANCELLED", message: "请求已取消。" } };
      }
      return { status: 200, headers: { "Cache-Control": "no-store" }, body: result };
    } catch (error) {
      if (effectiveSignal.aborted) {
        return { status: 499, headers: { "Cache-Control": "no-store" }, body: { code: "CANCELLED", message: "请求已取消。" } };
      }
      if (error instanceof SyntaxError) return errorBody(new ApiError(400, "INVALID_REQUEST", "照片请求格式无效。"));
      if (error instanceof ApiError) return errorBody(error);
      return errorBody(upstreamError(error));
    }
  };
}
