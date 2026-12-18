#!/usr/bin/env node
/**
 * 构建期知识库编译：RAG/小区历史问题.md -> 首屏 manifest.json + 按区详情分片。
 *
 * 产物（默认 public/kb/）：
 *   manifest.json                 仅索引字段，gzip 后必须 ≤ 80 KB
 *   chunks/<city>-<district>.json 整条记录详情，超 200 KB 自动二级切分
 *
 * 用法：
 *   node scripts/build-knowledge.mjs                # 构建
 *   node scripts/build-knowledge.mjs --lint         # 只做内容体检
 *   node scripts/build-knowledge.mjs --out public/kb
 *
 * 坐标与拼音都来自构建期，运行时不引入任何词库：
 *   scripts/kb-coords.json   { "SH043": [121.44, 31.24], ... }（可选，地理编码结果）
 *   pinyin-pro（可选 devDependency）存在时自动生成拼音首字母
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHistoricalLibrary, lintLibrary } from "../src/evidence/parser.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const SOURCE = join(ROOT, "RAG", "小区历史问题.md");
/** 自己的坐标文件优先；队友分支 (#14) 的 community-coords.json 存在时自动兼容。 */
const COORDS_CANDIDATES = [join(HERE, "kb-coords.json"), join(ROOT, "data", "community-coords.json")];
const MAX_CHUNK_BYTES = 200 * 1024;
const MANIFEST_GZIP_BUDGET = 80 * 1024;

/** 上海 16 个区；新增城市时在此登记，未知区回退到拼音化下标。 */
const DISTRICT_SLUG = {
  黄浦区: "huangpu", 徐汇区: "xuhui", 长宁区: "changning", 静安区: "jingan",
  普陀区: "putuo", 虹口区: "hongkou", 杨浦区: "yangpu", 闵行区: "minhang",
  宝山区: "baoshan", 嘉定区: "jiading", 浦东新区: "pudongxinqu", 金山区: "jinshan",
  松江区: "songjiang", 青浦区: "qingpu", 奉贤区: "fengxian", 崇明区: "chongming",
};
const CITY_SLUG = { 上海市: "shanghai" };

function slugify(value, index) {
  return String(index).padStart(2, "0");
}

/** 拼音首字母复用 pinyin-pro；未安装时返回 null，manifest 里不写 p 字段。 */
async function createPinyin() {
  try {
    const mod = await import("pinyin-pro");
    const pinyin = mod.pinyin ?? mod.default?.pinyin;
    if (typeof pinyin !== "function") return null;
    return (name) => {
      const full = pinyin(name, { toneType: "none", type: "array" }).join("").toLowerCase();
      const initials = pinyin(name, { pattern: "first", toneType: "none", type: "array" }).join("").toLowerCase();
      return full ? { initials, full } : null;
    };
  } catch {
    return null;
  }
}

/**
 * 兼容两种坐标格式：
 *   1) 本模块自己用的扁平表 { "SH043": [lng, lat] }
 *   2) #14 分支的 community-coords/v1 { records: { "SH043": { lng, lat, status } } }
 */
function normalizeCoordinates(raw) {
  if (!raw || typeof raw !== "object") return {};
  const source = raw.records && typeof raw.records === "object" ? raw.records : raw;
  const normalized = {};
  for (const [id, value] of Object.entries(source)) {
    if (Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])) {
      normalized[id] = [value[0], value[1]];
    } else if (value && typeof value === "object" && Number.isFinite(value.lng) && Number.isFinite(value.lat)) {
      normalized[id] = [value.lng, value.lat];
    }
  }
  return normalized;
}

function loadCoordinates() {
  for (const file of COORDS_CANDIDATES) {
    if (!existsSync(file)) continue;
    try {
      const parsed = normalizeCoordinates(JSON.parse(readFileSync(file, "utf8")));
      if (Object.keys(parsed).length > 0) {
        console.log(`坐标来源：${file}（${Object.keys(parsed).length} 条）`);
        return parsed;
      }
    } catch {
      /* 坏文件直接跳过，不阻断构建 */
    }
  }
  return {};
}

function recordPayload(record) {
  const meta = record.metadata;
  return {
    id: meta.id,
    entity_name: meta.entity_name,
    entity_aliases: meta.entity_aliases,
    entity_members: meta.entity_members,
    city: meta.city,
    district: meta.district,
    address: meta.address,
    category: meta.category ?? null,
    record_date: meta.record_date,
    published_at: meta.published_at,
    issued_at: meta.issued_at,
    source_name: meta.source_name,
    source_type: meta.source_type,
    source_url: meta.source_url,
    tags: meta.tags,
    overview: record.overview,
    affected_scope: record.affectedScope,
    handling: record.handling,
    limitations: record.limitations,
  };
}

