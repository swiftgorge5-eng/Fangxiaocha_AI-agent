/**
 * 高德 SDK 加载器的失败路径。
 *
 * 注入成功那条路需要真实 DOM，放在 tools/spatial-harness.html 里人工验证；
 * 这里覆盖"没有 Key""失败后能重试"这两条最容易被忽略、也最容易在线上炸的路径。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AMAP_MISSING_KEY,
  amapKey,
  buildAmapSecurityConfig,
  isAmapConfigured,
  loadAmap,
  normalizeAmapServiceHost,
} from "./amap.ts";

test("没配 Key 时 isAmapConfigured 为 false、amapKey 为空", () => {
  assert.equal(amapKey(), "");
  assert.equal(isAmapConfigured(), false);
});

test("安全配置优先级与校验：仅接受合法 https 域名作为 serviceHost，未配代理时回退 securityJsCode", () => {
  assert.equal(normalizeAmapServiceHost("https://example.com/_AMapService/"), "https://example.com/_AMapService");
  assert.equal(normalizeAmapServiceHost("http://example.com/_AMapService"), null);
  assert.equal(normalizeAmapServiceHost("https://localhost/_AMapService"), null);
  assert.equal(normalizeAmapServiceHost("https://127.0.0.1/_AMapService"), null);
  assert.equal(normalizeAmapServiceHost("https://example.com/_AMapService?jscode=1"), null);
  assert.equal(normalizeAmapServiceHost("not-a-url"), null);

  assert.deepEqual(
    buildAmapSecurityConfig({
      serviceHost: "https://example.com/_AMapService/",
      securityJsCode: "should-not-be-used",
    }),
    { serviceHost: "https://example.com/_AMapService" },
  );
  // 显式配了非法 serviceHost 时返回 undefined，不静默放行
  assert.equal(
    buildAmapSecurityConfig({
      serviceHost: "http://example.com/_AMapService",
      securityJsCode: "static-whitelist-code",
    }),
    undefined,
  );
  assert.deepEqual(
    buildAmapSecurityConfig({ serviceHost: "", securityJsCode: "static-whitelist-code" }),
    { securityJsCode: "static-whitelist-code" },
  );
  assert.equal(buildAmapSecurityConfig({ serviceHost: "  ", securityJsCode: "" }), undefined);
});

test("部署校验脚本：同时配置 serviceHost 与 security 时 exit 1，非法 serviceHost 也 exit 1", () => {
  const scriptPath = resolve("scripts/check-deploy-env.mjs");
  const cleanDir = mkdtempSync(join(tmpdir(), "deploy-env-test-"));
  try {
    const bothSet = spawnSync(process.execPath, [scriptPath], {
      cwd: cleanDir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        VITE_AMAP_KEY: "test-key-1234",
        VITE_AMAP_SERVICE_HOST: "https://example.com/_AMapService",
        VITE_AMAP_SECURITY: "should-fail-both-set",
      },
    });
    assert.equal(bothSet.status, 1);
    assert.match(bothSet.stderr, /同时检测到 VITE_AMAP_SERVICE_HOST 与 VITE_AMAP_SECURITY/u);

    const badHost = spawnSync(process.execPath, [scriptPath], {
      cwd: cleanDir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        VITE_AMAP_KEY: "test-key-1234",
        VITE_AMAP_SERVICE_HOST: "http://example.com/_AMapService",
      },
    });
    assert.equal(badHost.status, 1);
    assert.match(badHost.stderr, /合法的 https 域名/u);

    const validProxy = spawnSync(process.execPath, [scriptPath], {
      cwd: cleanDir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        VITE_AMAP_KEY: "test-key-1234",
        VITE_AMAP_SERVICE_HOST: "https://example.com/_AMapService",
      },
    });
    assert.equal(validProxy.status, 0);
  } finally {
    rmSync(cleanDir, { recursive: true, force: true });
  }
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
