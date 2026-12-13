import assert from "node:assert/strict";
import test from "node:test";
import { createPhotoRequestHandler, MAX_BODY_BYTES, PHOTO_API_PATH } from "./photo-handler.mjs";

const photosBody = JSON.stringify({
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

test("共享 handler：成功返回归一化结果", async () => {
  const handle = createPhotoRequestHandler({
    apiKey: "test-key",
    fetchImpl: async () => upstreamResponse(),
  });
  const result = await handle({ method: "POST", pathname: PHOTO_API_PATH, body: photosBody });
  assert.equal(result.status, 200);
  assert.equal(result.headers["Cache-Control"], "no-store");
  assert.equal(result.body.observations.length, 4);
  assert.deepEqual(result.body.photoRooms, [{ photoId: "p1", room: "living_room" }]);
});

test("共享 handler：非 POST / 非接口 / 无 Key / 坏 JSON 都安全拒绝", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return upstreamResponse();
  };
  const handle = createPhotoRequestHandler({ apiKey: "test-key", fetchImpl });
  assert.equal((await handle({ method: "GET", pathname: PHOTO_API_PATH, body: "" })).status, 405);
  assert.equal((await handle({ method: "POST", pathname: "/other", body: "" })).status, 404);
  assert.equal((await handle({ method: "POST", pathname: PHOTO_API_PATH, body: "{bad" })).status, 400);

  const noKey = createPhotoRequestHandler({ apiKey: "  ", fetchImpl });
  assert.equal((await noKey({ method: "POST", pathname: PHOTO_API_PATH, body: photosBody })).status, 503);
  assert.equal(calls, 0);
});

test("共享 handler：超大 body 返回 413，不发上游", async () => {
  let calls = 0;
  const handle = createPhotoRequestHandler({
    apiKey: "test-key",
    fetchImpl: async () => {
      calls += 1;
      return upstreamResponse();
    },
  });
  const result = await handle({
    method: "POST",
    pathname: PHOTO_API_PATH,
    body: "x".repeat(MAX_BODY_BYTES + 1),
  });
  assert.equal(result.status, 413);
  assert.equal(calls, 0);
});

test("共享 handler：已取消的 signal 不调上游", async () => {
  let calls = 0;
  const handle = createPhotoRequestHandler({
    apiKey: "test-key",
    fetchImpl: async () => {
      calls += 1;
      return upstreamResponse();
    },
  });
  const controller = new AbortController();
  controller.abort();
  const result = await handle({ method: "POST", pathname: PHOTO_API_PATH, body: photosBody, signal: controller.signal });
  assert.equal(result.status, 499);
  assert.equal(calls, 0);
});
