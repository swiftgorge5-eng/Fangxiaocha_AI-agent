import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { createPhotoApiHandler, PHOTO_API_PATH } from "./photo-api.mjs";

const TEST_KEY = "p3b-only-fake-secret-token-1234567890";
const RAW_PHOTO_DATA = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=";
const UPSTREAM_MARKER = "UPSTREAM_RAW_ERROR_MARKER_P3B";
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const BASE_PHOTO = { id: "p1", mimeType: "image/jpeg", data: "AAAA" };
const MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

function photosOf(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    mimeType: MIME_TYPES[index % MIME_TYPES.length],
    data: "AAAA",
  }));
}

function upstreamPayload(content) {
  return {
    choices: [{
      message: {
        content: typeof content === "string" ? content : JSON.stringify(content),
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
    return await run(`http://127.0.0.1:${address.port}${PHOTO_API_PATH}`);
  } finally {
    server.closeAllConnections?.();
    if (server.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  }
}

function post(url, body, extra = {}) {
  const { headers, ...rest } = extra;
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Connection: "close", ...(headers ?? {}) },
    body: typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    ...rest,
  });
}

async function readSafeError(response, expectedStatus, expectedCode) {
  const text = await response.text();
  assert.equal(response.status, expectedStatus);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json; charset=utf-8$/u);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = JSON.parse(text);
  assert.deepEqual(Object.keys(payload).sort(), ["code", "message"]);
  assert.equal(payload.code, expectedCode);
  return { text, payload };
}

function assertNoLeak(text, markers = [TEST_KEY, RAW_PHOTO_DATA, UPSTREAM_MARKER, "Error:", "/internal/photo-api.mjs"]) {
  for (const marker of markers) {
    assert.ok(!text.includes(marker), `响应不应包含敏感标记：${marker}`);
  }
}

async function withDeadline(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`等待超时：${label}`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

test("多图正常分析：两张及三张照片均按提交顺序返回归一化结果", async () => {
  const roomsById = { p1: "living_room", p2: "kitchen", p3: "bedroom" };
  const submitted = [
    { id: "p3", mimeType: "image/webp", data: "Q0ND" },
    { id: "p1", mimeType: "image/jpeg", data: "QUFB" },
    { id: "p2", mimeType: "image/png", data: "QkJC" },
  ];
  for (const count of [2, 3]) {
    const batch = submitted.slice(0, count);
    let upstreamCalls = 0;
    await withServer({
      apiKey: TEST_KEY,
      fetchImpl: async (url, init) => {
        upstreamCalls += 1;
        assert.equal(url, "https://api.deepseek.com/chat/completions");
        assert.equal(init.headers.Authorization, `Bearer ${TEST_KEY}`);
        const body = JSON.parse(init.body);
        assert.equal(body.model, "deepseek-flash");
        const content = body.messages[0].content;
        assert.match(content[0].text, /photoRooms/u);
        assert.deepEqual(
          content.slice(1),
          batch.flatMap(({ id, mimeType, data }) => [
            { type: "text", text: `下一张照片的 photoId：${id}` },
            { type: "image_url", image_url: { url: `data:${mimeType};base64,${data}` } },
          ]),
        );
        return okUpstream({
          observations: [...batch].reverse().map((photo) => ({
            photoId: photo.id,
            category: "moisture_trace",
            state: "present",
            evidence: [`${photo.id} 窗台下缘有浅褐色水渍`],
          })),
          photoRooms: [...batch].reverse().map((photo) => ({ photoId: photo.id, room: roomsById[photo.id] })),
        });
      },
    }, async (url) => {
      const response = await post(url, { photos: batch });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.schema_version, 1);
      assert.equal(payload.observations.length, count * 4);
      assert.deepEqual(
        payload.observations.map((row) => row.photoId),
        batch.flatMap(({ id }) => [id, id, id, id]),
      );
      assert.deepEqual(
        payload.photoRooms,
        batch.map(({ id }) => ({ photoId: id, room: roomsById[id] })),
      );
      for (const photo of batch) {
        const present = payload.observations.find((row) => row.photoId === photo.id && row.category === "moisture_trace");
        assert.equal(present.state, "present");
        assert.deepEqual(present.evidence, [`${photo.id} 窗台下缘有浅褐色水渍`]);
      }
      assert.deepEqual(payload.crossRoomObservations, []);
    });
    assert.equal(upstreamCalls, 1);
  }
});

