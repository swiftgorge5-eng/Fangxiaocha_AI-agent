import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { createPhotoApiHandler, PHOTO_API_PATH } from "./photo-api.mjs";

const TEST_KEY = "test-only-deepseek-key";
const photos = [{ id: "p1", mimeType: "image/jpeg", data: "AAAA" }];

function upstreamPayload(content) {
  return {
    choices: [{
      message: {
        content: content ?? JSON.stringify({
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
  };
}

function okUpstream(content) {
  return new Response(JSON.stringify(upstreamPayload(content)), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

async function withServer(options, run) {
  const server = http.createServer(createPhotoApiHandler(options));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}${PHOTO_API_PATH}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function post(url, body = { photos }) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Connection: "close" },
    body: typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
}

test("成功：服务端团队 Key 与图片仅发往 DeepSeek，返回归一化观察", async () => {
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async (url, init) => {
      upstreamCalls += 1;
      assert.equal(url, "https://api.deepseek.com/chat/completions");
      assert.equal(init.headers.Authorization, `Bearer ${TEST_KEY}`);
      const body = JSON.parse(init.body);
      assert.equal(body.model, "deepseek-flash");
      assert.ok(body.messages[0].content.some((part) =>
        part.type === "image_url" && part.image_url.url === "data:image/jpeg;base64,AAAA"));
      return okUpstream();
    },
  }, async (url) => {
    const response = await post(url);
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(!text.includes(TEST_KEY));
    const result = JSON.parse(text);
    assert.equal(result.schema_version, 1);
    assert.equal(result.observations.length, 4);
    assert.equal(result.observations.find((row) => row.category === "moisture_trace").state, "present");
    assert.deepEqual(result.photoRooms, [{ photoId: "p1", room: "living_room" }]);
  });
  assert.equal(upstreamCalls, 1);
});

test("缺少服务端配置：503 且零上游调用", async () => {
  let upstreamCalls = 0;
  await withServer({
    apiKey: "  ",
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream();
    },
  }, async (url) => {
    const response = await post(url);
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.code, "SERVER_NOT_CONFIGURED");
    assert.ok(!JSON.stringify(payload).includes(TEST_KEY));
  });
  assert.equal(upstreamCalls, 0);
});

test("上游 401/500 与非法模型输出均返回脱敏 502", async () => {
  for (const scenario of [
    { response: new Response(`upstream secret ${TEST_KEY}`, { status: 401 }) },
    { response: new Response("upstream failure", { status: 500 }) },
    { response: okUpstream("not json") },
  ]) {
    await withServer({ apiKey: TEST_KEY, fetchImpl: async () => scenario.response }, async (url) => {
      const response = await post(url);
      const text = await response.text();
      assert.equal(response.status, 502);
      assert.equal(JSON.parse(text).code, "UPSTREAM_FAILED");
      assert.ok(!text.includes(TEST_KEY));
      assert.ok(!text.includes("upstream"));
    });
  }
});

test("上游超时返回 504", async () => {
  await withServer({
    apiKey: TEST_KEY,
    timeoutMs: 10,
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }),
  }, async (url) => {
    const response = await post(url);
    const payload = await response.json();
    assert.equal(response.status, 504);
    assert.equal(payload.code, "UPSTREAM_TIMEOUT");
  });
});

test("非法方法与非法输入均为安全 4xx，且不调用上游", async () => {
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream();
    },
  }, async (url) => {
    const getResponse = await fetch(url, { headers: { Connection: "close" } });
    await getResponse.text();
    assert.equal(getResponse.status, 405);
    assert.equal(getResponse.headers.get("allow"), "POST");

    const invalidBodies = [
      "{",
      JSON.stringify({}),
      JSON.stringify({ photos: [...photos, { ...photos[0] }] }),
      JSON.stringify({ photos: [{ ...photos[0], mimeType: "image/gif" }] }),
      JSON.stringify({ photos: [{ ...photos[0], data: "not base64" }] }),
    ];
    for (const body of invalidBodies) {
      const response = await post(url, body);
      const payload = await response.json();
      assert.equal(response.status, 400);
      assert.equal(payload.code, "INVALID_REQUEST");
    }

    const response = await post(url, Buffer.alloc(16 * 1024 * 1024 + 1, 65));
    const payload = await response.json();
    assert.equal(response.status, 413);
    assert.equal(payload.code, "PAYLOAD_TOO_LARGE");
  });
  assert.equal(upstreamCalls, 0);
});

test("无关照片：单图和混合批次均只返回本次照片序号，不生成报告", async () => {
  for (const batch of [photos, [...photos, { ...photos[0], id: "p2" }]]) {
    let calls = 0;
    await withServer({
      apiKey: TEST_KEY,
      fetchImpl: async () => {
        calls++;
        return okUpstream(JSON.stringify({ unrelatedPhotoIds: [batch.at(-1).id], detail: TEST_KEY }));
      },
    }, async url => {
      const response = await post(url, { photos: batch });
      assert.equal(response.status, 422);
      assert.deepEqual(await response.json(), { code: "UNRELATED_PHOTOS", positions: [batch.length] });
      assert.equal(calls, 1);
    });
  }
});

test("无关照片：模型给出未知、重复或错误类型的标识时不误报具体照片", async () => {
  for (const unrelatedPhotoIds of [[TEST_KEY], ["p1", "p1"], "p1"]) {
    await withServer({
      apiKey: TEST_KEY,
      fetchImpl: async () => okUpstream(JSON.stringify({ unrelatedPhotoIds })),
    }, async url => {
      const response = await post(url);
      assert.equal(response.status, 502);
      assert.equal((await response.json()).code, "UPSTREAM_FAILED");
    });
  }
});
