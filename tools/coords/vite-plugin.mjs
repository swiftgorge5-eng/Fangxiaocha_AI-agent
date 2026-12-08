import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, "../..");
const COORDS_URL_PATH = "/data/community-coords.json";
const COORDS_FILE = path.join(PROJECT_ROOT, "data", "community-coords.json");

function isDemoFixtureArtifact(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed?.source === "demo-fixture";
  } catch {
    return false;
  }
}

/**
 * 把构建期产物 `data/community-coords.json` 暴露给 Vite dev / preview 与 dist/。
 * 产物不存在时不报错（运行时会静默降级为隐藏空间区块）。
 * 生产构建会拦截 demo-fixture 演示坐标，避免把近似假坐标带进线上包。
 */
export function serveSpatialCoordsArtifact() {
  const middleware = (_req, res, next) => {
    if (!fs.existsSync(COORDS_FILE)) return next();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    fs.createReadStream(COORDS_FILE).pipe(res);
  };

  return {
    name: "serve-spatial-coords-artifact",
    configureServer(server) {
      server.middlewares.use(COORDS_URL_PATH, middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(COORDS_URL_PATH, middleware);
    },
    writeBundle(options) {
      if (!fs.existsSync(COORDS_FILE)) return;
      if (process.env.ALLOW_DEMO_COORDS !== "1" && isDemoFixtureArtifact(COORDS_FILE)) {
        console.warn(
          "[spatial-coords] 跳过复制 demo-fixture 演示坐标到 dist/；如需线上启用周边 500 米关联，请先运行 npm run coords:full 生成正式坐标。",
        );
        return;
      }
      const outDir = options?.dir ? path.resolve(options.dir) : path.join(PROJECT_ROOT, "dist");
      const target = path.join(outDir, "data", "community-coords.json");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      try {
        const compact = JSON.stringify(JSON.parse(fs.readFileSync(COORDS_FILE, "utf8")));
        fs.writeFileSync(target, compact, "utf8");
      } catch {
        fs.copyFileSync(COORDS_FILE, target);
      }
    },
  };
}