test("六张照片上限：正常处理并保持照片ID与顺序", async () => {
  const batch = photosOf(6);
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async (_url, init) => {
      upstreamCalls += 1;
      const content = JSON.parse(init.body).messages[0].content;
      assert.equal(content.filter((part) => part.type === "image_url").length, 6);
      assert.deepEqual(
        content.filter((part) => part.type === "text").slice(1).map((part) => part.text),
        batch.map(({ id }) => `下一张照片的 photoId：${id}`),
      );
      return okUpstream({
        observations: [{ photoId: "p6", category: "daylight_cue", state: "present", evidence: ["画面左侧窗边有光斑"] }],
        photoRooms: [...batch].reverse().map(({ id }) => ({
          photoId: id,
          room: id === "p6" ? "living_room" : "bedroom",
        })),
      });
    },
  }, async (url) => {
    const response = await post(url, { photos: batch });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.observations.length, 24);
    assert.equal(payload.photoRooms.length, 6);
    assert.deepEqual(payload.photoRooms.map((row) => row.photoId), batch.map(({ id }) => id));
    assert.equal(payload.photoRooms[5].room, "living_room");
    const present = payload.observations.find((row) => row.photoId === "p6" && row.category === "daylight_cue");
    assert.equal(present.state, "present");
    assert.deepEqual(present.evidence, ["画面左侧窗边有光斑"]);
    const unknown = payload.observations.find((row) => row.photoId === "p1" && row.category === "moisture_trace");
    assert.equal(unknown.state, "unknown");
    assert.ok(unknown.evidence.length > 0);
  });
  assert.equal(upstreamCalls, 1);
});

