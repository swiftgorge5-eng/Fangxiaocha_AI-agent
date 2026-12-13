/**
 * Vite/Node 适配层：把 Node 的 req/res 读成文本，交给 server/photo-handler.mjs，
 * 再写回 JSON。业务校验、超时、错误映射、观察器调用全部在共享 handler 里。
 */
import { createPhotoRequestHandler, MAX_BODY_BYTES, PHOTO_API_PATH } from "./photo-handler.mjs";

export { PHOTO_API_PATH };

class ReadError extends Error {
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

function readBody(req) {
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
        reject(new ReadError(413, "PAYLOAD_TOO_LARGE", "照片请求超过大小限制。"));
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("aborted", () => reject(new ReadError(400, "INVALID_REQUEST", "照片请求已中断。")));
    req.on("error", () => reject(new ReadError(400, "INVALID_REQUEST", "照片请求读取失败。")));
  });
}

export function createPhotoApiHandler({ apiKey = "", fetchImpl, timeoutMs = 120_000 } = {}) {
  const handle = createPhotoRequestHandler({ apiKey, fetchImpl, timeoutMs });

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
      req.resume();
      sendJson(res, 405, { code: "METHOD_NOT_ALLOWED", message: "仅支持 POST 请求。" }, { Allow: "POST" });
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
      const body = await readBody(req);
      const response = await handle({ method: req.method, pathname, body, signal: controller.signal });
      if (controller.signal.aborted || res.destroyed) return;
      sendJson(res, response.status, response.body, response.headers);
    } catch (error) {
      if (controller.signal.aborted || res.destroyed) return;
      if (error instanceof ReadError) {
        sendJson(res, error.status, { code: error.code, message: error.message });
      } else {
        sendJson(res, 502, { code: "UPSTREAM_FAILED", message: "模型服务暂时无法完成分析，请稍后重试。" });
      }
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
