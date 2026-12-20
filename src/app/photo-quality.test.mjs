import test from "node:test";
import assert from "node:assert/strict";
import { checkPhoto, qualityIssue, PHOTO_QUALITY_MESSAGES } from "./photo-quality.ts";

function makePixels(width, height, value) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.max(0, Math.min(255, Math.round(value(x, y))));
      const i = (y * width + x) * 4;
      pixels[i] = v;
      pixels[i + 1] = v;
      pixels[i + 2] = v;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

function check(width, height, value) {
  return qualityIssue(makePixels(width, height, value), width, height);
}

function noisy(base, amplitude, seed = 19) {
  let state = seed >>> 0;
  return (x, y) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return base(x, y) + (state / 4294967296 * 2 - 1) * amplitude;
  };
}

const blurredTanh = x => 120 + 90 * Math.tanh((x - 160) / 8);

test("拒绝纯黑和带少量坏点的黑图", () => {
  for (const result of [
    check(320, 180, () => 0),
    check(320, 180, (x, y) => (x + y === 0 ? 255 : 6)),
  ]) {
    assert.equal(result.level, "reject");
    assert.equal(result.reason, "black");
    assert.equal(result.message, PHOTO_QUALITY_MESSAGES.black);
  }
});

test("拒绝无细节渐变和严重失焦", () => {
  for (const result of [
    check(320, 180, x => x * 3),
    check(320, 180, blurredTanh),
    check(80, 64, x => x * 3),
    check(80, 64, x => 120 + 90 * Math.tanh((x - 40) / 8)),
  ]) {
    assert.equal(result.level, "reject");
    assert.equal(result.reason, "blurred");
  }
});

test("失焦照片叠加固定种子噪点 ±3/±5/±8/±10/±12 仍拒绝", () => {
  for (const amplitude of [3, 5, 8, 10, 12]) {
    const result = check(320, 180, noisy(blurredTanh, amplitude));
    assert.equal(result.level, "reject", `噪点 ±${amplitude} 应拒绝`);
    assert.equal(result.reason, "blurred");
  }
});

test("平坦灰图叠加 ±10 噪点不再放行", () => {
  const result = check(320, 180, noisy(() => 128, 10));
  assert.equal(result.level, "remind");
  assert.equal(result.reason, "low_detail");
});

test("均匀墙面与低纹理墙面进入提醒", () => {
  for (const result of [
    check(320, 180, () => 180),
    check(320, 180, noisy(() => 180, 2)),
  ]) {
    assert.equal(result.level, "remind");
    assert.equal(result.reason, "low_detail");
    assert.equal(result.message, PHOTO_QUALITY_MESSAGES.lowDetail);
  }
});

test("低对比墙面污渍进入提醒而非直接拒绝", () => {
  const stain = (x, y) => (x >= 120 && x <= 200 && y >= 50 && y <= 130 ? 160 : 180);
  const result = check(320, 180, stain);
  assert.equal(result.level, "remind");
  assert.equal(result.reason, "low_detail");
});

test("暗室低对比轮廓与较暗清晰边缘进入提醒", () => {
  for (const result of [
    check(320, 180, x => (x < 160 ? 10 : 22)),
    check(320, 180, x => (x < 160 ? 3 : 35)),
  ]) {
    assert.equal(result.level, "remind");
    assert.equal(result.reason, "low_detail");
  }
});

test("清晰墙面边界和正常明暗对比仍通过", () => {
  for (const result of [
    check(320, 180, x => (x < 160 ? 80 : 175)),
    check(320, 180, x => (x < 160 ? 60 : 180)),
    check(320, 180, (x, y) => (
      x >= 60 && x <= 260 && y >= 30 && y <= 150 && !(x >= 80 && x <= 240 && y >= 50 && y <= 130) ? 60 : 200
    )),
  ]) {
    assert.equal(result.level, "pass");
    assert.equal(result.reason, null);
    assert.equal(result.message, "");
  }
});

test("极小尺寸和极端长宽比按异常尺寸拒绝", () => {
  for (const [width, height] of [[1, 1], [10, 10], [320, 1], [320, 2], [320, 3], [640, 1]]) {
    const result = check(width, height, (x, y) => ((x + y) % 2 ? 200 : 50));
    assert.equal(result.level, "reject", `${width}x${height}`);
    assert.equal(result.reason, "invalid_size");
  }
});

test("无效画布和 Canvas 读取失败安全处理", () => {
  const invalid = checkPhoto({ width: 0, height: 0 });
  assert.equal(invalid.level, "reject");
  assert.equal(invalid.reason, "invalid_size");

  const originalDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => null }) };
  try {
    assert.throws(() => checkPhoto({ width: 100, height: 100 }), /无法读取照片/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});