test("响应归一化：缺失类别补 unknown、空间标签冲突/非法降级并过滤无依据跨房间对照", async () => {
  const batch = photosOf(2);
  let firstCalls = 0;
  const first = await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      firstCalls += 1;
      return okUpstream({
        observations: [
          { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["画面右下角墙脚有大片深褐色水渍"] },
          { photoId: "p2", category: "daylight_cue", state: "unknown", evidence: ["窗边被窗帘遮挡"] },
          { photoId: "ghost", category: "moisture_trace", state: "present", evidence: ["不应出现"] },
          { photoId: "p1", category: "daylight_cue", state: "present", evidence: ["这里可能有甲醛问题"] },
        ],
        photoRooms: [
          { photoId: "p1", room: "living_room" },
          { photoId: "p1", room: "kitchen" },
          { photoId: "p2", room: "invalid_room" },
          { photoId: "ghost", room: "bedroom" },
        ],
        crossRoomObservations: [{
          evidence: [
            { photoId: "p1", phenomenon: "门框表面光滑" },
            { photoId: "p2", phenomenon: "柜门下沿有掉漆" },
          ],
          verification: "到现场对照柜门饰面。",
        }],
      });
    },
  }, async (url) => {
    const response = await post(url, { photos: batch });
    assert.equal(response.status, 200);
    return response.json();
  });
  assert.equal(firstCalls, 1);
  assert.equal(first.observations.length, 8);
  assert.deepEqual(first.photoRooms, [
    { photoId: "p1", room: "unknown" },
    { photoId: "p2", room: "unknown" },
  ]);
  assert.deepEqual(first.crossRoomObservations, []);
  assert.ok(first.observations.every((row) => row.photoId === "p1" || row.photoId === "p2"));
  const p1Moisture = first.observations.find((row) => row.photoId === "p1" && row.category === "moisture_trace");
  assert.equal(p1Moisture.state, "present");
  assert.deepEqual(p1Moisture.evidence, ["画面右下角墙脚有大片深褐色水渍"]);
  const p1Daylight = first.observations.find((row) => row.photoId === "p1" && row.category === "daylight_cue");
  assert.equal(p1Daylight.state, "unknown");
  assert.equal(p1Daylight.evidence.length, 1);
  assert.ok(p1Daylight.evidence[0]);
  assert.ok(!p1Daylight.evidence[0].includes("甲醛"));
  const p2Daylight = first.observations.find((row) => row.photoId === "p2" && row.category === "daylight_cue");
  assert.equal(p2Daylight.state, "unknown");
  assert.deepEqual(p2Daylight.evidence, ["窗边被窗帘遮挡"]);
  for (const row of first.observations) {
    if (row.state === "unknown") assert.ok(row.evidence.length > 0);
  }

  let secondCalls = 0;
  const second = await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      secondCalls += 1;
      return okUpstream({
        observations: [
          { photoId: "p1", category: "renovation_trace", state: "absent", evidence: ["客厅门框表面光滑，颜色均匀"] },
          { photoId: "p2", category: "renovation_trace", state: "present", evidence: ["厨房门框下沿有掉漆，露出浅色底材"] },
          { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["窗台下缘有浅褐色水渍"] },
        ],
        photoRooms: [
          { photoId: "p2", room: "kitchen" },
          { photoId: "p1", room: "living_room" },
        ],
        crossRoomObservations: [
          {
            evidence: [
              { photoId: "p2", phenomenon: "厨房门框下沿有掉漆，露出浅色底材" },
              { photoId: "p1", phenomenon: "客厅门框表面光滑，颜色均匀" },
            ],
            verification: "到现场对照两处门框饰面。",
          },
          {
            evidence: [
              { photoId: "p1", phenomenon: "门框表面光滑" },
              { photoId: "p1", phenomenon: "门框下沿有掉漆" },
            ],
            verification: "对照同一张照片里的门框。",
          },
          {
            evidence: [
              { photoId: "p1", phenomenon: "" },
              { photoId: "p2", phenomenon: "窗台有裂纹" },
            ],
            verification: "对照窗台。",
          },
        ],
      });
    },
  }, async (url) => {
    const response = await post(url, { photos: batch });
    assert.equal(response.status, 200);
    return response.json();
  });
  assert.equal(secondCalls, 1);
  assert.deepEqual(second.photoRooms, [
    { photoId: "p1", room: "living_room" },
    { photoId: "p2", room: "kitchen" },
  ]);
  assert.equal(second.crossRoomObservations.length, 1);
  assert.deepEqual(second.crossRoomObservations[0].evidence.map((item) => item.photoId), ["p2", "p1"]);
  assert.match(second.crossRoomObservations[0].verification, /现场对照/u);
});

test("空照片列表返回 400 且不调用上游", async () => {
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({});
    },
  }, async (url) => {
    const response = await post(url, { photos: [] });
    const { text } = await readSafeError(response, 400, "INVALID_REQUEST");
    assertNoLeak(text);
  });
  assert.equal(upstreamCalls, 0);
});

test("超过六张照片返回 400 且不调用上游", async () => {
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({});
    },
  }, async (url) => {
    const response = await post(url, { photos: photosOf(7) });
    const { text } = await readSafeError(response, 400, "INVALID_REQUEST");
    assertNoLeak(text);
  });
  assert.equal(upstreamCalls, 0);
});

test("必填字段缺失及类型错误返回 400 且不调用上游", async () => {
  const invalidPayloads = [
    { photos: null },
    { photos: "p1" },
    { photos: { id: "p1" } },
    { photos: [null] },
    { photos: [[]] },
    { photos: ["p1"] },
    { photos: [42] },
    { photos: [{}] },
    { photos: [{ mimeType: "image/jpeg", data: "AAAA" }] },
    { photos: [{ id: "p1", data: "AAAA" }] },
    { photos: [{ id: "p1", mimeType: "image/jpeg" }] },
    { photos: [{ id: 1, mimeType: "image/jpeg", data: "AAAA" }] },
    { photos: [{ id: "p1", mimeType: 1, data: "AAAA" }] },
    { photos: [{ id: "p1", mimeType: null, data: "AAAA" }] },
    { photos: [{ id: "p1", mimeType: "image/jpeg", data: 1234 }] },
    { photos: [{ id: "p1", mimeType: "image/jpeg", data: ["AAAA"] }] },
    null,
    [],
    123,
  ];
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({});
    },
  }, async (url) => {
    for (const payload of invalidPayloads) {
      const response = await post(url, payload);
      const { text } = await readSafeError(response, 400, "INVALID_REQUEST");
      assertNoLeak(text);
    }
  });
  assert.equal(upstreamCalls, 0);
});

