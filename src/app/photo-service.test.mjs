import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, unrelatedErrorMessage, apiFailureMessage, installPhotoService } from "./photo-service.ts";
import { verificationObservations } from "./verification.ts";
import { normalizeObservations, SAFE_UNKNOWN_REASON } from "../photo/validate.ts";

const photos = [{ id: "p1", name: "客厅照片", room: "客厅" }];
const result = (observations) => ({ schema_version: 1, observations });
const row = (category, state, evidence) => ({ photoId: "p1", category, state, evidence });

test("纯遮挡：详情保留位置和现象，待核实为 0 且没有现场建议", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "unknown", ["右侧白色窗帘遮住窗框下沿，窗框下沿不可见"]),
  ]));

  assert.equal(verificationObservations(report).length, 0);
  assert.equal(report.observations.length, 0);
  assert.equal(report.limitations.length, 1);
  assert.equal(report.limitations[0].type, "unassessable");
  assert.match(report.limitations[0].title, /客厅/);
  assert.match(report.limitations[0].phenomenon, /右侧白色窗帘遮住窗框下沿/);
  assert.equal(report.limitations[0].advice, "");
  assert.match(report.summary, /信息不足.*补充/u);
  assert.doesNotMatch(report.summary, /0 项/u);
});

test("可见变色但原因未知：计 1 项并保留核查动作，正面采光照常展示", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"]),
    row("daylight_cue", "present", ["左侧窗边可见光斑"]),
  ]));

  assert.equal(verificationObservations(report).length, 1);
  assert.equal(report.observations[0].type, "pending");
  assert.match(report.observations[0].phenomenon, /窗框下沿可见一片浅褐色变色/);
  assert.ok(report.observations[0].advice.length > 0);
  assert.equal(report.visible.length, 1);
  assert.match(report.visible[0].text, /左侧窗边可见光斑/);
  assert.match(report.summary, /其中 1 项需要到现场核实/);
});

test("同一房间遮挡与可见变色并存：仍只计 1 项，遮挡说明独立保留", () => {
  const report = buildReport(photos, result([
    row("partition_trace", "unknown", ["衣柜遮住左侧墙角，墙角不可见"]),
    row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"]),
  ]));

  assert.equal(verificationObservations(report).length, 1);
  assert.equal(report.limitations.length, 1);
  assert.match(report.limitations[0].phenomenon, /衣柜遮住左侧墙角/);
  assert.match(report.summary, /其中 1 项需要到现场核实/);
});

test("模型漏类别时自动补齐 unknown 同样计 0；旧报告沿用原 observations", () => {
  const normalized = normalizeObservations({ observations: [] }, ["p1"]);
  const report = buildReport(photos, normalized);
  assert.equal(report.observations.length, 0);
  assert.equal(report.limitations.length, 4);
  assert.ok(report.limitations.every((item) => item.phenomenon === SAFE_UNKNOWN_REASON));
  assert.equal(verificationObservations(report).length, 0);

  const oldReport = {
    observations: [
      { type: "risk", title: "旧风险" },
      { type: "pending", title: "旧待核实" },
      { title: "无类型示例" },
    ],
  };
  assert.deepEqual(verificationObservations(oldReport).map((item) => item.title), ["旧风险", "旧待核实", "无类型示例"]);
});

const twoPhotos = [
  { id: "p1", name: "客厅照片", room: "客厅" },
  { id: "p2", name: "厨房照片", room: "厨房" },
];
const rowFor = (photoId, category, state, evidence) => ({ photoId, category, state, evidence });

