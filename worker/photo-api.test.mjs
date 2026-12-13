import assert from "node:assert/strict";
import test from "node:test";
import { createWorkerHandler } from "./photo-api.mjs";

const body = JSON.stringify({
  photos: [{ id: "p1", mimeType: "image/jpeg", data: "AAAA" }],
});

function upstreamResponse() {
  return new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          observations: [{
            photoId: "p1",
            category: "moisture_trace",
            state: "present",
            evidence: ["窗台下缘有浅褐色水渍"],
          }],
          photoRooms: [{ photoId: "p1", room: "living_room" }],
        }),
      },
    }],
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

function request(origin = "https://app.example", ip = "1.2.3.4", method = "POST") {
  return new Request("https://worker.example/api/photo-observations", {
    method,
    headers: {
      ...(origin ? { Origin: origin } : {}),
      "CF-Connecting-IP": ip,
      "Content-Type": "application/json",
    },
    body: method === "POST" ? body : undefined,
  });
}

test("Worker：允许来源成功返回并带 CORS", async () => {
  const handle = createWorkerHandler({
    apiKey: "test-key",
    fetchImpl: async () => upstreamResponse(),
    allowedOrigins: ["https://app.example"],
    counters: new Map(),
  });
  const response = await handle(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://app.example");
  const payload = await response.json();
  assert.equal(payload.observations.length, 4);
});

test("Worker：来源拒绝、OPTIONS 预检与限流", async () => {
  const counters = new Map();
  const handle = createWorkerHandler({
    apiKey: "test-key",
    fetchImpl: async () => upstreamResponse(),
    allowedOrigins: ["https://app.example"],
    limit: 2,
    counters,
    now: () => 1_800_000_000_000,
  });

  const denied = await handle(request("https://evil.example"));
  assert.equal(denied.status, 403);

  const preflight = await handle(request("https://app.example", "1.2.3.4", "OPTIONS"));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");

  assert.equal((await handle(request())).status, 200);
  assert.equal((await handle(request())).status, 200);
  const limited = await handle(request());
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("Retry-After"));
});
