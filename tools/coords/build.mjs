/**
 * 第三步：把 backfill 的中间结果合成运行时产物 + 质量报告。
 *
 *   node tools/coords/build.mjs
 *   node tools/coords/build.mjs --resolved tools/coords/.work/resolved.json --out data/community-coords.json
 *
 * 产物格式由 src/evidence/coords.ts 严格校验：schema / crs / 枚举 / 坐标范围。
 * 这里再做三层清洗：
 *   1) 上海 bbox 过滤（挡住外地同名小区）；
 *   2) 政府/商场/学校/工程名等非住宅 AOI 过滤（防止"浦东新区人民政府"被当成小区）；
 *   3) 坐标簇过滤（同一坐标被 ≥2 个没有共同语义片段的小区名共用 → 判为错误锚点）。
 */
import fs from "node:fs";
import path from "node:path";
import { ARTIFACT_PATH, ROOT, WORK_DIR, loadRecords, readJson, writeJson } from "./lib/kb.mjs";
import { COORD_CRS, COORD_SCHEMA } from "../../src/evidence/coords.ts";
import { sameCommunity } from "../../src/ui/map/reverse.ts";

const SHANGHAI_BBOX = { minLng: 120.85, maxLng: 122.12, minLat: 30.68, maxLat: 31.88 };
/** 硬拦截：政府/行政/工程类 AOI，不能作为小区锚点。 */
const HARD_SUSPECT_AOI = /(人民政府|政府|委员会|街道办|办事处|管理中心|美丽家园|综合修缮|改造|工程|项目|地块)/u;
/** 软拦截：matched 锚点落在酒店/学校/医院/商场等，绝大多数是地标而不是小区。 */
const SOFT_SUSPECT_AOI = /(酒店|宾馆|旅馆|学校|小学|中学|大学|学院|幼儿园|医院|卫生院|商场|广场|大厦|中心|公园|停车场|车站|地铁|公司|银行)/u;
/** 坐标簇里如果共同片段只是这些通用词，不能用来证明是同一小区。 */
const GENERIC_CLUSTER_TOKEN = /^(小区|花园|花苑|家园|公寓|新村|雅苑|苑|园|院|城|里|庭|府|坊|村|楼|大厦|广场|中心)$/u;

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
const suspectAoi = [];
const clusterRejected = [];
const strategyCount = new Map();
const confidenceCount = new Map();
let anchorTotal = 0;

function anchorKey(anchor) {
  return `${Math.round(anchor.lng * 1e6) / 1e6},${Math.round(anchor.lat * 1e6) / 1e6}`;
}

/** 从 tried.reason 里提取逆地理 AOI 名称：兼容“AOI：xxx”和“逆地理命中：xxx”。 */
function aoiFromReason(reason) {
  const match = /(?:AOI：|逆地理命中：)([^）)]+)/u.exec(String(reason ?? ""));
  return match ? match[1].trim() : "";
}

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
    const preferred = verifiedNonMembers.find((a) => a.kind === "entity") ?? verifiedNonMembers[0];
    chosenNonMembers = [preferred];
  } else if (nonMembers.length > 0) {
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

  const reasonByCoord = new Map(
    (result.tried ?? [])
      .filter((item) => Number.isFinite(item.lng) && Number.isFinite(item.lat))
      .map((item) => [anchorKey(item), item.reason ?? ""]),
  );
  const suspect = insideAnchors.filter((anchor) => {
    const aoi = aoiFromReason(reasonByCoord.get(anchorKey(anchor)));
    if (!aoi) return false;
    const hard = HARD_SUSPECT_AOI.test(aoi);
    const soft = anchor.confidence === "matched" && SOFT_SUSPECT_AOI.test(aoi);
    if (!hard && !soft) return false;
    // 记录本身就是“XX工程/XX项目”、且 AOI 与记录名实质一致：这是项目点位，不是政府/商场冒充。
    if (anchor.confidence === "verified" && sameCommunity(meta.entity_name, aoi)) return false;
    return true;
  });
  const specific = insideAnchors.filter((anchor) => !suspect.includes(anchor));
  const hasSpecificVerified = specific.some((anchor) => anchor.confidence === "verified");
  if (suspect.length > 0 && !hasSpecificVerified) {
    // 首选地理编码落在政府/商场/工程名上，且没有更具体的 verified 点：宁可留空，不用假坐标。
    records[id] = { status: "unresolved", reason: "SUSPECT_AOI" };
    suspectAoi.push({ id, name: meta.entity_name, aoi: suspect.map((anchor) => aoiFromReason(reasonByCoord.get(anchorKey(anchor)))).filter(Boolean) });
    continue;
  }

  const anchors = deduplicateRecordAnchors(specific.length > 0 ? specific : insideAnchors);
  if (!anchors.length) {
    records[id] = { status: "unresolved", reason: result.reason ?? "NO_MATCH" };
    continue;
  }

  records[id] = {
    status: "resolved",
    name: meta.entity_name,
    district: meta.district,
    city: meta.city,
    strategy: result.strategy ?? "unknown",
    anchors: anchors.map((anchor) => ({
      kind: anchor.kind,
      confidence: anchor.confidence,
      lng: anchor.lng,
      lat: anchor.lat,
      ...(anchor.label ? { label: anchor.label } : {}),
    })),
  };
}

