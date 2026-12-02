/**
 * 产物自检：不需要 Key、不发请求，可在 CI 与本地随时跑。
 *
 *   node tools/coords/check.mjs                          # 检查 data/community-coords.json
 *   node tools/coords/check.mjs --file <path> --strict   # 额外要求覆盖率/置信度达标
 *
 * 校验逻辑直接复用运行时的 `parseCoordArtifact`（同一份规则，不写第二套）。
 */
import fs from "node:fs";
import path from "node:path";
import { ARTIFACT_PATH } from "./lib/kb.mjs";
import { parseCoordArtifact } from "../../src/evidence/coords.ts";

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      out[key] = next;
      index += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const SHANGHAI_BBOX = { minLng: 120.85, maxLng: 122.12, minLat: 30.68, maxLat: 31.88 };
const args = parseArgs(process.argv.slice(2));
const file = path.resolve(args.file ?? ARTIFACT_PATH);

if (!fs.existsSync(file)) {
  console.error(`找不到坐标产物：${file}`);
  console.error("没有它运行时会自动降级（空间关联整块隐藏），不影响其它功能。");
  console.error("生成方式：node --env-file=.env.local tools/coords/backfill.mjs && node tools/coords/build.mjs");
  process.exit(2);
}

let parsed;
try {
  parsed = parseCoordArtifact(JSON.parse(fs.readFileSync(file, "utf8")));
} catch (error) {
  console.error(`✗ 产物校验失败：${error?.message ?? error}`);
  process.exit(1);
}

const outside = parsed.anchors.filter((anchor) =>
  anchor.lng < SHANGHAI_BBOX.minLng || anchor.lng > SHANGHAI_BBOX.maxLng
  || anchor.lat < SHANGHAI_BBOX.minLat || anchor.lat > SHANGHAI_BBOX.maxLat);

const verified = parsed.anchors.filter((anchor) => anchor.confidence === "verified").length;
const coverage = parsed.coverage.records ? parsed.coverage.resolved / parsed.coverage.records : 0;
const verifiedRatio = parsed.anchors.length ? verified / parsed.anchors.length : 0;

console.log(`✓ 产物合法：${file}`);
console.log(`  记录      : ${parsed.coverage.records}（已解析 ${parsed.coverage.resolved}）`);
console.log(`  锚点      : ${parsed.coverage.anchors}，verified ${(verifiedRatio * 100).toFixed(1)}%`);
console.log(`  覆盖率    : ${(coverage * 100).toFixed(1)}%`);
console.log(`  上海范围外: ${outside.length}`);

for (const anchor of outside.slice(0, 10)) {
  console.log(`  - ${anchor.recordId} ${anchor.kind} (${anchor.lng}, ${anchor.lat})`);
}

if (outside.length > 0) {
  console.error("✗ 有锚点落在上海范围外：多半是地理编码串到了外地同名小区，请复核。");
  process.exit(1);
}

if (args.strict === true) {
  const failures = [];
  if (coverage < 0.9) failures.push(`覆盖率 ${(coverage * 100).toFixed(1)}% < 90%`);
  if (verifiedRatio < 0.75) failures.push(`verified 占比 ${(verifiedRatio * 100).toFixed(1)}% < 75%`);
  if (failures.length) {
    console.error(`✗ 未达到质量门槛：${failures.join("；")}`);
    process.exit(1);
  }
  console.log("✓ 覆盖率与置信度均达标");
}
