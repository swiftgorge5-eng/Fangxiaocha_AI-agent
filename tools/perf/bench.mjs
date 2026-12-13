/**
 * 统一微基准、准确率金标集（2,400 变体）与首屏载荷审计脚本。
 *
 * 用法：
 *   node tools/perf/bench.mjs            # 输出完整基线报告 JSON
 *   node tools/perf/bench.mjs --gate     # 执行性能与准确率硬门禁断言（供 CI / 回归使用）
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { createFuzzySearchIndex, toPinyin } from "../../src/evidence/fuzzy-search.ts";
import { createSpatialIndex } from "../../src/evidence/spatial.ts";
import { parseHistoricalLibrary } from "../../src/evidence/parser.ts";
import { wgs84ToGcj02 } from "../../src/ui/map/gcj02.ts";
import { PREFERRED_READINGS } from "../search/pinyin-preferences.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const GATE = process.argv.includes("--gate");

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(4));
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
  };
}

// 1. 读取真实语料（1,057 条）：直接读 RAG，避免依赖 gitignore 的 public/kb 产物。
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const corpus = parseHistoricalLibrary(
  fs.readFileSync(path.join(ROOT, "RAG", "小区历史问题.md"), "utf8"),
).map((record) => record.metadata);

const grouped = new Map();
for (const item of corpus) {
  const key = [item.city, item.district, item.entity_name, item.address || ""].join("|");
  if (!grouped.has(key)) {
    grouped.set(key, {
      id: key,
      name: item.entity_name,
      city: item.city,
      district: item.district,
      address: item.address || "",
      aliases: [],
      members: [],
    });
  }
  const entry = grouped.get(key);
  for (const a of item.entity_aliases || []) if (a && !entry.aliases.includes(a)) entry.aliases.push(a);
  for (const m of item.entity_members || []) if (m && !entry.members.includes(m)) entry.members.push(m);
}
const entries = [...grouped.values()];

// 2. 索引构建耗时（冷 / 热）
const tCold0 = performance.now();
const coldIdx = createFuzzySearchIndex(entries);
const buildColdMs = Number((performance.now() - tCold0).toFixed(2));

const tWarm0 = performance.now();
const idx = createFuzzySearchIndex(entries);
const buildWarmMs = Number((performance.now() - tWarm0).toFixed(2));

// 3. 模糊检索微基准（真实语料 1,056 组，带 city="上海"）
const querySet = [
  "中远两湾城",
  "香樟园",
  "浦江颐城尚院",
  "狄泾花园",
  "小区",
  "苑",
  "花",
  "中远两弯城",
  "浦江颐诚尚院",
  "zhongyuanliangwancheng",
  "zylwc",
  "zzzz",
  "不存在的小区名称测试",
];

// 预热
for (const q of querySet) idx.search(q, { city: "上海", limit: 50 });

const searchTimes = [];
for (let round = 0; round < 40; round++) {
  for (const q of querySet) {
    const t0 = performance.now();
    idx.search(q, { city: "上海", limit: 50 });
    searchTimes.push(performance.now() - t0);
  }
}

// 4. 准确率金标集（固定抽样前 300 个长度 >= 3 的标准小区名 × 8 类变体 = 2,400 次查询）
const HOMOPHONE_SWAP = {
  湾: "万", 苑: "院", 园: "源", 花: "华", 城: "诚", 新: "心", 佳: "家",
  景: "井", 汇: "会", 锦: "金", 悦: "月", 庭: "亭", 荻: "狄", 泾: "京",
  浦: "普", 江: "姜", 龙: "隆", 翠: "脆", 绿: "律", 海: "亥", 明: "鸣",
};
function swapOneHomophone(name) {
  const chars = [...name];
  for (let i = 0; i < chars.length; i++) {
    if (HOMOPHONE_SWAP[chars[i]]) {
      chars[i] = HOMOPHONE_SWAP[chars[i]];
      return chars.join("");
    }
  }
  return name;
}

const sample300 = entries.filter((e) => [...e.name].length >= 3).slice(0, 300);

// 独立拼音期望：来自 pinyin-data 裁剪出的 pinyin-source.json，而不是运行时 toPinyin（避免自证）。
const pinyinSource = JSON.parse(fs.readFileSync(path.join(HERE, "../search/pinyin-source.json"), "utf8"));
function expectedSyllables(name) {
  const out = [];
  for (const ch of String(name)) {
    if (/[a-z0-9]/iu.test(ch)) { out.push(ch.toLowerCase()); continue; }
    if (!/[\u4e00-\u9fff]/u.test(ch)) continue;
    const reading = PREFERRED_READINGS[ch] ?? pinyinSource[ch]?.[0];
    if (!reading) return null;
    out.push(reading);
  }
  return out;
}
let pinyinTableChecked = 0;
let pinyinTableMismatch = 0;

const variants = {
  exact: { top1: 0, recalled: 0, empty: 0 },
  prefix2: { top1: 0, recalled: 0, empty: 0 },
  dropMid: { top1: 0, recalled: 0, empty: 0 },
  homophone: { top1: 0, recalled: 0, empty: 0 },
  noSuffix: { top1: 0, recalled: 0, empty: 0 },
  pinyinFull: { top1: 0, recalled: 0, empty: 0 },
  pinyinInit: { top1: 0, recalled: 0, empty: 0 },
  spacedNoise: { top1: 0, recalled: 0, empty: 0 },
};

for (const target of sample300) {
  const chars = [...target.name];
  const py = toPinyin(target.name);
  const expected = expectedSyllables(target.name);
  const expectedFull = expected ? expected.join("") : py.full;
  const expectedInit = expected ? expected.map((s) => s[0]).join("") : py.initials;
  if (expected) {
    pinyinTableChecked += 1;
    if (py.full !== expectedFull || py.initials !== expectedInit) pinyinTableMismatch += 1;
  }
  const mid = Math.floor(chars.length / 2);
  const dropped = chars.filter((_, idx2) => idx2 !== mid).join("");
  const stripped = target.name.replace(/(小区|花园|花苑|家园|新村|雅苑|公寓|名苑|苑|园|城|里|庭|府)$/u, "");
  const noSuffixQuery = [...stripped].length >= 2 ? stripped : chars.slice(0, 2).join("");

  const cases = [
    ["exact", target.name],
    ["prefix2", chars.slice(0, 2).join("")],
    ["dropMid", dropped],
    ["homophone", swapOneHomophone(target.name)],
    ["noSuffix", noSuffixQuery],
    ["pinyinFull", expectedFull],
    ["pinyinInit", expectedInit],
    ["spacedNoise", ` ${chars.join(" · ")} `],
  ];

  for (const [kind, q] of cases) {
    const hits = idx.search(q, { city: "上海", limit: 50 });
    const bucket = variants[kind];
    if (hits.length === 0) {
      bucket.empty += 1;
    } else {
      if (hits[0].entry.name === target.name) bucket.top1 += 1;
      if (hits.some((h) => h.entry.name === target.name)) bucket.recalled += 1;
    }
  }
}

const accuracySummary = {};
for (const [kind, b] of Object.entries(variants)) {
  const n = sample300.length;
  accuracySummary[kind] = {
    top1Pct: Number(((b.top1 / n) * 100).toFixed(1)),
    recallPct: Number(((b.recalled / n) * 100).toFixed(1)),
    emptyPct: Number(((b.empty / n) * 100).toFixed(1)),
  };
}
const zzzzFalseHits = idx.search("zzzz", { city: "上海", limit: 50 }).length;
const dijingHits = idx.search("狄泾花园", { city: "上海", limit: 10 }).length;

// 5. 空间检索微基准（1,057 锚点，带 city="上海市" — App 真实路径）
const anchors = entries.map((e, k) => ({
  recordId: `SH${String(k + 1).padStart(4, "0")}`,
  communityName: e.name,
  district: e.district || "浦东新区",
  city: "上海市",
  kind: "entity",
  confidence: "verified",
  lng: 121.1 + ((k * 7919) % 10000) / 10000 * 0.8,
  lat: 30.9 + ((k * 6271) % 10000) / 10000 * 0.6,
}));
const spatialIdx = createSpatialIndex(anchors);
for (let w = 0; w < 30; w++) {
  spatialIdx.findNearby({ lng: 121.4737, lat: 31.2304, radiusM: 500, city: "上海市" });
}
const spatialTimes = [];
for (let r = 0; r < 500; r++) {
  const lng = 121.2 + (r % 50) * 0.01;
  const lat = 31.0 + Math.floor(r / 50) * 0.04;
  const t0 = performance.now();
  spatialIdx.findNearby({ lng, lat, radiusM: 500, city: "上海市" });
  spatialTimes.push(performance.now() - t0);
}

// 6. 本地 WGS-84 -> GCJ-02 耗时
const gcj0 = performance.now();
for (let r = 0; r < 20000; r++) wgs84ToGcj02(121.4737 + (r % 50) * 0.0001, 31.2304);
const gcjUs = Number((((performance.now() - gcj0) * 1000) / 20000).toFixed(3));

// 7. 首屏关键载荷 gzip 体积
const appCss = fs.readFileSync(path.join(ROOT, "src/app/app.css"));
const pickerCss = fs.readFileSync(path.join(ROOT, "src/app/location-picker.css"));
const payload = {
  indexHtmlGzipKB: Number((zlib.gzipSync(Buffer.from(html)).length / 1024).toFixed(1)),
  appCssGzipKB: Number((zlib.gzipSync(appCss).length / 1024).toFixed(1)),
  pickerCssGzipKB: Number((zlib.gzipSync(pickerCss).length / 1024).toFixed(1)),
};

const report = {
  corpus: { records: corpus.length, groups: entries.length, coldIdxSize: coldIdx.size },
  fuzzyMicroMs: { buildColdMs, buildWarmMs, ...stats(searchTimes) },
  spatialMicroMs_withCity: stats(spatialTimes),
  wgs84ToGcj02Us: gcjUs,
  payload,
  accuracy2400: accuracySummary,
  pinyinTable: { checked: pinyinTableChecked, mismatches: pinyinTableMismatch },
  edgeCases: { zzzzFalseHits, dijingHits },
};

console.log(JSON.stringify(report, null, 2));

if (GATE) {
  const errors = [];
  if (report.fuzzyMicroMs.p99 > 2.0) errors.push(`fuzzy p99 ${report.fuzzyMicroMs.p99}ms > 2.0ms`);
  if (report.spatialMicroMs_withCity.p99 > 0.5) errors.push(`spatial p99 ${report.spatialMicroMs_withCity.p99}ms > 0.5ms`);
  if (report.edgeCases.zzzzFalseHits > 0) errors.push(`zzzz 误命中 ${report.edgeCases.zzzzFalseHits} 条 > 0`);
  if (report.edgeCases.dijingHits === 0) errors.push("狄泾花园（同音错字）仍未召回");
  if (report.accuracy2400.dropMid.emptyPct >= 1.0) errors.push(`dropMid 空结果率 ${report.accuracy2400.dropMid.emptyPct}% >= 1.0%`);
  if (report.accuracy2400.pinyinFull.top1Pct < 98.5) errors.push(`pinyinFull top1 ${report.accuracy2400.pinyinFull.top1Pct}% < 98.5%`);
  if (report.pinyinTable.mismatches > 0) errors.push(`运行时拼音表与 pinyin-source 不一致 ${report.pinyinTable.mismatches}/${report.pinyinTable.checked} 个名字`);
  if (report.payload.appCssGzipKB > 30) errors.push(`app.css gzip ${report.payload.appCssGzipKB}KB > 30KB（base64 大图未外置）`);

  if (errors.length > 0) {
    console.error("✗ 性能/准确率门禁未通过：\n  - " + errors.join("\n  - "));
    process.exit(1);
  }
  console.log("✓ 所有性能、准确率与首屏载荷门禁全部通过");
}
