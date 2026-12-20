/**
 * 30 条真实小区名：旧“点位记录” vs 新“社区聚合”检索对比。
 * 只做离线统计，不修改运行时数据。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHistoricalLibrary } from "../src/evidence/parser.ts";
import { searchCommunities } from "../src/evidence/fuzzy-search.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const RAG = join(ROOT, "RAG", "小区历史问题.md");
const COMMUNITIES = join(ROOT, "data", "kb-communities.json");
const OUT = join(ROOT, "data", "kb-search-quality.md");

const normalize = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/[（(][^）)]*[）)]/gu, "")
    .replace(/[·・]/gu, "");

const records = parseHistoricalLibrary(readFileSync(RAG, "utf8"));
const communities = JSON.parse(readFileSync(COMMUNITIES, "utf8")).communities;

const oldEntries = records.map((record) => ({
  id: record.metadata.id,
  name: record.metadata.entity_name,
  city: record.metadata.city,
  district: record.metadata.district,
  address: record.metadata.address ?? undefined,
  aliases: record.metadata.entity_aliases,
  members: record.metadata.entity_members,
}));
const newEntries = communities.map((community) => ({
  id: community.id,
  name: community.name,
  city: community.city,
  district: community.district,
  address: community.addresses?.[0],
  aliases: community.aliases,
  members: community.members,
}));

const queries = [
  "孙桥联建小区", "香楠小区", "川杨新苑二期", "中芯国际", "2022年精品小区住宅修缮工程",
  "2024年精品小区住宅修缮工程", "淞南五村", "贝越佳园", "川杨新苑一期", "东门路500弄",
  "供销三村", "横沔江路256弄", "文化馨苑", "浦东新区兰庭苑", "通河一村",
  "工农新村", "宁龙花园", "马赛花苑", "威宁花园", "长宁88",
  "圣约翰名邸", "华山花园小区", "兆丰一期及二期", "天申大厦", "城东大楼",
  "远东一村", "靖海桥大楼", "城南路154弄", "潍坊一村", "虹口区丰镇路55弄小区",
];

const rows = [];
let oldTotal = 0;
let newTotal = 0;
let oldUniqueTotal = 0;
let newDuplicateTotal = 0;
for (const query of queries) {
  const oldHits = searchCommunities(oldEntries, query, { city: "上海市", limit: 50 });
  const newHits = searchCommunities(newEntries, query, { city: "上海市", limit: 50 });
  const oldUnique = new Set(oldHits.map((hit) => normalize(hit.entry.name))).size;
  const newUnique = new Set(newHits.map((hit) => hit.entry.id)).size;
  oldTotal += oldHits.length;
  newTotal += newHits.length;
  oldUniqueTotal += oldUnique;
  newDuplicateTotal += newHits.length - newUnique;
  rows.push({
    query,
    oldCards: oldHits.length,
    oldUnique,
    oldDuplicates: oldHits.length - oldUnique,
    newCards: newUnique,
    newDuplicates: newHits.length - newUnique,
  });
}

const markdown = [
  "# 知识库搜索质量对比（30 条真实小区名）",
  "",
  "| 查询 | 旧：点位卡 | 旧：去重后名称 | 旧：重复卡 | 新：社区卡 | 新：重复卡 |",
  "| :--- | ---: | ---: | ---: | ---: | ---: |",
  ...rows.map((row) => `| ${row.query} | ${row.oldCards} | ${row.oldUnique} | ${row.oldDuplicates} | ${row.newCards} | ${row.newDuplicates} |`),
  "",
  "## 汇总",
  "",
  `- 旧点位卡合计：${oldTotal}`,
  `- 旧按名称去重后合计：${oldUniqueTotal}`,
  `- 旧重复卡合计：${oldTotal - oldUniqueTotal}`,
  `- 新社区卡合计：${newTotal}`,
  `- 新重复卡合计：${newDuplicateTotal}`,
  `- 社区数：${communities.length}；记录数：${records.length}`,
  "",
  "> 口径：旧=按 entity_name+address 的点位记录；新=按规范名+区聚合的社区。新社区卡可能因别名扩展而召回更多不同社区，但同一社区不会重复出卡。只统计名称检索命中，不含 500m 空间召回。",
  "",
].join("\n");

writeFileSync(OUT, markdown, "utf8");
console.log(JSON.stringify({
  queries: queries.length,
  oldTotal,
  oldUniqueTotal,
  oldDuplicates: oldTotal - oldUniqueTotal,
  newTotal,
  newDuplicates: newDuplicateTotal,
}, null, 2));
