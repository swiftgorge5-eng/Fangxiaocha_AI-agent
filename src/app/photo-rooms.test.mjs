/**
 * 页面侧逐图空间标签解析：纯函数，全离线，不依赖 DOM。
 * 验收四种场景（任务要求的模拟响应）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { resolvePhotoRooms, UNCLASSIFIED_ROOM } from "./photo-rooms.ts";

test("单张识别为客厅：未手选时采用模型有效标签", () => {
  const photos = [{ id: "p1" }];
  const modelRooms = [{ photoId: "p1", room: "living_room" }];
  assert.deepEqual(resolvePhotoRooms(photos, modelRooms), ["客厅"]);
});

test("客厅和厨房两张图：标签逆序返回时仍按 photoId 关联到各自照片", () => {
  const photos = [{ id: "p1" }, { id: "p2" }];
  const modelRooms = [
    { photoId: "p2", room: "kitchen" },
    { photoId: "p1", room: "living_room" },
  ];
  assert.deepEqual(resolvePhotoRooms(photos, modelRooms), ["客厅", "厨房"]);
});

test("用户手选客厅但模型返回卧室：以用户选择为准", () => {
  const photos = [{ id: "p1", room: "客厅" }];
  const modelRooms = [{ photoId: "p1", room: "bedroom" }];
  assert.deepEqual(resolvePhotoRooms(photos, modelRooms), ["客厅"]);
});

test("旧报告缺少标签后重新打开：缺失或 unknown 统一回退未分类", () => {
  // 模型完全没返回 photoRooms（旧报告重开时没有模型数据）。
  assert.deepEqual(resolvePhotoRooms([{ id: "p1" }], null), [UNCLASSIFIED_ROOM]);
  // 模型返回了，但当前照片的 id 缺失 / 为 unknown / 为无效枚举。
  const photos = [{ id: "p1" }, { id: "p2" }, { id: "p3" }];
  const modelRooms = [
    { photoId: "p1", room: "unknown" },
    { photoId: "p2", room: "not_a_room" },
    // p3 缺失
  ];
  assert.deepEqual(resolvePhotoRooms(photos, modelRooms), [
    UNCLASSIFIED_ROOM,
    UNCLASSIFIED_ROOM,
    UNCLASSIFIED_ROOM,
  ]);
});

test("手选与模型并存：手选照片保留，未手选照片取模型标签", () => {
  const photos = [{ id: "p1", room: "厨房" }, { id: "p2" }];
  const modelRooms = [
    { photoId: "p1", room: "living_room" },
    { photoId: "p2", room: "bathroom" },
  ];
  assert.deepEqual(resolvePhotoRooms(photos, modelRooms), ["厨房", "卫生间"]);
});