/** 所有名字的最长公共子串；用于识别“泗塘四村南块/北块”“孙桥联建…”这类同一小区的不同写法。 */
function longestCommonSubstring(names) {
  if (names.length < 2) return "";
  const shortest = [...names].sort((a, b) => a.length - b.length)[0];
  const chars = [...shortest];
  let best = "";
  for (let start = 0; start < chars.length; start += 1) {
    for (let end = start + best.length + 1; end <= chars.length; end += 1) {
      const piece = chars.slice(start, end).join("");
      if (names.every((name) => name.includes(piece))) best = piece;
      else break;
    }
  }
  return best;
}

// 坐标簇过滤：同一坐标 ≥2 个不同小区名，且没有共同语义片段（≥2 字）→ 典型的地标/政府/工程点。
const byCoord = new Map();
for (const [id, record] of Object.entries(records)) {
  if (record.status !== "resolved") continue;
  for (const anchor of record.anchors) {
    const key = anchorKey(anchor);
    if (!byCoord.has(key)) byCoord.set(key, []);
    byCoord.get(key).push({ id, name: record.name });
  }
}

for (const [key, entries] of byCoord) {
  const names = [...new Set(entries.map((entry) => entry.name))];
  if (names.length < 2) continue;
  const shared = longestCommonSubstring(names);
  if (shared.length >= 3) continue;
  if (shared.length === 2 && !GENERIC_CLUSTER_TOKEN.test(shared)) continue;

  const ids = [...new Set(entries.map((entry) => entry.id))];
  clusterRejected.push({ key, names, ids });
  for (const id of ids) {
    const record = records[id];
    if (!record || record.status !== "resolved") continue;
    const remaining = record.anchors.filter((anchor) => anchorKey(anchor) !== key);
    if (remaining.length === 0) {
      records[id] = { status: "unresolved", reason: "CLUSTER_REJECTED" };
    } else {
      record.anchors = remaining;
    }
  }
}

for (const [id, record] of Object.entries(records)) {
  if (record.status !== "resolved") continue;
  anchorTotal += record.anchors.length;
  strategyCount.set(record.strategy ?? "unknown", (strategyCount.get(record.strategy ?? "unknown") ?? 0) + 1);
  for (const anchor of record.anchors) {
    confidenceCount.set(anchor.confidence, (confidenceCount.get(anchor.confidence) ?? 0) + 1);
  }
  delete record.strategy;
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
  "## 可疑 AOI 拦截（政府/工程/通用名）",
  "",
  `被拦截记录：${suspectAoi.length} 条`,
  ...suspectAoi.slice(0, 20).map(({ id, name, aoi }) => `- ${id} ${name}：${[...new Set(aoi)].join(" / ")}`),
  "",
  "## 坐标簇拦截（同一坐标被 ≥2 个没有共同语义片段的小区名共用）",
  "",
  `被拦截坐标簇：${clusterRejected.length} 个，涉及记录 ${[...new Set(clusterRejected.flatMap((item) => item.ids))].length} 条`,
  ...clusterRejected.slice(0, 20).map(({ key, names, ids }) => `- ${key}：${names.length} 个名字（${names.slice(0, 3).join(" / ")}…）→ ${ids.length} 条记录`),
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
  "- 坐标一律为 **GCJ-02**（高德底图坐标系）。WGS-84 由浏览器本地 `wgs84ToGcj02` 换算；`AMap.convertFrom` 仅在显式开启时作为网络兜底。",
  "- `verified`：逆地理命中原名/别名；`matched`：住宅 AOI 或周边住宅点一致、但名称未命中（可能改名）。",
  "- 政府/商场/学校/工程名等非住宅 AOI 不再作为小区锚点；`rejected`、`unresolved`、`SUSPECT_AOI`、`CLUSTER_REJECTED` 均不参与 500 米召回。",
  "- 直线距离不是步行距离；历史记录不代表当前状态。",
];

fs.mkdirSync(path.dirname(qaPath), { recursive: true });
fs.writeFileSync(qaPath, `${lines.join("\n")}\n`, "utf8");

console.log(`产物    : ${outPath}`);
console.log(`报告    : ${qaPath}`);
console.log(`记录    : ${resolvedRecords}/${totalRecords}（覆盖 ${(coverage * 100).toFixed(1)}%）`);
console.log(`锚点    : ${anchorTotal}，verified ${(verifiedRatio * 100).toFixed(1)}%`);
console.log(`拦截    : 可疑 AOI ${suspectAoi.length} 条，坐标簇 ${clusterRejected.length} 个`);
if (coverage < 0.9) console.log("⚠ 覆盖率低于 90%，建议继续跑 backfill 或人工复核未解析记录。");
if (verifiedRatio < 0.75) console.log("⚠ verified 占比低于 75%，建议检查策略顺序或人工抽查。");
console.log("下一步：node tools/coords/check.mjs");
