/**
 * C 模块单元测试：全离线，用 fetch 替身，不发真实请求、不需要 Key。
 * 关键一条：任何输出都必须能过 D 的 validatePhotos（契约兼容性）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildRequest, extractText, parseJsonObject } from "./providers.ts";
import { normalizeObservations, SAFE_UNKNOWN_REASON } from "./validate.ts";
import { createMultiroomPhotoObserver, createPhotoObserver } from "./observer.ts";
import { buildPrompt } from "./prompt.ts";
import { validatePhotos } from "../core/report-validation.ts";
import { toSafeError } from "../core/errors.ts";

const photos = [
  { id: "p1", mimeType: "image/webp", data: "AAAA" },
  { id: "p2", mimeType: "image/png", data: "BBBB" },
];

function okResponse(payload) {
  return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
}

test("DeepSeek 请求：Bearer 头 + data URL 图片 + json_object", () => {
  const { headers, body } = buildRequest("deepseek", photos, "提示词", "sk-demo");
  assert.equal(headers.Authorization, "Bearer sk-demo");
  assert.equal(body.response_format.type, "json_object");
  const content = body.messages[0].content;
  assert.equal(content[1].text, "下一张照片的 photoId：p1");
  assert.equal(content[2].image_url.url, "data:image/webp;base64,AAAA");
  assert.equal(content[0].text, "提示词");
});

test("Gemini 请求：x-goog-api-key 头 + inlineData + JSON 输出", () => {
  const { headers, body } = buildRequest("gemini", photos, "提示词", "g-demo");
  assert.equal(headers["x-goog-api-key"], "g-demo");
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  const parts = body.contents[0].parts;
  assert.equal(parts[0].text, "提示词");
  assert.deepEqual(parts[1], { text: "下一张照片的 photoId：p1" });
  assert.deepEqual(parts[2], { inlineData: { mimeType: "image/webp", data: "AAAA" } });
});

test("响应解析：两家的外层结构都能取到文本", () => {
  assert.equal(
    extractText("deepseek", { choices: [{ message: { content: '{"a":1}' } }] }),
    '{"a":1}',
  );
  assert.equal(
    extractText("gemini", { candidates: [{ content: { parts: [{ text: '{"a":' }, { text: "1}" }] } }] }),
    '{"a":1}',
  );
  assert.equal(extractText("gemini", {}), "");
  assert.equal(extractText("deepseek", null), "");
});

test("JSON 提取：纯 JSON、代码块包裹、带前后说明都能解析", () => {
  assert.deepEqual(parseJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonObject('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonObject('好的，结果如下：{"a":1} 以上。'), { a: 1 });
  assert.equal(parseJsonObject("完全不是 JSON"), null);
});

test("归一化：补齐缺失类别，并且能过 D 的白名单校验", () => {
  const parsed = {
    observations: [
      { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["画面右下角墙脚有大片深褐色水渍"] },
    ],
  };
  const result = normalizeObservations(parsed, ["p1", "p2"]);
  assert.equal(result.observations.length, 8);
  const validated = validatePhotos(result);
  assert.equal(validated.observations.length, 8);
  const present = validated.observations.find((row) => row.photoId === "p1" && row.category === "moisture_trace");
  assert.equal(present.state, "present");
  assert.deepEqual(present.evidence, ["画面右下角墙脚有大片深褐色水渍"]);
  const missing = validated.observations.find((row) => row.photoId === "p2" && row.category === "moisture_trace");
  assert.equal(missing.state, "unknown");
  assert.ok(missing.evidence.length > 0);
});

test("敏感词命中时丢弃该理由；理由全丢则降级为 unknown", () => {
  const parsed = {
    observations: [
      { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["这里可能有甲醛问题"] },
      { photoId: "p1", category: "renovation_trace", state: "present", evidence: ["墙面是新刷的乳胶漆"] },
    ],
  };
  const result = normalizeObservations(parsed, ["p1"]);
  assert.equal(validatePhotos(result).observations.length, 4);
  const moisture = result.observations.find((row) => row.category === "moisture_trace");
  assert.equal(moisture.state, "unknown");
  assert.ok(!moisture.evidence.some((reason) => reason.includes("甲醛")));
  const renovation = result.observations.find((row) => row.category === "renovation_trace");
  assert.equal(renovation.state, "present");
});

test("控制字符、尖括号、超长文本都会被清洗", () => {
  const parsed = {
    observations: [
      { photoId: "p1", category: "daylight_cue", state: "present", evidence: ["窗边光线很亮<b>\n窗台有阳光".repeat(20)] },
    ],
  };
  const result = normalizeObservations(parsed, ["p1"]);
  const row = result.observations.find((item) => item.category === "daylight_cue");
  assert.equal(row.state, "present");
  for (const reason of row.evidence) {
    assert.ok(reason.length <= 120);
    assert.ok(!/[<>\n]/.test(reason));
  }
  assert.equal(validatePhotos(result).observations.length, 4);
});

test("重复理由去重，未知 photoId 被丢弃", () => {
  const parsed = {
    observations: [
      { photoId: "p1", category: "partition_trace", state: "present", evidence: ["画面中间有一道隔断", "画面中间有一道隔断"] },
      { photoId: "ghost", category: "moisture_trace", state: "present", evidence: ["不该出现"] },
    ],
  };
  const result = normalizeObservations(parsed, ["p1"]);
  const row = result.observations.find((item) => item.category === "partition_trace");
  assert.deepEqual(row.evidence, ["画面中间有一道隔断"]);
  assert.equal(result.observations.length, 4);
});

test("观察器：正常返回并过契约校验", async () => {
  const observer = createPhotoObserver({
    fetchImpl: async () =>
      okResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                observations: [
                  { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["窗台下缘有浅褐色水渍"] },
                ],
              }),
            },
          },
        ],
      }),
  });
  const result = await observer({ photos, apiKey: "sk-demo-key", provider: "gemini", signal: new AbortController().signal });
  assert.equal(validatePhotos(result).observations.length, 8);
});

test("DeepSeek 实际请求：包含新提示词，单图和多图均保持 photoId 对应", async () => {
  for (const selectedPhotos of [photos.slice(0, 1), photos]) {
    const expectedIds = selectedPhotos.map((photo) => photo.id);
    let content;
    const observer = createPhotoObserver({
      fetchImpl: async (url, init) => {
        assert.equal(url, "https://api.deepseek.com/chat/completions");
        const body = JSON.parse(init.body);
        assert.equal(body.model, "deepseek-flash");
        content = body.messages[0].content;
        return okResponse({
          choices: [{
            message: {
              content: JSON.stringify({
                observations: expectedIds.map((photoId) => ({
                  photoId,
                  category: "daylight_cue",
                  state: "present",
                  evidence: [`${photoId} 对应照片左侧窗边有光斑`],
                })),
              }),
            },
          }],
        });
      },
    });
    const result = await observer({
      photos: selectedPhotos,
      apiKey: "sk-demo-key",
      provider: "gemini",
      signal: new AbortController().signal,
    });

    assert.ok(Array.isArray(content));
    assert.equal(content[0].text, buildPrompt(selectedPhotos.length));
    for (const required of ["具体物体或部位", "按协议覆盖四类", "窗边较亮", "可见光斑或投影", "可见直射光", "具体核查对象", "不写现场检查动作", "不得串图",
      "哪个位置、看到了什么具体痕迹",
      "右侧门套下沿有一块边界清晰的补漆",
      "不得据此推断近期翻新",
      "照片只覆盖局部、无法判断时用 unknown",
      "不推断施工时间、翻新次数或原因"]) {
      assert.ok(content[0].text.includes(required), `提示词缺少：${required}`);
    }
    assert.deepEqual(
      content.filter((part) => part.type === "text").slice(1).map((part) => part.text),
      expectedIds.map((photoId) => `下一张照片的 photoId：${photoId}`),
    );

    const validated = validatePhotos(result);
    assert.equal(validated.observations.length, expectedIds.length * 4);
    assert.deepEqual([...new Set(validated.observations.map((row) => row.photoId))].sort(), [...expectedIds].sort());
    for (const photoId of expectedIds) {
      const rows = validated.observations.filter((row) => row.photoId === photoId);
      assert.equal(rows.length, 4);
      const daylight = rows.find((row) => row.category === "daylight_cue");
      assert.equal(daylight.state, "present");
      assert.deepEqual(daylight.evidence, [`${photoId} 对应照片左侧窗边有光斑`]);
    }
  }
});

test("观察器：Key 为空直接拒绝，且不发请求", async () => {
  let called = false;
  const observer = createPhotoObserver({ fetchImpl: async () => { called = true; return okResponse({}); } });
  await assert.rejects(
    () => observer({ photos, apiKey: "  ", provider: "gemini", signal: new AbortController().signal }),
    (error) => toSafeError(error).code === "KEY_REQUIRED",
  );
  assert.equal(called, false);
});

test("观察器：401 映射成 KEY_REQUIRED", async () => {
  const observer = createPhotoObserver({ fetchImpl: async () => new Response("nope", { status: 401 }) });
  await assert.rejects(
    () => observer({ photos, apiKey: "sk-bad", provider: "gemini", signal: new AbortController().signal }),
    (error) => toSafeError(error).code === "KEY_REQUIRED",
  );
});

test("观察器：模型返回非 JSON 时抛受控错误", async () => {
  const observer = createPhotoObserver({
    fetchImpl: async () => okResponse({ choices: [{ message: { content: "抱歉，我看不出内容" } }] }),
  });
  await assert.rejects(
    () => observer({ photos, apiKey: "sk-demo-key", provider: "gemini", signal: new AbortController().signal }),
    (error) => toSafeError(error).code === "UNKNOWN_ERROR",
  );
});

test("观察器：已取消的 signal 直接抛 CANCELLED", async () => {
  const controller = new AbortController();
  controller.abort();
  const observer = createPhotoObserver({ fetchImpl: async () => okResponse({}) });
  await assert.rejects(
    () => observer({ photos, apiKey: "sk-demo-key", provider: "gemini", signal: controller.signal }),
    (error) => toSafeError(error).code === "CANCELLED",
  );
});

test("观察器：超时映射成 TIMEOUT", async () => {
  const observer = createPhotoObserver({
    timeoutMs: 30,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  });
  await assert.rejects(
    () => observer({ photos, apiKey: "sk-demo-key", provider: "gemini", signal: new AbortController().signal }),
    (error) => toSafeError(error).code === "TIMEOUT",
  );
});

test("观察器：不把 Key 或图片写进错误信息", async () => {
  const observer = createPhotoObserver({
    fetchImpl: async () => {
      throw new Error("network down for sk-demo-key and AAAA");
    },
  });
  try {
    await observer({ photos, apiKey: "sk-demo-key", provider: "gemini", signal: new AbortController().signal });
    assert.fail("应当抛错");
  } catch (error) {
    const safe = toSafeError(error);
    assert.equal(safe.code, "UNKNOWN_ERROR");
    assert.ok(!safe.message.includes("sk-demo-key"));
    assert.ok(!safe.message.includes("AAAA"));
  }
});

test("提示词：多图模式包含 photoRooms 与跨房间对照，单图模式保持不含跨图字段", () => {
  assert.match(buildPrompt(2, true), /photoRooms/u);
  assert.match(buildPrompt(2, true), /crossRoomObservations/u);
  assert.match(buildPrompt(2, true), /room 只能取 /u);
  assert.match(buildPrompt(2, true), /两张本次提交的不同照片/u);
  assert.notEqual(buildPrompt(1, true), buildPrompt(1));
  assert.doesNotMatch(buildPrompt(2), /photoRooms/u);
  assert.doesNotMatch(buildPrompt(2), /crossRoomObservations/u);
});

function runMultiroom(payload, submittedPhotos = photos) {
  const observer = createMultiroomPhotoObserver({
    fetchImpl: async (_url, init) => {
      const parts = JSON.parse(init.body).messages[0].content;
      assert.match(parts[0].text, /photoRooms/u);
      assert.deepEqual(
        parts.slice(1).filter((part) => part.type === "text").map((part) => part.text),
        submittedPhotos.map(({ id }) => `下一张照片的 photoId：${id}`),
      );
      return okResponse({ choices: [{ message: { content: JSON.stringify(payload) } }] });
    },
  });
  return observer({
    photos: submittedPhotos,
    apiKey: "sk-demo-key",
    provider: "gemini",
    signal: new AbortController().signal,
  });
}

// validatePhotos 用白名单校验根字段，会拒绝额外的 photoRooms；这里只校验 observations 切片。
const validateObservations = (result) => validatePhotos({ schema_version: result.schema_version, observations: result.observations });

test("多图观察器：单张识别为客厅时返回对应 photoRooms", async () => {
  const [one] = photos;
  const result = await runMultiroom(
    { photoRooms: [{ photoId: one.id, room: "living_room" }] },
    [one],
  );
  assert.deepEqual(result.photoRooms, [{ photoId: one.id, room: "living_room" }]);
  assert.equal(validateObservations(result).observations.length, 4);
});

test("多图观察器：标签逆序返回时按提交 photoId 关联并保持提交顺序", async () => {
  const result = await runMultiroom({
    photoRooms: [
      { photoId: "p2", room: "kitchen" },
      { photoId: "p1", room: "living_room" },
    ],
  });
  assert.deepEqual(result.photoRooms, [
    { photoId: "p1", room: "living_room" },
    { photoId: "p2", room: "kitchen" },
  ]);
});

test("多图观察器：非法、缺失、unknown 与冲突标签都归一为 unknown", async () => {
  const result = await runMultiroom({
    photoRooms: [
      { photoId: "p1", room: "living_room" },
      { photoId: "p1", room: "kitchen" },
      { photoId: "p2", room: "invalid_room" },
      { photoId: "ghost", room: "bedroom" },
    ],
  });
  assert.deepEqual(result.photoRooms, [
    { photoId: "p1", room: "unknown" },
    { photoId: "p2", room: "unknown" },
  ]);
});

test("多图观察器：模型未返回 photoRooms 时每张补 unknown", async () => {
  const result = await runMultiroom({});
  assert.deepEqual(result.photoRooms, [
    { photoId: "p1", room: "unknown" },
    { photoId: "p2", room: "unknown" },
  ]);
});

test("多图观察器：模型把 photoRooms 嵌进 observations 行内时仍按 photoId 归一", async () => {
  const result = await runMultiroom({
    schema_version: 1,
    observations: [
      {
        photoId: "p1",
        category: "daylight_cue",
        state: "present",
        evidence: ["左侧大面积窗户引进明亮光线"],
        photoRooms: [{ photoId: "p1", room: "living_room" }],
      },
      {
        photoId: "p2",
        category: "daylight_cue",
        state: "present",
        evidence: ["后方大面积窗户透进自然光"],
        photoRooms: [{ photoId: "p2", room: "bedroom" }],
      },
    ],
  });
  assert.deepEqual(result.photoRooms, [
    { photoId: "p1", room: "living_room" },
    { photoId: "p2", room: "bedroom" },
  ]);
});

test("多图观察器：嵌套 photoRooms 不得把 p1 行内的标签污染给 p2", async () => {
  const result = await runMultiroom({
    schema_version: 1,
    observations: [
      {
        photoId: "p1",
        category: "daylight_cue",
        state: "present",
        evidence: ["左侧窗户较亮"],
        photoRooms: [{ photoId: "p2", room: "kitchen" }],
      },
      {
        photoId: "ghost",
        category: "daylight_cue",
        state: "present",
        evidence: ["无效行"],
        photoRooms: [{ photoId: "p1", room: "bedroom" }],
      },
    ],
  });
  assert.deepEqual(result.photoRooms, [
    { photoId: "p1", room: "unknown" },
    { photoId: "p2", room: "unknown" },
  ]);
});

test("多图观察器：顶层与嵌套标签冲突时安全降级 unknown，一致时保留", async () => {
  const conflict = await runMultiroom({
    photoRooms: [{ photoId: "p1", room: "living_room" }],
    observations: [
      {
        photoId: "p1",
        category: "daylight_cue",
        state: "present",
        evidence: ["左侧窗户较亮"],
        photoRooms: [{ photoId: "p1", room: "kitchen" }],
      },
    ],
  });
  assert.deepEqual(conflict.photoRooms, [
    { photoId: "p1", room: "unknown" },
    { photoId: "p2", room: "unknown" },
  ]);

  const same = await runMultiroom({
    photoRooms: [
      { photoId: "p1", room: "living_room" },
      { photoId: "p2", room: "bedroom" },
    ],
    observations: [
      {
        photoId: "p1",
        category: "daylight_cue",
        state: "present",
        evidence: ["左侧窗户较亮"],
        photoRooms: [{ photoId: "p1", room: "living_room" }],
      },
      {
        photoId: "p2",
        category: "daylight_cue",
        state: "present",
        evidence: ["后方窗户较亮"],
        photoRooms: [{ photoId: "p2", room: "bedroom" }],
      },
    ],
  });
  assert.deepEqual(same.photoRooms, [
    { photoId: "p1", room: "living_room" },
    { photoId: "p2", room: "bedroom" },
  ]);
});

test("多图观察器：跨房间照片引用逆序返回时，各自现象仍对应正确照片", async () => {
  const result = await runMultiroom({
    observations: [
      { photoId: "p1", category: "renovation_trace", state: "absent", evidence: ["客厅门框表面光滑，颜色均匀"] },
      { photoId: "p2", category: "renovation_trace", state: "present", evidence: ["厨房门框下沿有掉漆，露出浅色底材"] },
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
        verification: "到现场对照两处门框饰面，并询问装修时间。",
      },
    ],
  });
  assert.equal(result.crossRoomObservations.length, 1);
  assert.deepEqual(result.crossRoomObservations[0].evidence.map((item) => item.photoId), ["p2", "p1"]);
  assert.match(result.crossRoomObservations[0].evidence[0].phenomenon, /厨房门框下沿有掉漆/u);
  assert.match(result.crossRoomObservations[0].evidence[1].phenomenon, /客厅门框表面光滑/u);
  assert.match(result.crossRoomObservations[0].verification, /现场对照/u);
});

test("多图观察器：同图重复、无效 photoId 或缺少依据的跨房间对照被丢弃", async () => {
  const result = await runMultiroom({
    photoRooms: [
      { photoId: "p1", room: "living_room" },
      { photoId: "p2", room: "kitchen" },
    ],
    crossRoomObservations: [
      {
        evidence: [
          { photoId: "p1", phenomenon: "门框表面光滑" },
          { photoId: "p1", phenomenon: "门框下沿有掉漆" },
        ],
        verification: "对照同一张照片里的门框。",
      },
      {
        evidence: [
          { photoId: "p1", phenomenon: "门框表面光滑" },
          { photoId: "ghost", phenomenon: "窗台有裂纹" },
        ],
        verification: "对照门框与窗台。",
      },
      {
        evidence: [
          { photoId: "p1", phenomenon: "" },
          { photoId: "p2", phenomenon: "窗台有裂纹" },
        ],
        verification: "对照窗台。",
      },
      {
        evidence: [
          { photoId: "p1", phenomenon: "门框表面光滑" },
          { photoId: "p2", phenomenon: "窗台有裂纹" },
        ],
        verification: "",
      },
    ],
  });
  assert.deepEqual(result.crossRoomObservations, []);
});

test("多图观察器：两张照片都属于同一已知空间时不算跨房间", async () => {
  const result = await runMultiroom({
    photoRooms: [
      { photoId: "p1", room: "kitchen" },
      { photoId: "p2", room: "kitchen" },
    ],
    crossRoomObservations: [
      {
        evidence: [
          { photoId: "p1", phenomenon: "柜门表面光滑" },
          { photoId: "p2", phenomenon: "柜门下沿有掉漆" },
        ],
        verification: "对照柜门饰面。",
      },
    ],
  });
  assert.deepEqual(result.crossRoomObservations, []);
});

test("看不清整张图时不保留虚构轮廓，也不借用其他图的证据", async () => {
  const result = await runMultiroom({
    observations: [
      { photoId: "p1", category: "moisture_trace", state: "unknown", evidence: ["画面纯黑，隐约可见横条轮廓"] },
      { photoId: "p1", category: "daylight_cue", state: "present", evidence: ["左侧窗边明亮"] },
      { photoId: "p2", category: "daylight_cue", state: "present", evidence: ["右侧窗边较亮"] },
    ],
    photoRooms: [{ photoId: "p1", room: "bedroom" }, { photoId: "p2", room: "kitchen" }],
    crossRoomObservations: [{
      evidence: [{ photoId: "p1", phenomenon: "左侧窗边明亮" }, { photoId: "p2", phenomenon: "右侧窗边较亮" }],
      verification: "对照窗边。",
    }],
  });
  const dark = result.observations.filter(row => row.photoId === "p1");
  assert.equal(dark.length, 4);
  for (const row of dark) {
    assert.equal(row.state, "unknown");
    assert.deepEqual(row.evidence, [SAFE_UNKNOWN_REASON]);
  }
  assert.deepEqual(result.crossRoomObservations, []);
  assert.ok(result.observations.some(row => row.photoId === "p2" && row.state === "present"));
});

test("越界判断逐条丢弃，仅有推断则降级，保留可见构件与局部遮挡", () => {
  const result = normalizeObservations({ observations: [
    { photoId: "p1", category: "daylight_cue", state: "present", evidence: ["通风效率一般", "窗边上方可见通风口"] },
    { photoId: "p1", category: "moisture_trace", state: "absent", evidence: ["房屋无风险，可以放心入住"] },
    { photoId: "p1", category: "partition_trace", state: "unknown", evidence: ["纯黑色柜门遮住墙角"] },
  ] }, ["p1"]);
  const find = category => result.observations.find(row => row.category === category);
  assert.deepEqual(find("daylight_cue").evidence, ["窗边上方可见通风口"]);
  assert.equal(find("moisture_trace").state, "unknown");
  assert.deepEqual(find("partition_trace").evidence, ["纯黑色柜门遮住墙角"]);
});

test("同图单独、混合、逆序输入保持四类观察一致；冲突结论不能靠顺序裁决", async () => {
  const a = { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["窗框下沿可见浅褐色斑迹"] };
  const b = { ...a, photoId: "p2", state: "absent", evidence: ["门框下沿未见变色"] };
  const single = await runMultiroom({ observations: [a] }, [photos[0]]);
  for (const batch of [photos, [...photos].reverse()]) {
    const mixed = await runMultiroom({
      observations: [b, a],
      photoRooms: [{ photoId: "p1", room: "bedroom" }, { photoId: "p2", room: "kitchen" }],
      crossRoomObservations: [{
        evidence: [{ photoId: "p1", phenomenon: b.evidence[0] }, { photoId: "p2", phenomenon: a.evidence[0] }],
        verification: "现场对照。",
      }],
    }, batch);
    assert.deepEqual(mixed.observations.filter(row => row.photoId === "p1"), single.observations);
    assert.deepEqual(mixed.crossRoomObservations, []);
  }
  const conflict = { ...b, photoId: "p1" };
  for (const observations of [[a, conflict, a], [conflict, a]]) {
    const normalized = normalizeObservations({ observations }, ["p1"]);
    assert.ok(normalized.observations.every(row => row.state === "unknown"));
  }
});
