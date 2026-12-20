import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { photoBuildGuard } from "./photo-build-guard.mjs";

const fake = "fixture-model-key-369f72";
function blocked(error) {
  assert.match(error.message, /构建已停止/);
  assert.ok(!String(error.stack).includes(fake));
  return true;
}

test("公开配置允许地图 Key、接口地址与空占位符", () => {
  photoBuildGuard().configResolved({
    env: { VITE_AMAP_KEY: "demo", VITE_PHOTO_API_BASE: "/api", VITE_DEEPSEEK_API_KEY: "" },
    build: {},
  });
});

test("无服务端密钥时也禁止公开模型凭据", () => {
  for (const name of ["VITE_DEEPSEEK_API_KEY", "VITE_OPENAI_API_KEY", "VITE_LLM_TOKEN", "VITE_API_KEY"]) {
    assert.throws(() => photoBuildGuard().configResolved({ env: { [name]: fake }, build: {} }), blocked);
  }
});

test("其他公开变量也不能包含当前服务端密钥", () => {
  assert.throws(() => photoBuildGuard(fake).configResolved({
    env: { VITE_NOTE: "value=" + fake }, build: {},
  }), blocked);
});

test("生成的 JS 和二进制资源均接受检查", () => {
  for (const output of [{ type: "chunk", code: fake }, { type: "asset", source: Buffer.from(fake) }]) {
    assert.throws(() => photoBuildGuard(fake).generateBundle.handler({}, { output }), blocked);
  }
});

test("Reject a credential in an emitted file name", () => {
  const output = { type: "asset", fileName: fake + ".txt", source: "ok" };
  assert.throws(() => photoBuildGuard(fake).generateBundle.handler({}, { output }), blocked);
});

test("Reject linked public roots and redact file system errors", (t) => {
  const root = mkdtempSync(join(process.cwd(), ".photo-build-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, "target");
  mkdirSync(target);
  const link = join(root, "public");
  symlinkSync(target, link, "junction");
  const file = join(root, fake);
  writeFileSync(file, "placeholder");
  for (const publicDir of [link, file]) {
    assert.throws(() => photoBuildGuard().configResolved({
      env: {}, publicDir, build: { copyPublicDir: true },
    }), blocked);
  }
});

for (const [file, value] of [
  ["public/sub/.env.local", "placeholder"],
  ["public/sub/config.json", JSON.stringify({ value: fake })],
  ["public/sub/" + fake + ".txt", "placeholder"],
  ["public/sub/private.pem", "placeholder"],
  ["index.html", "<main>" + fake + "</main>"],
  ["main.js", "console.log('" + fake + "')"],
  [null, null],
]) {
  test(file ? "Vite 拦截 " + file.replace(fake, "[fixture]") : "正常页面可在服务端配置密钥时构建", async (t) => {
    // Vite treats # in some sandbox temp paths as a URL fragment.
    const root = mkdtempSync(join(process.cwd(), ".photo-build-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "public/sub"), { recursive: true });
    writeFileSync(join(root, "index.html"), '<script type="module" src="/main.js"></script>');
    writeFileSync(join(root, "main.js"), 'console.log("ok")');
    if (file) writeFileSync(join(root, file), value);
    const run = () => build({
      root, configFile: false, envFile: false, envPrefix: "TEST_PHOTO_BUILD_",
      logLevel: "silent", plugins: [photoBuildGuard(fake)],
    });
    if (file) await assert.rejects(run, blocked);
    else await run();
    assert.equal(existsSync(join(root, "dist/index.html")), !file);
  });
}