test("照片ID空白、重复及长度边界校验正确", async () => {
  let upstreamCalls = 0;
  const validId = "a".repeat(128);
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({
        observations: [{
          photoId: validId,
          category: "daylight_cue",
          state: "present",
          evidence: ["窗边光线较亮"],
        }],
        photoRooms: [{ photoId: validId, room: "living_room" }],
      });
    },
  }, async (url) => {
    const invalidBatches = [
      [{ ...BASE_PHOTO, id: "" }],
      [{ ...BASE_PHOTO, id: "   " }],
      [{ ...BASE_PHOTO, id: "\t\n" }],
      [{ ...BASE_PHOTO, id: "x".repeat(129) }],
      [
        { ...BASE_PHOTO, id: "dup", data: "AAAA" },
        { ...BASE_PHOTO, id: "dup", data: "BBBB" },
      ],
    ];
    for (const photos of invalidBatches) {
      const response = await post(url, { photos });
      const { text } = await readSafeError(response, 400, "INVALID_REQUEST");
      assertNoLeak(text);
    }
    assert.equal(upstreamCalls, 0);

    const accepted = await post(url, { photos: [{ ...BASE_PHOTO, id: validId }] });
    assert.equal(accepted.status, 200);
    const payload = await accepted.json();
    assert.equal(payload.observations.length, 4);
    assert.ok(payload.observations.every((row) => row.photoId === validId));
    const present = payload.observations.find((row) => row.category === "daylight_cue");
    assert.equal(present.state, "present");
    assert.deepEqual(present.evidence, ["窗边光线较亮"]);
    assert.deepEqual(payload.photoRooms, [{ photoId: validId, room: "living_room" }]);
  });
  assert.equal(upstreamCalls, 1);
});

test("不支持的图片格式与无效图片编码返回 400 且不调用上游", async () => {
  const invalidPhotos = [
    { ...BASE_PHOTO, mimeType: "image/svg+xml" },
    { ...BASE_PHOTO, mimeType: "image/bmp" },
    { ...BASE_PHOTO, mimeType: "image/jpg" },
    { ...BASE_PHOTO, mimeType: "IMAGE/JPEG" },
    { ...BASE_PHOTO, mimeType: "image/jpeg; charset=utf-8" },
    { ...BASE_PHOTO, mimeType: "" },
    { ...BASE_PHOTO, data: "" },
    { ...BASE_PHOTO, data: "AAA" },
    { ...BASE_PHOTO, data: "AA=A" },
    { ...BASE_PHOTO, data: "====" },
    { ...BASE_PHOTO, data: "data:image/jpeg;base64,AAAA" },
    { ...BASE_PHOTO, data: "AAAA\n" },
    { ...BASE_PHOTO, data: "AAAA " },
  ];
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({});
    },
  }, async (url) => {
    for (const photo of invalidPhotos) {
      const response = await post(url, { photos: [photo] });
      const { text } = await readSafeError(response, 400, "INVALID_REQUEST");
      assertNoLeak(text);
    }
  });
  assert.equal(upstreamCalls, 0);
});

test("非法 JSON 请求体返回 400 且不调用上游", async () => {
  const rawBodies = [
    "",
    '{"photos":',
    '{"photos":[],}',
    '{"photos":[{"id":"p1","mimeType":"image/jpeg","data":"AAAA"}],}',
    "not json",
    "[1,",
  ];
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({});
    },
  }, async (url) => {
    for (const body of rawBodies) {
      const response = await post(url, body);
      const { text } = await readSafeError(response, 400, "INVALID_REQUEST");
      assertNoLeak(text);
    }
  });
  assert.equal(upstreamCalls, 0);
});