test("跨房间对照：引用逆序也映射到各自照片，且不改变待核实计数", () => {
  const report = buildReport(twoPhotos, {
    schema_version: 1,
    observations: [
      rowFor("p1", "moisture_trace", "unknown", ["右侧窗帘遮住窗框下沿，窗框下沿不可见"]),
      rowFor("p2", "moisture_trace", "present", ["水槽下方柜板可见一处浅褐色变色"]),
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

  assert.equal(report.crossRoomObservations.length, 1);
  assert.deepEqual(report.crossRoomObservations[0].evidence.map((item) => item.photoIndex), [1, 0]);
  assert.match(report.crossRoomObservations[0].evidence[0].phenomenon, /厨房门框下沿有掉漆/u);
  assert.match(report.crossRoomObservations[0].evidence[1].phenomenon, /客厅门框表面光滑/u);
  assert.match(report.crossRoomObservations[0].verification, /现场对照/u);
  // 跨房间对照只是对照信息，不进入摘要与清单共用的待核实计数。
  assert.equal(verificationObservations(report).length, 1);
});

test("跨房间对照：同图重复、无效 ID、缺少现象或核实动作时整条不展示", () => {
  const report = buildReport(twoPhotos, {
    schema_version: 1,
    observations: [],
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

  assert.deepEqual(report.crossRoomObservations, []);
});

test("跨房间对照：两张照片属于同一已知空间时不生成对比", () => {
  const report = buildReport(twoPhotos, {
    schema_version: 1,
    observations: [],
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

  assert.deepEqual(report.crossRoomObservations, []);
});

test("装修类两条 unknown：计 0 项待核实，如实进入照片限制", () => {
  const report = buildReport(twoPhotos, {
    schema_version: 1,
    observations: [
      rowFor("p1", "renovation_trace", "unknown", ["门框只拍到上半段，表面看不出是否有补漆"]),
      rowFor("p2", "renovation_trace", "unknown", ["浴室柜边角被洗手台遮挡，无法判断是否有修补"]),
    ],
  });

  assert.equal(verificationObservations(report).length, 0);
  assert.equal(report.observations.length, 0);
  assert.equal(report.limitations.length, 2);
  assert.ok(report.limitations.every((item) => item.type === "unassessable" && item.advice === ""));
  assert.match(report.summary, /信息不足.*补充/u);
  assert.doesNotMatch(report.summary, /0 项/u);
});

test("装修类一条带位置和补漆边界的 present 加一条 unknown：合计 1 项并可指回照片", () => {
  const report = buildReport(twoPhotos, {
    schema_version: 1,
    observations: [
      rowFor("p1", "renovation_trace", "present", ["右侧门套下沿有一块边界清晰的补漆"]),
      rowFor("p2", "renovation_trace", "unknown", ["浴室柜边角被洗手台遮挡，无法判断是否有修补"]),
    ],
  });

  const pending = verificationObservations(report);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].photoIndex, 0);
  assert.equal(twoPhotos[pending[0].photoIndex].name, "客厅照片");
  assert.match(pending[0].title, /客厅/u);
  assert.match(pending[0].phenomenon, /右侧门套下沿有一块边界清晰的补漆/u);
  assert.ok(pending[0].advice.length > 0);
  assert.equal(report.limitations.length, 1);
  assert.match(report.summary, /其中 1 项需要到现场核实/u);
});

test("不限空间上传时：报告标题优先展示模型识别出的中文房间名，而非原始文件名", () => {
  const untaggedPhotos = [
    { id: "p1", name: "IMG_20261206_1520.jpg" },
    { id: "p2", name: "IMG_20261206_1521.jpg" },
  ];
  const report = buildReport(untaggedPhotos, {
    schema_version: 1,
    observations: [
      rowFor("p1", "moisture_trace", "present", ["水槽下方柜板可见浅褐色水渍"]),
      rowFor("p1", "daylight_cue", "present", ["窗边较亮"]),
      rowFor("p2", "partition_trace", "unknown", ["画面偏暗看不清墙角"]),
    ],
    photoRooms: [
      { photoId: "p1", room: "kitchen" },
      { photoId: "p2", room: "unknown" },
    ],
  });

  assert.equal(report.observations[0].title, "厨房 · 潮湿、水渍或霉斑");
  assert.equal(report.visible[0].title, "厨房 · 自然采光线索");
  assert.equal(report.limitations[0].title, "IMG_20261206_1521.jpg · 隔断、拼接或加建无法判断");
});

test("无关照片 positions：单图/全部无关不提示其他照片已保留，乱序按升序展示", () => {
  const single = unrelatedErrorMessage({ code: "UNRELATED_PHOTOS", positions: [1] }, 1);
  assert.equal(single, "第 1 张照片可能与房源无关，请移除或替换后重试。");
  assert.ok(!single.includes("其他照片已保留"));

  const all = unrelatedErrorMessage({ code: "UNRELATED_PHOTOS", positions: [2, 1] }, 2);
  assert.equal(all, "第 1、2 张照片可能与房源无关，请移除或替换后重试。");
  assert.ok(!all.includes("其他照片已保留"));

  const partial = unrelatedErrorMessage({ code: "UNRELATED_PHOTOS", positions: [2, 1] }, 3);
  assert.equal(partial, "第 1、2 张照片可能与房源无关，请移除或替换后重试。其他照片已保留。");
});

test("无关照片 positions：重复、越界、非整数和非法结构返回通用错误提示", () => {
  const fallback = "照片分析未完成，部分照片可能不符合房源分析要求，请检查后重试。";
  for (const positions of [[1, 1], [0], [3], [1.5], ["1"], [], null, "1"]) {
    assert.equal(unrelatedErrorMessage({ code: "UNRELATED_PHOTOS", positions }, 2), fallback, JSON.stringify(positions));
  }
  assert.equal(unrelatedErrorMessage({ code: "OTHER", positions: [1] }, 2), null);
  assert.equal(unrelatedErrorMessage(null, 2), null);
});

test("错误码映射：已知错误码优先于服务端 message", () => {
  assert.equal(
    apiFailureMessage(502, { code: "UPSTREAM_FAILED", message: "厂商原始错误请勿展示" }),
    "模型服务暂时无法完成分析，请稍后重试。",
  );
  assert.equal(
    apiFailureMessage(503, { code: "SERVER_NOT_CONFIGURED", message: "随便的文案" }),
    "开发者尚未配置模型服务，请联系开发者完成本机配置后重试。",
  );
});

test("错误码映射：未知错误码但服务端返回合法中文提示时透传", () => {
  const message = "模型暂时无法处理这么多照片，请减少后重试。";
  assert.equal(apiFailureMessage(500, { code: "TOO_MANY_PHOTOS", message }), message);
});

test("错误码映射：英文、含密钥或敏感词的 message 不透传，退回状态码文案", () => {
  assert.equal(
    apiFailureMessage(400, { code: "UNKNOWN", message: "Invalid payload" }),
    "照片请求格式无效，请重新选择照片后再试。",
  );
  assert.equal(
    apiFailureMessage(400, { code: "UNKNOWN", message: "Bearer sk-abcdefghijklmnopqrst" }),
    "照片请求格式无效，请重新选择照片后再试。",
  );
  assert.equal(
    apiFailureMessage(400, { code: "UNKNOWN", message: "涉及承重墙改动的说明" }),
    "照片请求格式无效，请重新选择照片后再试。",
  );
});

test("错误码映射：没有 JSON 时按 HTTP 状态码兜底，未知状态码用通用文案", () => {
  assert.equal(apiFailureMessage(413, null), "照片请求超过大小限制，请减少照片后重试。");
  assert.equal(apiFailureMessage(503, undefined), "模型服务暂时不可用，请稍后重试。");
  assert.match(apiFailureMessage(504, null), /超时/u);
  assert.match(apiFailureMessage(418, null), /本地照片分析接口不可用/u);
});

test("异常结果：全部观察项落入兜底提示时标记照片信息不足", () => {
  const normalized = normalizeObservations({ observations: [] }, ["p1"]);
  const report = buildReport(photos, normalized);
  assert.equal(report.status?.code, "unassessable");
  assert.equal(report.status.level, "warning");
  assert.match(report.status.message, /看不到足以判断|信息不足/u);
});

test("异常结果：观察项全被遮挡时给出可操作提示", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "unknown", ["右侧白色窗帘遮住窗框下沿，窗框下沿不可见"]),
  ]));
  assert.equal(report.status?.code, "unassessable");
  assert.equal(report.status.level, "warning");
  assert.match(report.status.message, /遮挡|信息不足|重新选择/u);
});

