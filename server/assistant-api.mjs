import { ASSISTANT_PATH, createAssistantHandler } from "./assistant-handler.mjs";

// Stop reading an oversized body without destroying the response socket.
function bodyStream(req) {
  const chunks = req.iterator({ destroyOnReturn: false });
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: () => chunks.return(),
  }, { highWaterMark: 0 });
}

export function createAssistantApiHandler(options) {
  const handle = createAssistantHandler(options);
  return async function middleware(req, res, next) {
    if (req.url?.split("?")[0] !== ASSISTANT_PATH) return next();
    if (req.headers["sec-fetch-site"] === "cross-site") {
      req.resume();
      res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end('{"code":"ORIGIN_DENIED","retryable":false}');
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once("aborted", abort);
    res.once("close", abort);
    try {
      const request = new Request("http://localhost" + ASSISTANT_PATH, {
        method: req.method === "POST" ? "POST" : "GET",
        headers: {
          "content-type": req.headers["content-type"] ?? "",
          "content-length": req.headers["content-length"] ?? "",
        },
        ...(req.method === "POST" ? { body: bodyStream(req), duplex: "half" } : {}),
        signal: controller.signal,
      });
      const response = await handle(request);
      const text = await response.text();
      if (!controller.signal.aborted && !res.destroyed) {
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(text);
      }
    } catch {
      if (!controller.signal.aborted && !res.destroyed) {
        res.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end('{"code":"UPSTREAM_FAILED","retryable":true}');
      }
    } finally {
      req.off("aborted", abort);
      res.off("close", abort);
      req.resume();
    }
  };
}

export function createAssistantApiPlugin(options) {
  return {
    name: "xiaocha-assistant-api",
    configureServer(server) {
      server.middlewares.use(createAssistantApiHandler(options));
    },
  };
}