test("请求体大小边界：恰好16MB的合法请求可处理，超出1字节返回413", async () => {
  const base = JSON.stringify({ photos: [BASE_PHOTO] });
  const exact = base + " ".repeat(MAX_BODY_BYTES - Buffer.byteLength(base));
  assert.equal(Buffer.byteLength(exact), MAX_BODY_BYTES);
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({
        observations: [{
          photoId: "p1",
          category: "moisture_trace",
          state: "present",
          evidence: ["窗台下缘有浅褐色水渍"],
        }],
      });
    },
  }, async (url) => {
    const accepted = await post(url, exact);
    assert.equal(accepted.status, 200);
    const payload = await accepted.json();
    assert.equal(payload.observations.length, 4);
    assert.equal(upstreamCalls, 1);

    const tooLarge = await post(url, `${exact} `);
    const { text } = await readSafeError(tooLarge, 413, "PAYLOAD_TOO_LARGE");
    assertNoLeak(text);
  });
  assert.equal(upstreamCalls, 1);
});

test("上游无效响应返回脱敏502且仅调用一次上游", async () => {
  const scenarios = [
    {
      name: "外层非JSON",
      response: () => new Response(`${UPSTREAM_MARKER} not json`, { status: 200 }),
    },
    {
      name: "缺少choices",
      response: () => new Response(JSON.stringify({ error: UPSTREAM_MARKER }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    },
    {
      name: "模型内容截断",
      response: () => okUpstream('{"observations":['),
    },
  ];
  for (const scenario of scenarios) {
    let upstreamCalls = 0;
    await withServer({
      apiKey: TEST_KEY,
      fetchImpl: async () => {
        upstreamCalls += 1;
        return scenario.response();
      },
    }, async (url) => {
      const response = await post(url, { photos: [BASE_PHOTO] });
      const { text } = await readSafeError(response, 502, "UPSTREAM_FAILED");
      assertNoLeak(text);
    });
    assert.equal(upstreamCalls, 1, scenario.name);
  }
});

test("上游空输出：空内容返回502，空对象或空观察归一化为全部unknown", async () => {
  let emptyContentCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      emptyContentCalls += 1;
      return okUpstream("");
    },
  }, async (url) => {
    const response = await post(url, { photos: [BASE_PHOTO] });
    const { text } = await readSafeError(response, 502, "UPSTREAM_FAILED");
    assertNoLeak(text);
  });
  assert.equal(emptyContentCalls, 1);

  for (const content of [{}, { observations: [] }]) {
    let upstreamCalls = 0;
    await withServer({
      apiKey: TEST_KEY,
      fetchImpl: async () => {
        upstreamCalls += 1;
        return okUpstream(content);
      },
    }, async (url) => {
      const response = await post(url, { photos: [BASE_PHOTO] });
      assert.equal(response.status, 200);
      const payload = await response.json();
      assert.equal(payload.schema_version, 1);
      assert.equal(payload.observations.length, 4);
      assert.ok(payload.observations.every((row) =>
        row.photoId === "p1" && row.state === "unknown" && row.evidence.length === 1 && row.evidence[0]));
      assert.deepEqual(payload.photoRooms, [{ photoId: "p1", room: "unknown" }]);
      assert.deepEqual(payload.crossRoomObservations, []);
    });
    assert.equal(upstreamCalls, 1);
  }
});

test("客户端中断后取消上游请求且服务可继续处理", { timeout: 10_000 }, async () => {
  let upstreamCalls = 0;
  let startedResolve;
  const started = new Promise((resolve) => { startedResolve = resolve; });
  let abortedResolve;
  const aborted = new Promise((resolve) => { abortedResolve = resolve; });

  await withServer({
    apiKey: TEST_KEY,
    timeoutMs: 10_000,
    fetchImpl: (_url, init) => {
      upstreamCalls += 1;
      if (upstreamCalls === 1) {
        startedResolve();
        return new Promise((_resolve, reject) => {
          const onAbort = () => {
            abortedResolve();
            reject(new DOMException("Aborted", "AbortError"));
          };
          if (init.signal.aborted) onAbort();
          else init.signal.addEventListener("abort", onAbort, { once: true });
        });
      }
      return okUpstream({
        observations: [{
          photoId: "p1",
          category: "moisture_trace",
          state: "present",
          evidence: ["窗台下缘有浅褐色水渍"],
        }],
      });
    },
  }, async (url) => {
    const req = http.request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    req.on("error", () => {});
    req.end(JSON.stringify({ photos: [BASE_PHOTO] }));

    await withDeadline(started, 2_000, "上游请求开始");
    req.destroy();
    await withDeadline(aborted, 2_000, "客户端断开后取消上游");
    assert.equal(upstreamCalls, 1);

    const followUp = await post(url, { photos: [BASE_PHOTO] });
    assert.equal(followUp.status, 200);
    const payload = await followUp.json();
    assert.equal(payload.observations.length, 4);
    assert.equal(upstreamCalls, 2);
  });
});

