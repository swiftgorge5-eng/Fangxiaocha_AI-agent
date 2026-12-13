import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, resolvePhotoApiUrl, stripConflictingLeadingRoom } from "./photo-service.ts";
import { verificationObservations } from "./verification.ts";
import { normalizeObservations, SAFE_UNKNOWN_REASON } from "../photo/validate.ts";

const photos = [{ id: "p1", name: "客厅照片", room: "客厅" }];
const result = (observations) => ({ schema_version: 1, observations });
const row = (category, state, evidence) => ({ photoId: "p1", category, state, evidence });

test("照片 API 地址：本机同源与线上 Worker 基地址", () => {
  assert.equal(resolvePhotoApiUrl(""), "/api/photo-observations");
  assert.equal(resolvePhotoApiUrl("  "), "/api/photo-observations");
  assert.equal(resolvePhotoApiUrl("https://photo.example.com/"), "https://photo.example.com/api/photo-observations");
  assert.equal(resolvePhotoApiUrl("https://photo.example.com/base"), "https://photo.example.com/base/api/photo-observations");
});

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
  assert.match(report.summary, /其中 0 项需要到现场核实/);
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
  assert.match(report.summary, /其中 0 项需要到现场核实/u);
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

test("BUG-009 房间名冲突清洗：支持设施名词白名单、短句剥离、observation 清洗与同房间保留", () => {
  // 设施名词白名单完整保留
  assert.equal(stripConflictingLeadingRoom("厨房纸巾架松动", "卧室"), "厨房纸巾架松动");
  assert.equal(stripConflictingLeadingRoom("浴室柜边角有水渍", "卧室"), "浴室柜边角有水渍");
  assert.equal(stripConflictingLeadingRoom("阳台柜门板起皮", "客厅"), "阳台柜门板起皮");

  // 短句与常规冲突前缀均剥离
  assert.equal(stripConflictingLeadingRoom("厨房有霉斑", "卧室"), "有霉斑");
  assert.equal(stripConflictingLeadingRoom("卫生间：墙角发霉", "卧室"), "墙角发霉");
  assert.equal(stripConflictingLeadingRoom("厨房水槽下方柜板可见水渍", "卧室"), "水槽下方柜板可见水渍");

  // 同房间不剥
  assert.equal(stripConflictingLeadingRoom("卧室：窗边墙面起皮", "卧室"), "卧室：窗边墙面起皮");
  assert.equal(stripConflictingLeadingRoom("主卧右侧踢脚线发黑", "卧室"), "主卧右侧踢脚线发黑");
  assert.equal(stripConflictingLeadingRoom("浴室地面有水渍", "卫生间"), "浴室地面有水渍");

  // buildReport 同时清洗 evidence 与 observation 字段
  const manualBedroom = [{ id: "p1", name: "room.jpg", room: "卧室" }];
  const rowWithObs = {
    ...rowFor("p1", "moisture_trace", "present", ["厨房水槽下方柜板可见浅褐色水渍", "厨房有霉斑"]),
    observation: "卫生间：墙角发霉",
  };
  const report = buildReport(manualBedroom, {
    schema_version: 1,
    observations: [
      rowWithObs,
      rowFor("p1", "renovation_trace", "unknown", ["浴室柜边角被遮挡，无法判断"]),
      rowFor("p1", "partition_trace", "present", ["厨房纸巾架松动"]),
    ],
    photoRooms: [{ photoId: "p1", room: "kitchen" }],
  });

  assert.equal(report.observations[0].title, "卧室 · 潮湿、水渍或霉斑");
  assert.equal(report.observations[0].phenomenon, "墙角发霉；水槽下方柜板可见浅褐色水渍；有霉斑");
  assert.equal(report.observations[1].phenomenon, "厨房纸巾架松动");
  assert.equal(report.limitations[0].phenomenon, "浴室柜边角被遮挡，无法判断");
});
