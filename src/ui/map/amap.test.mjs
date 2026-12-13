/**
 * 高德 SDK 加载器的失败路径。
 *
 * 注入成功那条路需要真实 DOM，放在 tools/spatial-harness.html 里人工验证；
 * 这里覆盖"没有 Key""失败后能重试"这两条最容易被忽略、也最容易在线上炸的路径。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { evaluateDeployEnv } from "../../../scripts/deploy-env-lib.mjs";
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

test("部署环境校验：双配/非法 host 报错，合法代理通过", () => {
  const bothSet = evaluateDeployEnv({
    key: "test-key-1234",
    security: "should-fail-both-set",
    serviceHost: "https://example.com/_AMapService",
  });
  assert.ok(bothSet.errors.some((item) => item.code === "BOTH_SET"));
  assert.match(bothSet.errors[0].message, /同时检测到 VITE_AMAP_SERVICE_HOST 与 VITE_AMAP_SECURITY/u);

  const badHost = evaluateDeployEnv({
    key: "test-key-1234",
    serviceHost: "http://example.com/_AMapService",
  });
  assert.ok(badHost.errors.some((item) => item.code === "INVALID_HOST"));
  assert.match(badHost.errors[0].message, /合法的 https 域名/u);

  const validProxy = evaluateDeployEnv({
    key: "test-key-1234",
    serviceHost: "https://example.com/_AMapService",
  });
  assert.equal(validProxy.errors.length, 0);

  const missingKey = evaluateDeployEnv({ serviceHost: "https://example.com/_AMapService" });
  assert.ok(missingKey.errors.some((item) => item.code === "MISSING_KEY"));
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
