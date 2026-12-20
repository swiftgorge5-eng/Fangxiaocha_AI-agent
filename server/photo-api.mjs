import { CoreError } from "../src/core/errors.ts";
import { UnrelatedPhotosError, createMultiroomPhotoObserver } from "../src/photo/index.ts";

export const PHOTO_API_PATH = "/api/photo-observations";

const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(res, status, payload, headers = {}) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function sendError(res, error) {
  sendJson(res, error.status, { code: error.code, message: error.message });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
      } else if (!tooLarge) {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new ApiError(413, "PAYLOAD_TOO_LARGE", "照片请求超过大小限制。"));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new ApiError(400, "INVALID_REQUEST", "照片请求格式无效。"));
      }
    });
    req.on("aborted", () => reject(new ApiError(400, "INVALID_REQUEST", "照片请求已中断。")));
    req.on("error", () => reject(new ApiError(400, "INVALID_REQUEST", "照片请求读取失败。")));
  });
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

export function createPhotoApiHandler({ apiKey = "", fetchImpl, timeoutMs = 120_000 } = {}) {
  const configuredKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const observer = createMultiroomPhotoObserver({ provider: "deepseek", fetchImpl, timeoutMs });

  return async function photoApiHandler(req, res, next) {
    let pathname = "";
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      // Connect/Vite will handle a malformed or unrelated URL.
    }
    if (pathname !== PHOTO_API_PATH) {
      if (typeof next === "function") next();
      else sendJson(res, 404, { code: "NOT_FOUND", message: "接口不存在。" });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { code: "METHOD_NOT_ALLOWED", message: "仅支持 POST 请求。" }, { Allow: "POST" });
      return;
    }
    if (!configuredKey) {
      req.resume();
      sendError(res, new ApiError(503, "SERVER_NOT_CONFIGURED", "开发者尚未配置模型服务。"));
      return;
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    const abortIfDisconnected = () => {
      if (!res.writableEnded) abort();
    };
    req.once("aborted", abort);
    res.once("close", abortIfDisconnected);

    try {
      const photos = validatedPhotos(await readJson(req));
      const result = await observer({
        photos,
        apiKey: configuredKey,
        provider: "gemini",
        signal: controller.signal,
      });
      if (!controller.signal.aborted) sendJson(res, 200, result);
    } catch (error) {
      if (controller.signal.aborted || res.destroyed) return;
      if (error instanceof UnrelatedPhotosError) {
        sendJson(res, 422, { code: "UNRELATED_PHOTOS", positions: error.positions });
        return;
      }
      if (error instanceof ApiError) sendError(res, error);
      else sendError(res, upstreamError(error));
    } finally {
      req.off("aborted", abort);
      res.off("close", abortIfDisconnected);
    }
  };
}

export function createPhotoApiPlugin(options = {}) {
  const handler = createPhotoApiHandler(options);
  return {
    name: "local-team-photo-api",
    configureServer(server) {
      server.middlewares.use(handler);
    },
  };
}
