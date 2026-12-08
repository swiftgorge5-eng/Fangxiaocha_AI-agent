/**
 * 第三步：把 backfill 的中间结果合成运行时产物 + 质量报告。
 *
 *   node tools/coords/build.mjs
 *   node tools/coords/build.mjs --resolved tools/coords/.work/resolved.json --out data/community-coords.json
 *
 * 产物格式由 src/evidence/coords.ts 严格校验：schema / crs / 枚举 / 坐标范围。
 * 这里再做一次"上海 bbox"过滤，双重保险。
 */
import fs from "node:fs";
import path from "node:path";
import { ARTIFACT_PATH, ROOT, WORK_DIR, loadRecords, readJson, writeJson } from "./lib/kb.mjs";
import { COORD_CRS, COORD_SCHEMA } from "../../src/evidence/coords.ts";

const SHANGHAI_BBOX = { minLng: 120.85, maxLng: 122.12, minLat: 30.68, maxLat: 31.88 };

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

const args = parseArgs(process.argv.slice(2));
const resolvedPath = path.resolve(args.resolved ?? path.join(WORK_DIR, "resolved.json"));
const outPath = path.resolve(args.out ?? ARTIFACT_PATH);
const qaPath = path.resolve(args.qa ?? path.join(path.dirname(ARTIFACT_PATH), "coords-qa.md"));

const state = readJson(resolvedPath, null);
if (!state || !state.records) {
  console.error(`找不到 backfill 结果：${resolvedPath}`);
  console.error("先跑：node --env-file=.env.local tools/coords/backfill.mjs --limit 20");
  process.exit(2);
}

const library = loadRecords();
const metaById = new Map(library.map((record) => [record.metadata.id, record.metadata]));

const records = {};
const rejected = [];
const strategyCount = new Map();
const confidenceCount = new Map();
let anchorTotal = 0;

function deduplicateRecordAnchors(rawAnchors) {
  const membersByLabel = new Map();
  const nonMembers = [];

  for (const anchor of rawAnchors) {
    if (anchor.kind === "member" && anchor.label) {
      const prev = membersByLabel.get(anchor.label);
      if (!prev || (prev.confidence !== "verified" && anchor.confidence === "verified")) {
        membersByLabel.set(anchor.label, anchor);
      }
    } else {
      nonMembers.push(anchor);
    }
  }

  const verifiedNonMembers = nonMembers.filter((a) => a.confidence === "verified");
  let chosenNonMembers;
  if (verifiedNonMembers.length > 0) {
    // 已有逆地理名称核验通过的精确点时，剔除先前策略留下的粗略 matched 点，防止虚扩 500m 边界
    const preferred = verifiedNonMembers.find((a) => a.kind === "entity") ?? verifiedNonMembers[0];
    chosenNonMembers = [preferred];
  } else if (nonMembers.length > 0) {
    // 仅有区县一致的 matched 点时，每个本体只保留优先级最高（entity > address）的 1 个代表锚点
    const preferred = nonMembers.find((a) => a.kind === "entity") ?? nonMembers[0];
    chosenNonMembers = [preferred];
  } else {
    chosenNonMembers = [];
  }

  return [...chosenNonMembers, ...membersByLabel.values()];
}

for (const [id, result] of Object.entries(state.records)) {
  const meta = metaById.get(id);
  if (!meta) continue;
  const insideAnchors = (result.anchors ?? []).filter((anchor) => {
    const inside = anchor.lng >= SHANGHAI_BBOX.minLng && anchor.lng <= SHANGHAI_BBOX.maxLng
      && anchor.lat >= SHANGHAI_BBOX.minLat && anchor.lat <= SHANGHAI_BBOX.maxLat;
    if (!inside) rejected.push({ id, anchor });
    return inside;
  });
  const anchors = deduplicateRecordAnchors(insideAnchors);

  if (!anchors.length) {
    records[id] = { status: "unresolved", reason: result.reason ?? "NO_MATCH" };
    continue;
  }

  records[id] = {
    status: "resolved",
    name: meta.entity_name,
    district: meta.district,
    city: meta.city,
    anchors: anchors.map((anchor) => ({
      kind: anchor.kind,
      confidence: anchor.confidence,
      lng: anchor.lng,
      lat: anchor.lat,
      ...(anchor.label ? { label: anchor.label } : {}),
    })),
  };
  anchorTotal += anchors.length;
  strategyCount.set(result.strategy ?? "unknown", (strategyCount.get(result.strategy ?? "unknown") ?? 0) + 1);
  for (const anchor of anchors) {
    confidenceCount.set(anchor.confidence, (confidenceCount.get(anchor.confidence) ?? 0) + 1);
  }
}

