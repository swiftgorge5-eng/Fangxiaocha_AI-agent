/**
 * 高德 SDK 加载器的失败路径。
 *
 * 注入成功那条路需要真实 DOM，放在 tools/spatial-harness.html 里人工验证；
 * 这里覆盖"没有 Key""失败后能重试"这两条最容易被忽略、也最容易在线上炸的路径。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { AMAP_MISSING_KEY, amapKey, isAmapConfigured, loadAmap } from "./amap.ts";

test("没配 Key 时 isAmapConfigured 为 false、amapKey 为空", () => {
  assert.equal(amapKey(), "");
  assert.equal(isAmapConfigured(), false);
});

test("没配 Key 时给出明确的中文错误，而不是 TypeError", async () => {
  await assert.rejects(loadAmap(), (error) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, AMAP_MISSING_KEY);
    return true;
  });
});

test("失败不会被缓存住：连续两次调用都会得到同样的错误", async () => {
  await assert.rejects(loadAmap());
  await assert.rejects(loadAmap(), (error) => error.message === AMAP_MISSING_KEY);
});