export function buildKnowledge({ markdown, outDir, coordinates = {}, pinyin = null, write = true }) {
  const records = parseHistoricalLibrary(markdown);
  const sorted = [...records].sort((a, b) => {
    const left = `${a.metadata.city}|${a.metadata.district}|${a.metadata.entity_name}`;
    const right = `${b.metadata.city}|${b.metadata.district}|${b.metadata.entity_name}`;
    const x = [...left].map((c) => c.codePointAt(0));
    const y = [...right].map((c) => c.codePointAt(0));
    for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
      if (x[i] !== y[i]) return x[i] - y[i];
    }
    return x.length - y.length;
  });

  const groups = new Map();
  for (const record of sorted) {
    const key = `${record.metadata.city}|${record.metadata.district}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }

  const chunks = [];
  const entities = [];
  const districtIndex = new Map();
  for (const [key, list] of groups) {
    const [cityName, districtName] = key.split("|");
    const citySlug = CITY_SLUG[cityName] ?? slugify(cityName, districtIndex.size);
    const districtSlug = DISTRICT_SLUG[districtName] ?? slugify(districtName, districtIndex.size);
    const baseId = `${citySlug}-${districtSlug}`;
    // 单区超过阈值时按顺序二级切分，避免移动端一次拉 1.4 MB。
    const parts = [];
    let current = [];
    let currentBytes = 0;
    for (const record of list) {
      const payload = recordPayload(record);
      const bytes = Buffer.byteLength(JSON.stringify(payload));
      if (current.length && currentBytes + bytes > MAX_CHUNK_BYTES) {
        parts.push(current);
        current = [];
        currentBytes = 0;
      }
      current.push({ payload, bytes });
      currentBytes += bytes;
    }
    if (current.length) parts.push(current);

    parts.forEach((part, partIndex) => {
      const id = parts.length === 1 ? baseId : `${baseId}-p${partIndex + 1}`;
      const index = chunks.length;
      part.forEach((item, k) => {
        const meta = item.payload;
        const pinyinKey = pinyin ? pinyin(meta.entity_name) : null;
        const entry = {
          n: meta.entity_name,
          a: meta.entity_aliases,
          m: meta.entity_members,
          x: index,
          k,
        };
        if (pinyinKey) entry.p = pinyinKey.initials;
        const coordinate = coordinates[meta.id];
        if (coordinate) entry.ll = coordinate;
        entities.push(entry);
      });
      const body = JSON.stringify({
        id,
        city: cityName,
        district: districtName,
        part: parts.length === 1 ? 1 : partIndex + 1,
        records: part.map((item) => item.payload),
      });
      chunks.push({
        id, city: cityName, district: districtName, n: part.length,
        sha: createHash("sha256").update(body).digest("hex").slice(0, 8),
        bytes: Buffer.byteLength(body), body,
      });
    });
    districtIndex.set(key, true);
  }

  const manifest = {
    v: "kb-v9",
    builtAt: process.env.SOURCE_DATE_EPOCH
      ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
      : null,
    source: { file: "RAG/小区历史问题.md", records: records.length, entities: entities.length, sha: createHash("sha256").update(markdown).digest("hex").slice(0, 12) },
    chunks: chunks.map(({ body, ...rest }) => rest),
    entities,
  };
  const manifestText = JSON.stringify(manifest);
  const manifestBytes = Buffer.byteLength(manifestText);
  const manifestGzip = gzipSync(Buffer.from(manifestText)).length;

  if (write) {
    if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
    mkdirSync(join(outDir, "chunks"), { recursive: true });
    writeFileSync(join(outDir, "manifest.json"), manifestText, "utf8");
    for (const chunk of chunks) {
      writeFileSync(join(outDir, "chunks", `${chunk.id}.json`), chunk.body, "utf8");
    }
  }

  return {
    records: records.length,
    entities: entities.length,
    chunks,
    manifestBytes,
    manifestGzip,
    manifestText,
    largestChunk: chunks.reduce((max, chunk) => Math.max(max, chunk.bytes), 0),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const outArg = args.indexOf("--out");
  const outDir = resolve(ROOT, outArg >= 0 ? args[outArg + 1] : "public/kb");
  const markdown = readFileSync(SOURCE, "utf8");

  if (args.includes("--lint")) {
    const report = lintLibrary(markdown);
    const counts = Object.entries(report.categoryCounts).map(([name, n]) => `  ${name}: ${n}`).join("\n");
    console.log(`记录 ${report.total} 条，分类分布：\n${counts}`);
    const byCode = new Map();
    for (const issue of report.issues) byCode.set(issue.code, (byCode.get(issue.code) ?? 0) + 1);
    console.log(`\n待补项 ${report.issues.length} 项：`);
    for (const [code, n] of byCode) console.log(`  ${code}: ${n}`);
    for (const issue of report.issues.slice(0, 10)) {
      console.log(`  ${issue.code} 第 ${issue.line} 行（${issue.id}）${issue.message}`);
    }
    if (report.issues.length > 10) console.log(`  ... 其余 ${report.issues.length - 10} 项省略`);
    return;
  }

  const pinyin = await createPinyin();
  const coordinates = loadCoordinates();
  const result = buildKnowledge({ markdown, outDir, coordinates, pinyin });

  console.log(`记录 ${result.records} 条 / 实体 ${result.entities} 个 / 分片 ${result.chunks.length} 个`);
  console.log(`manifest ${(result.manifestBytes / 1024).toFixed(1)} KB 明文，gzip ${(result.manifestGzip / 1024).toFixed(1)} KB`);
  console.log(`最大分片 ${(result.largestChunk / 1024).toFixed(0)} KB；坐标覆盖 ${Object.keys(coordinates).length} 条；拼音 ${pinyin ? "已生成" : "未安装 pinyin-pro，跳过"}`);
  console.log(`产物目录：${outDir}`);
  if (result.manifestGzip > MANIFEST_GZIP_BUDGET) {
    console.error(`[E901] manifest gzip ${(result.manifestGzip / 1024).toFixed(1)} KB 超出 ${MANIFEST_GZIP_BUDGET / 1024} KB 预算`);
    process.exit(1);
  }
  if (result.largestChunk > MAX_CHUNK_BYTES) {
    console.error(`[E902] 最大分片 ${(result.largestChunk / 1024).toFixed(0)} KB 超出 200 KB 上限`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await main();
}