const artifact = {
  schema: COORD_SCHEMA,
  crs: COORD_CRS,
  generated_at: new Date().toISOString(),
  source: "amap-web-service",
  city_default: "上海市",
  records,
};
writeJson(outPath, artifact);

const totalRecords = library.length;
const resolvedRecords = Object.values(records).filter((record) => record.status === "resolved").length;
const coverage = totalRecords ? resolvedRecords / totalRecords : 0;
const verifiedAnchors = confidenceCount.get("verified") ?? 0;
const verifiedRatio = anchorTotal ? verifiedAnchors / anchorTotal : 0;

const unresolved = Object.entries(records)
  .filter(([, record]) => record.status === "unresolved")
  .map(([id, record]) => `| ${id} | ${metaById.get(id)?.entity_name ?? ""} | ${record.reason ?? ""} |`);

const lines = [
  "# 坐标补齐质量报告",
  "",
  `生成时间：${artifact.generated_at}`,
  `产物：\`${path.relative(ROOT, outPath)}\``,
  "",
  "## 覆盖与置信度",
  "",
  "| 指标 | 数值 | 门槛 |",
  "|---|---|---|",
  `| 知识库记录总数 | ${totalRecords} | — |`,
  `| 成功定到坐标 | ${resolvedRecords} | — |`,
  `| **覆盖率** | **${(coverage * 100).toFixed(1)}%** | ≥90% |`,
  `| 锚点总数 | ${anchorTotal} | — |`,
  `| **verified 占比** | **${(verifiedRatio * 100).toFixed(1)}%** | ≥75% |`,
  "",
  "## 命中的策略分布",
  "",
  "| 策略 | 记录数 |",
  "|---|---|",
  ...[...strategyCount].sort((a, b) => b[1] - a[1]).map(([strategy, count]) => `| ${strategy} | ${count} |`),
  "",
  "## 置信度分布",
  "",
  "| 置信度 | 锚点数 |",
  "|---|---|",
  ...[...confidenceCount].map(([confidence, count]) => `| ${confidence} | ${count} |`),
  "",
  "## bbox 过滤（挡住外地同名小区）",
  "",
  `被剔除的锚点：${rejected.length}`,
  ...rejected.slice(0, 20).map(({ id, anchor }) => `- ${id} ${anchor.kind} (${anchor.lng}, ${anchor.lat})`),
  "",
  "## 未解析记录",
  "",
  "| 记录 | 名称 | 原因 |",
  "|---|---|---|",
  ...(unresolved.length ? unresolved.slice(0, 200) : ["| — | — | 无 |"]),
  "",
  "## 口径说明",
  "",
  "- 坐标一律为 **GCJ-02**（高德底图坐标系），WGS-84 只在浏览器 `convertFrom` 边界出现。",
  "- `verified`：逆地理命中原名/别名；`matched`：区县一致但名称未命中（可能改名）。",
  "- 只召回 `verified` / `matched` 锚点；`rejected` 与 `unresolved` 不参与 500 米召回。",
  "- 直线距离不是步行距离；历史记录不代表当前状态。",
];

fs.mkdirSync(path.dirname(qaPath), { recursive: true });
fs.writeFileSync(qaPath, `${lines.join("\n")}\n`, "utf8");

console.log(`产物    : ${outPath}`);
console.log(`报告    : ${qaPath}`);
console.log(`记录    : ${resolvedRecords}/${totalRecords}（覆盖 ${(coverage * 100).toFixed(1)}%）`);
console.log(`锚点    : ${anchorTotal}，verified ${(verifiedRatio * 100).toFixed(1)}%`);
if (coverage < 0.9) console.log("⚠ 覆盖率低于 90%，建议继续跑 backfill 或人工复核未解析记录。");
if (verifiedRatio < 0.75) console.log("⚠ verified 占比低于 75%，建议检查策略顺序或人工抽查。");
console.log("下一步：node tools/coords/check.mjs");
