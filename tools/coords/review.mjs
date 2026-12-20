/**
 * 坐标人工复核清单生成器（只读，不改坐标产物）。
 *   node tools/coords/review.mjs                         → 写出 data/coords-review.md
 *   node tools/coords/review.mjs --allow-missing-resolved → 仅重建区县孤立点（需要显式确认）
 * 两类线索：
 *  1) 区县孤立点：最近 5 个 verified 锚点（3 公里内）没有一个与它同区；
 *  2) verified 但名称未直接命中：逆地理 AOI 与小区名/别名没有包含关系（靠周边 POI 或相似度确认）。
 *
 * 第二部分依赖本地 tools/coords/.work/resolved.json（已 gitignore）。缺少它时默认不写文件，
 * 避免把已提交清单静默截断；确认只要第一部分时再加 --allow-missing-resolved。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { haversineMeters } from "../../src/evidence/spatial.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_PATH = path.join(ROOT, "data/coords-review.md");
const coords = JSON.parse(fs.readFileSync(path.join(ROOT, "data/community-coords.json"), "utf8"));
const resolvedPath = path.join(ROOT, "tools/coords/.work/resolved.json");
const resolved = fs.existsSync(resolvedPath) ? JSON.parse(fs.readFileSync(resolvedPath, "utf8")) : null;
const allowMissingResolved = process.argv.includes("--allow-missing-resolved");
if (!resolved && !allowMissingResolved) {
  console.error("缺少 tools/coords/.work/resolved.json：无法重建「verified 但名称未直接命中」部分。");
  console.error(`为避免覆盖已有清单（${OUT_PATH}），本次不写入。`);
  console.error("如果只需要重建「区县孤立点」，请加 --allow-missing-resolved。");
  process.exit(2);
}

const verified = [];
for (const [id, rec] of Object.entries(coords.records)) {
  if (rec.status !== "resolved") continue;
  for (const a of rec.anchors) if (a.confidence === "verified") verified.push({ id, name: rec.name, district: rec.district, lng: a.lng, lat: a.lat });
}

const outliers = [];
for (const [id, rec] of Object.entries(coords.records)) {
  if (rec.status !== "resolved") continue;
  for (const a of rec.anchors) {
    const near = verified
      .filter((v) => v.id !== id && (v.lng !== a.lng || v.lat !== a.lat))
      .map((v) => ({ ...v, d: haversineMeters(a, v) }))
      .sort((x, y) => x.d - y.d)
      .slice(0, 5);
    if (near.length === 5 && near[2].d < 3000 && near.every((n) => n.district !== rec.district)) {
      outliers.push({ id, name: rec.name, district: rec.district, a, near: near.slice(0, 3) });
    }
  }
}

const clean = (s) => String(s ?? "").normalize("NFKC").replace(/[\s\u3000（）()·・]/gu, "");
const weak = [];
if (resolved) {
  for (const [id, rec] of Object.entries(coords.records)) {
    if (rec.status !== "resolved") continue;
    for (const a of rec.anchors) {
      if (a.confidence !== "verified") continue;
      const tried = (resolved.records[id]?.tried ?? []).find((t) => t.lng === a.lng && t.lat === a.lat && t.confidence === "verified");
      const aoi = clean(String(tried?.reason ?? "").replace(/^逆地理命中：/u, ""));
      const n = clean(rec.name);
      const ok = aoi && aoi !== "周边POI" && n.length >= 3 && aoi.length >= 3 && (n.includes(aoi) || aoi.includes(n));
      if (!ok) weak.push({ id, name: rec.name, district: rec.district, aoi: tried?.reason ?? "" });
    }
  }
}

const lines = [
  "# 坐标人工复核清单（自动生成，勿手改）", "",
  "> 来源：`node tools/coords/review.mjs`。这里只列“可疑线索”，不是结论：没有权威行政区边界数据时不擅自删坐标。", "",
  `## 1. 区县孤立点（${outliers.length}）`, "",
  "最近 5 个 verified 锚点（3 公里内）都不在同一个区。边界小区可能是正常的，请对照地图确认。", "",
  "| 记录 | 小区 | 标注区县 | 坐标 | 最近邻居 |", "|---|---|---|---|---|",
  ...outliers.map((o) => `| ${o.id} | ${o.name} | ${o.district} | ${o.a.lng},${o.a.lat} | ${o.near.map((n) => `${n.district}(${Math.round(n.d)}m ${n.name})`).join("；")} |`),
  "", `## 2. verified 但名称未直接命中（${resolved ? weak.length : "缺少 tools/coords/.work/resolved.json，未生成"}）`, "",
  ...(resolved ? ["| 记录 | 小区 | 区县 | 逆地理依据 |", "|---|---|---|---|", ...weak.map((w) => `| ${w.id} | ${w.name} | ${w.district} | ${w.aoi} |`)] : []),
  "",
];
fs.writeFileSync(OUT_PATH, lines.join("\n"), "utf8");
console.log(`outliers=${outliers.length} weakVerified=${weak.length}`);
