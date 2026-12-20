import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const invalidName = /^(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|\.npmrc|\.git|\.screenshots|.*\.(?:pem|key|p12|pfx))$/i;
const publicModelKey = /^VITE_(?:(?:DEEPSEEK|OPENAI|ANTHROPIC|GEMINI|CLAUDE|PHOTO|LLM|MODEL)_(?:API_)?(?:KEY|TOKEN|SECRET)|API_KEY)$/i;

function reject() {
  // 不将匹配的文件路径、变量值或产物片段带入 CI 日志。
  throw new Error("构建已停止：请检查前端模型密钥配置、public 中的私有文件及生成资源。模型密钥只能在服务端使用。");
}

/** @returns {import("vite").Plugin} */
export function photoBuildGuard(apiKey) {
  const key = apiKey?.trim();
  function checkContent(data) {
    if (key && (typeof data === "string" ? data : Buffer.from(data)).includes(key)) reject();
  }

  function checkPublic(dir) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (invalidName.test(item.name) || item.isSymbolicLink()) reject();
      checkContent(item.name);
      const file = join(dir, item.name);
      if (item.isDirectory()) checkPublic(file);
      else if (item.isFile()) checkContent(readFileSync(file));
      else reject();
    }
  }

  return {
    name: "photo-build-guard",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      for (const [name, value] of Object.entries(config.env)) {
        if (typeof value !== "string") continue;
        if (publicModelKey.test(name) && value.trim()) reject();
        checkContent(value);
      }
      // Vite 单独复制 public，该目录不在 Rollup bundle 内。
      if (config.build.copyPublicDir && config.publicDir && existsSync(config.publicDir)) {
        try {
          if (lstatSync(config.publicDir).isSymbolicLink()) reject();
          checkPublic(config.publicDir);
        } catch {
          // File system errors can include private paths.
          reject();
        }
      }
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        for (const output of Object.values(bundle)) {
          checkContent(output.fileName ?? "");
          checkContent(output.type === "chunk" ? output.code : output.source);
        }
      },
    },
  };
}
