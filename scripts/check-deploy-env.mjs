/**
 * 发布前检查：gh-pages 的构建必须带高德 Key，否则线上地图会直接不可用。
 *
 * 用法：npm run build:deploy
 * 只读本机的 .env.local / 环境变量，不打印完整 Key，不写任何文件。
 */
import { existsSync, readFileSync } from "node:fs";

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

if (!key) {
  console.error(
    [
      "✖ 发布构建被拦下：没有找到 VITE_AMAP_KEY。",
      "",
      "gh-pages 的构建会把 Key 注入到 JS 里；缺了它，线上地图会提示「尚未配置高德地图 Key」。",
      "",
      "请在本机项目根目录放一个 .env.local（已被 .gitignore 忽略）：",
      "  VITE_AMAP_KEY=你的Key",
      "  # 二选一：生产环境推荐服务端代理 VITE_AMAP_SERVICE_HOST，纯静态 gh-pages 可填 VITE_AMAP_SECURITY",
      "  VITE_AMAP_SERVICE_HOST=https://你的域名/_AMapService",
      "  VITE_AMAP_SECURITY=你的安全密钥",
      "",
      "只做本地开发/预览可以用 `npm run build`；发布到 gh-pages 请用 `npm run build:deploy`。",
    ].join("\n"),
  );
  process.exit(1);
}

const VALID_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu;

function isValidHttpsDomainHost(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    return VALID_DOMAIN_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

if (serviceHost && security) {
  console.error(
    "✖ 发布构建被拦下：同时检测到 VITE_AMAP_SERVICE_HOST 与 VITE_AMAP_SECURITY。启用服务端代理模式时必须移除 VITE_AMAP_SECURITY，避免安全密钥被打包进前端产物。",
  );
  process.exit(1);
}

if (serviceHost && !isValidHttpsDomainHost(serviceHost)) {
  console.error(
    "✖ 发布构建被拦下：VITE_AMAP_SERVICE_HOST 必须是合法的 https 域名地址（例如 https://example.com/_AMapService）。",
  );
  process.exit(1);
}

if (!serviceHost && !security) {
  console.warn("⚠ 未找到 VITE_AMAP_SERVICE_HOST 或 VITE_AMAP_SECURITY：2021-12-02 之后申请的 Key 必须配置服务端安全代理或安全密钥，否则地图可能报 INVALID_USER_KEY。");
}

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

console.log(`✓ 高德 Key 已配置（末四位 ${key.slice(-4)}）；可以构建发布产物。`);