test("上游超时后中止上游请求、返回504且服务可继续处理", { timeout: 8_000 }, async () => {
  let upstreamCalls = 0;
  let upstreamAborted = false;
  await withServer({
    apiKey: TEST_KEY,
    timeoutMs: 30,
    fetchImpl: (_url, init) => {
      upstreamCalls += 1;
      if (upstreamCalls === 1) {
        return new Promise((_resolve, reject) => {
          const onAbort = () => {
            upstreamAborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          };
          if (init.signal.aborted) onAbort();
          else init.signal.addEventListener("abort", onAbort, { once: true });
        });
      }
      return okUpstream({
        observations: [{
          photoId: "p1",
          category: "moisture_trace",
          state: "present",
          evidence: ["窗台下缘有浅褐色水渍"],
        }],
      });
    },
  }, async (url) => {
    const response = await post(url, { photos: [BASE_PHOTO] });
    const { text } = await readSafeError(response, 504, "UPSTREAM_TIMEOUT");
    assertNoLeak(text);
    assert.equal(upstreamAborted, true);
    assert.equal(upstreamCalls, 1);

    const followUp = await post(url, { photos: [BASE_PHOTO] });
    assert.equal(followUp.status, 200);
    assert.equal(upstreamCalls, 2);
  });
});

test("上游失败路径仅调用一次且映射为脱敏502", async () => {
  const scenarios = [
    { name: "403", response: () => new Response(`auth ${UPSTREAM_MARKER} ${TEST_KEY}`, { status: 403 }) },
    { name: "429", response: () => new Response(`rate ${UPSTREAM_MARKER} ${TEST_KEY}`, { status: 429 }) },
    { name: "503", response: () => new Response(`service ${UPSTREAM_MARKER} ${TEST_KEY}`, { status: 503 }) },
    {
      name: "网络异常",
      response: () => {
        throw new Error(`${UPSTREAM_MARKER} ${TEST_KEY} ${RAW_PHOTO_DATA} Error: network down`);
      },
    },
  ];
  for (const scenario of scenarios) {
    let upstreamCalls = 0;
    await withServer({
      apiKey: TEST_KEY,
      fetchImpl: async () => {
        upstreamCalls += 1;
        return scenario.response();
      },
    }, async (url) => {
      const response = await post(url, { photos: [{ ...BASE_PHOTO, data: RAW_PHOTO_DATA }] });
      const { text } = await readSafeError(response, 502, "UPSTREAM_FAILED");
      assertNoLeak(text);
    });
    assert.equal(upstreamCalls, 1, scenario.name);
  }
});

