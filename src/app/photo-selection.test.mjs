import test from "node:test";
import assert from "node:assert/strict";
import { PhotoSelection } from "./photo-selection.mjs";
import { buildReport } from "./photo-service.ts";

const samples = [{ id: "s1", sample: true }, { id: "s2", sample: true }];
const photos = Array.from({ length: 8 }, (_, i) => ({
  id: "p" + (8 - i), name: "同名.jpg", room: ["厨房", "卧室", "阳台"][i % 3],
}));

test("示例切换后，七张提醒和一张正常只保留最先六张", () => {
  const selection = new PhotoSelection();
  selection.useSamples(samples);
  photos.forEach((photo, i) => {
    assert.equal(selection.add(photo, i < 7), i < 6);
    assert.equal(selection.photos.length, 0);
    assert.equal(selection.pendingPhotos.length, Math.min(i + 1, 6));
  });
  selection.confirm();
  assert.deepEqual(selection.photos, photos.slice(0, 6));
});

test("任意八张正常与提醒组合均按选择顺序限额，重复确认无副作用", () => {
  for (let mask = 0; mask < 256; mask++) {
    const selection = new PhotoSelection();
    photos.forEach((photo, i) => {
      const pending = Boolean(mask & (1 << i));
      assert.equal(selection.add(photo, pending), i < 6);
      assert.equal(selection.full, i >= 5);
      assert.equal(selection.photos.includes(photo), i < 6 && !pending);
      assert.equal(selection.pendingPhotos.includes(photo), i < 6 && pending);
    });
    selection.confirm();
    selection.confirm();
    assert.deepEqual(selection.photos, photos.slice(0, 6));
    assert.deepEqual(selection.pendingPhotos, []);
  }
});

test("仅提醒时取消恢复示例，接纳真实照片后取消不恢复示例", () => {
  const selection = new PhotoSelection();
  selection.useSamples(samples);
  selection.add(photos[0], true);
  selection.discard();
  assert.deepEqual(selection.photos, samples);
  selection.add(photos[1], true);
  selection.add(photos[2], false);
  selection.discard();
  selection.discard();
  assert.deepEqual(selection.photos, [photos[2]]);
  selection.remove(photos[2].id);
  assert.deepEqual(selection.photos, []);
});

test("满额后取消、删除、追加和再次切换示例", () => {
  const selection = new PhotoSelection();
  photos.slice(0, 6).forEach((p, i) => selection.add(p, i === 5));
  selection.discard();
  assert.equal(selection.full, false);
  selection.remove(photos[2].id);
  selection.add(photos[6], true);
  selection.add(photos[7], false);
  selection.confirm();
  assert.deepEqual(selection.photos, [0, 1, 3, 4, 6, 7].map(i => photos[i]));
  selection.useSamples(samples);
  assert.deepEqual(selection.photos, samples);
  assert.equal(selection.full, false);
});

test("混合确认后按 photoId 映射逆序返回的观察与跨房间证据", () => {
  const selection = new PhotoSelection();
  photos.slice(0, 3).forEach((p, i) => selection.add(p, i === 1));
  selection.confirm();
  const evidence = [2, 1].map(i => ({ photoId: photos[i].id, phenomenon: photos[i].room }));
  const report = buildReport(selection.photos, {
    observations: evidence.map(({ photoId, phenomenon }) => ({
      photoId, category: "moisture_trace", state: "present", evidence: [phenomenon],
    })),
    crossRoomObservations: [{ evidence, verification: "核对墙面" }],
  });
  assert.deepEqual(report.observations.map(row => row.photoIndex), [2, 1]);
  assert.match(report.observations[1].title, /卧室/);
  assert.deepEqual(report.crossRoomObservations[0].evidence.map(row => row.photoIndex), [2, 1]);
});
