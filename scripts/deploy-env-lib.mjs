/**
 * 发布环境校验的纯函数实现，供 CLI 与单元测试共用。
 * 不读文件、不访问 process.exit，避免测试依赖子进程。
 */

const VALID_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu;

export function isValidHttpsDomainHost(raw) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    return VALID_DOMAIN_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export const DEPLOY_ENV_MESSAGES = Object.freeze({
  missingKey: [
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
  bothSet:
    "✖ 发布构建被拦下：同时检测到 VITE_AMAP_SERVICE_HOST 与 VITE_AMAP_SECURITY。启用服务端代理模式时必须移除 VITE_AMAP_SECURITY，避免安全密钥被打包进前端产物。",
  invalidHost:
    "✖ 发布构建被拦下：VITE_AMAP_SERVICE_HOST 必须是合法的 https 域名地址（例如 https://example.com/_AMapService）。",
  missingSecurity:
    "⚠ 未找到 VITE_AMAP_SERVICE_HOST 或 VITE_AMAP_SECURITY：2021-12-02 之后申请的 Key 必须配置服务端安全代理或安全密钥，否则地图可能报 INVALID_USER_KEY。",
});

/**
 * @param {{ key?: string, security?: string, serviceHost?: string }} input
 * @returns {{ errors: Array<{code: string, message: string}>, warnings: Array<{code: string, message: string}>, keySuffix: string }}
 */
export function evaluateDeployEnv({ key = "", security = "", serviceHost = "" } = {}) {
  const trimmedKey = String(key ?? "").trim();
  const trimmedSecurity = String(security ?? "").trim();
  const trimmedHost = String(serviceHost ?? "").trim();
  const errors = [];
  const warnings = [];

  if (!trimmedKey) {
    errors.push({ code: "MISSING_KEY", message: DEPLOY_ENV_MESSAGES.missingKey });
  } else if (trimmedHost && trimmedSecurity) {
    errors.push({ code: "BOTH_SET", message: DEPLOY_ENV_MESSAGES.bothSet });
  } else if (trimmedHost && !isValidHttpsDomainHost(trimmedHost)) {
    errors.push({ code: "INVALID_HOST", message: DEPLOY_ENV_MESSAGES.invalidHost });
  } else if (!trimmedHost && !trimmedSecurity) {
    warnings.push({ code: "MISSING_SECURITY", message: DEPLOY_ENV_MESSAGES.missingSecurity });
  }

  return { errors, warnings, keySuffix: trimmedKey.slice(-4) };
}
