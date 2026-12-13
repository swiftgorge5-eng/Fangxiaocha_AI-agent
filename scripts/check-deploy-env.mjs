/**
 * 发布前检查：gh-pages 的构建必须带高德 Key，否则线上地图会直接不可用。
 *
 * 用法：npm run build:deploy
 * 只读本机的 .env.local / 环境变量，不打印完整 Key，不写任何文件。
 * 校验逻辑在 scripts/deploy-env-lib.mjs，CLI 只负责读取环境、打印与退出。
 */
import { existsSync, readFileSync } from "node:fs";
import { evaluateDeployEnv } from "./deploy-env-lib.mjs";

const files = [".env.local", ".env.production.local", ".env.production", ".env"];

function parse(file) {
  const result = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/u)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/u.exec(line);
    if (!match) continue;
    result[match[1]] = match[2].replace(/^["']|["']$/gu, "").trim();
  }
  return result;
}

let env = {};
for (const file of files) {
  if (!existsSync(file)) continue;
  // 越靠前的文件优先级越高（.env.local 覆盖 .env）。
  env = { ...parse(file), ...env };
}

const key = (process.env.VITE_AMAP_KEY || env.VITE_AMAP_KEY || "").trim();
const security = (process.env.VITE_AMAP_SECURITY || env.VITE_AMAP_SECURITY || "").trim();
const serviceHost = (process.env.VITE_AMAP_SERVICE_HOST || env.VITE_AMAP_SERVICE_HOST || "").trim();

const result = evaluateDeployEnv({ key, security, serviceHost });
for (const error of result.errors) console.error(error.message);
for (const warning of result.warnings) console.warn(warning.message);
if (result.errors.length > 0) process.exit(1);

const coordsFile = "data/community-coords.json";
if (existsSync(coordsFile)) {
  try {
    const parsed = JSON.parse(readFileSync(coordsFile, "utf8"));
    if (parsed?.source === "demo-fixture") {
      console.warn("⚠ 检测到 data/community-coords.json 仍是 demo-fixture 演示坐标，构建将自动跳过它；如需线上启用周边 500 米关联，请先运行 npm run coords:full。");
    }
  } catch {
    console.warn("⚠ data/community-coords.json 无法解析为合法 JSON，线上空间关联将自动降级隐藏。");
  }
}

console.log(`✓ 高德 Key 已配置（末四位 ${result.keySuffix}）；可以构建发布产物。`);