test("错误响应保持HTTP契约且不泄露密钥、图片原始数据、堆栈及上游原文", async () => {
  let unexpectedCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      unexpectedCalls += 1;
      throw new Error("不应被调用");
    },
  }, async (url) => {
    const badRequest = await post(url, { photos: [] });
    const { text: badRequestText } = await readSafeError(badRequest, 400, "INVALID_REQUEST");
    assertNoLeak(badRequestText);

    const methodNotAllowed = await fetch(url, { method: "PUT", headers: { Connection: "close" } });
    const methodText = await methodNotAllowed.text();
    assert.equal(methodNotAllowed.status, 405);
    assert.equal(methodNotAllowed.headers.get("allow"), "POST");
    assert.match(methodNotAllowed.headers.get("content-type") ?? "", /^application\/json; charset=utf-8$/u);
    assert.equal(methodNotAllowed.headers.get("cache-control"), "no-store");
    const methodPayload = JSON.parse(methodText);
    assert.deepEqual(Object.keys(methodPayload).sort(), ["code", "message"]);
    assert.equal(methodPayload.code, "METHOD_NOT_ALLOWED");
    assertNoLeak(methodText);

    const tooLarge = await post(url, Buffer.alloc(MAX_BODY_BYTES + 1, 65));
    const { text: tooLargeText } = await readSafeError(tooLarge, 413, "PAYLOAD_TOO_LARGE");
    assertNoLeak(tooLargeText);
  });
  assert.equal(unexpectedCalls, 0);

  let upstreamErrorCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamErrorCalls += 1;
      return new Response(
        `${UPSTREAM_MARKER} ${TEST_KEY} ${RAW_PHOTO_DATA} Error: boom at /internal/photo-api.mjs:1:1`,
        { status: 500 },
      );
    },
  }, async (url) => {
    const response = await post(url, { photos: [{ ...BASE_PHOTO, data: RAW_PHOTO_DATA }] });
    const { text } = await readSafeError(response, 502, "UPSTREAM_FAILED");
    assertNoLeak(text);
  });
  assert.equal(upstreamErrorCalls, 1);

  let timeoutCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    timeoutMs: 20,
    fetchImpl: (_url, init) => {
      timeoutCalls += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(new Error(`Error: timeout ${TEST_KEY} ${RAW_PHOTO_DATA} ${UPSTREAM_MARKER}`)),
          { once: true },
        );
      });
    },
  }, async (url) => {
    const response = await post(url, { photos: [BASE_PHOTO] });
    const { text } = await readSafeError(response, 504, "UPSTREAM_TIMEOUT");
    assertNoLeak(text);
  });
  assert.equal(timeoutCalls, 1);
});

test("成功响应会清洗模型回显的密钥与图片数据且不泄露上游附加字段", async () => {
  let upstreamCalls = 0;
  await withServer({
    apiKey: TEST_KEY,
    fetchImpl: async () => {
      upstreamCalls += 1;
      return okUpstream({
        observations: [
          { photoId: "p1", category: "moisture_trace", state: "present", evidence: [TEST_KEY, RAW_PHOTO_DATA] },
          { photoId: "p1", category: "renovation_trace", state: "present", evidence: [`${TEST_KEY} 墙面有修补痕迹`] },
          { photoId: "p1", category: "daylight_cue", state: "present", evidence: ["窗边光线较亮"] },
        ],
        photoRooms: [{ photoId: "p1", room: "living_room", debug: RAW_PHOTO_DATA, raw: UPSTREAM_MARKER }],
        crossRoomObservations: [{
          evidence: [{ photoId: "p1", phenomenon: `${TEST_KEY} 门框表面光滑` }],
          verification: `${RAW_PHOTO_DATA} 到现场核对`,
        }],
      });
    },
  }, async (url) => {
    const response = await post(url, { photos: [{ ...BASE_PHOTO, data: RAW_PHOTO_DATA }] });
    const text = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assertNoLeak(text);
    const payload = JSON.parse(text);
    assert.equal(payload.schema_version, 1);
    assert.equal(payload.observations.length, 4);
    for (const row of payload.observations) {
      assert.deepEqual(Object.keys(row).sort(), ["category", "evidence", "photoId", "state"]);
    }
    const moisture = payload.observations.find((row) => row.category === "moisture_trace");
    assert.equal(moisture.state, "unknown");
    assert.ok(moisture.evidence.length === 1 && moisture.evidence[0]);
    const renovation = payload.observations.find((row) => row.category === "renovation_trace");
    assert.equal(renovation.state, "unknown");
    const daylight = payload.observations.find((row) => row.category === "daylight_cue");
    assert.equal(daylight.state, "present");
    assert.deepEqual(daylight.evidence, ["窗边光线较亮"]);
    assert.deepEqual(payload.photoRooms, [{ photoId: "p1", room: "living_room" }]);
    assert.deepEqual(payload.crossRoomObservations, []);
  });
  assert.equal(upstreamCalls, 1);
});