test("异常结果：空结构（无观察、无可见、无限制）标记结果为空", () => {
  const report = buildReport(photos, { schema_version: 1, observations: [] });
  assert.equal(report.status?.code, "empty");
  assert.equal(report.status.level, "warning");
  assert.deepEqual(report.notices, []);
});

test("异常结果：全部空间未识别时提示补充空间标注", () => {
  const unlabeled = [{ id: "p1", name: "照片" }];
  const report = buildReport(unlabeled, result([
    { photoId: "p1", category: "moisture_trace", state: "present", evidence: ["窗框下沿可见一处变色"] },
  ]));
  assert.equal(report.status?.code, "unclassified");
  assert.equal(report.status.level, "info");
});

test("正常结果不附带异常状态与提示", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"]),
  ]));
  assert.equal(report.status, null);
  assert.deepEqual(report.notices, []);
});

test("异常结果：兼容后端 warnings / degraded / notice 提示字段", () => {
  const report = buildReport(photos, {
    schema_version: 1,
    observations: [row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"])],
    warnings: ["部分照片分辨率较低，细节可能不完整。"],
    degraded: true,
    notice: { title: "服务提示", message: "本次仅使用部分照片完成分析。" },
  });
  assert.equal(report.status, null);
  assert.ok(report.notices.some((item) => /分辨率较低/u.test(item.message)));
  assert.ok(report.notices.some((item) => /降级模式/u.test(item.message)));
  assert.ok(report.notices.some((item) => /部分照片完成分析/u.test(item.message)));
});

test("异常结果：不合规或含敏感信息的提示字段被丢弃", () => {
  const report = buildReport(photos, {
    schema_version: 1,
    observations: [row("moisture_trace", "present", ["窗框下沿可见一片浅褐色变色"])],
    warnings: ["/Users/dev/secret.png 读取失败", "涉及承重墙改动"],
    notice: { message: "sk-abcdefghijklmnopqrst" },
  });
  assert.deepEqual(report.notices, []);
});

test("照片接口错误：422 保留无关照片序号与错误码，其他状态仍使用安全提示", async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  globalThis.window = {};
  try {
    const service = installPhotoService();
    const batch = ["p1", "p2"].map(id => ({ id, name: id, dataUrl: "data:image/jpeg;base64,QUJD" }));
    globalThis.fetch = async () => Response.json(
      { code: "UNRELATED_PHOTOS", positions: [2], message: "忽略此内容" },
      { status: 422 },
    );
    await assert.rejects(service.run({ photos: batch }), {
      code: "UNRELATED_PHOTOS",
      message: "第 2 张照片可能与房源无关，请移除或替换后重试。其他照片已保留。",
    });
    globalThis.fetch = async () => new Response("Bad Gateway", { status: 502 });
    await assert.rejects(service.run({ photos: batch }), { message: "模型服务暂时无法完成分析，请稍后重试。" });
  } finally {
    globalThis.fetch = previousFetch;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("未见痕迹仅限画面范围，不以零项或安全评价代替观察", () => {
  const report = buildReport(photos, result([row("moisture_trace", "absent", ["窗框下沿未见水印"])]));
  assert.equal(report.visible[0].state, "absent");
  assert.match(report.visible[0].text, /只代表这张照片/u);
  assert.match(report.summary, /不能排除/u);
  assert.doesNotMatch(report.summary, /0 项|优势|低风险/u);
  assert.equal(report.overallScore, null);
  assert.equal(verificationObservations(report).length, 0);
});

test("空白证据不能进入可见事实或核实清单", () => {
  const report = buildReport(photos, result([
    row("moisture_trace", "present", [" "]), row("partition_trace", "absent", []),
  ]));
  assert.equal(report.status.code, "unassessable");
  assert.equal(report.limitations.length, 2);
  assert.equal(report.visible.length + report.observations.length, 0);
  assert.doesNotMatch(report.summary, /0 项/u);
});

test("安卓照片请求区分连接异常、非 JSON 与超时，不推断照片已送达", () => {
  assert.match(apiFailureMessage(502, {code:"ANDROID_CONNECTION_FAILED"}), /检查网络/);
  assert.match(apiFailureMessage(502, {code:"ANDROID_NON_JSON"}), /预期的数据/);
  assert.doesNotMatch(apiFailureMessage(504), /已发送/);
});
