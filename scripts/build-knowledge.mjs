/**
 * 从 RAG/小区历史问题.md 生成外置知识库：
 *   public/kb/manifest.json
 *   public/kb/search-index.json
 *   public/kb/chunks/*.json
 *   data/kb-communities.json
 *   data/kb-quality.md
 *
 * 设计原则：
 * - RAG 原文是唯一事实源；本脚本只派生索引，不修改原文。
 * - 输出幂等：不含时间戳，键顺序固定；同一输入两次构建字节一致。
 * - 不按区硬切：先按“社区”聚合，再把社区整体装箱进 chunk，保证一个社区不会被拆到两个文件。
 * - 搜索索引只放名称/别名/区/地址/记录数，不放全文；全文按需拉 chunk。
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { parseHistoricalLibrary } from "../src/evidence/parser.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const DEFAULT_RAG = join(ROOT, "RAG", "小区历史问题.md");
const DEFAULT_OUT = join(ROOT, "public", "kb");
const DEFAULT_DATA = join(ROOT, "data");
const CHUNK_BUDGET_BYTES = 150 * 1024;
const SEARCH_INDEX_BUDGET_GZIP = 80 * 1024;

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/[（(][^）)]*[）)]/gu, "")
    .replace(/[·・]/gu, "")
    .trim();
}

/**
 * 同名不同地址必须能分开：只保留街道/弄级别的地址指纹。
 * 括号里的楼栋号、房号会被去掉；括号里的“西块/东块/二期”等阶段词保留。
 */
export function normalizeAddressKey(value) {
  let text = String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/[·・]/gu, "");
  text = text.replace(/[（(]([^）)]*)[）)]/gu, (match, inner) =>
    /[\d号弄栋室楼层]/u.test(inner) ? "" : match);
  const lane = /^(.{0,40}?弄)/u.exec(text);
  if (lane) return lane[1];
  const road = /^(.{0,40}?(?:路|街|道|巷|公路|大道|村|镇))/u.exec(text);
  if (road) return road[1];
  return text;
}

function parentheticals(value) {
  const out = [];
  for (const match of String(value ?? "").matchAll(/[（(]([^）)]*)[）)]/gu)) {
    const text = match[1].trim();
    if (text) out.push(text);
  }
  return out;
}

function looksLikeAddress(text) {
  return /(弄|号|路|街|巷|室|栋|幢|座|层|楼|期|区)/u.test(text);
}

function extractAddressCandidates(text) {
  const value = String(text ?? "");
  const found = new Set();
  const add = (item) => {
    const trimmed = String(item ?? "").trim();
    if (trimmed.length >= 2 && trimmed.length <= 60 && /(弄|号|路|街|道|巷)/u.test(trimmed)) found.add(trimmed);
  };
  for (const match of value.matchAll(/[（(]([^）)]{2,40})[）)]/gu)) add(match[1]);
  for (const match of value.matchAll(/(?:地址|位于|坐落于)[：:\s]*([^；;。]{2,40})/gu)) add(match[1]);
  for (const match of value.matchAll(/([\u4e00-\u9fa5A-Za-z0-9]{2,24}(?:路|街|道|巷)[^；;，,。]{0,24}(?:\d+弄|\d+号|\d+-\d+号)?)/gu)) {
    add(match[1]);
  }
  return [...found];
}

const GENERIC_SUFFIX_RE = /(小区|花园|花苑|新苑|家园|佳苑|雅苑|豪庭|豪园|公寓|大厦|大楼|新村|山庄|别墅|广场|中心|名邸|公馆|苑|园)$/u;
const PHASE_SUFFIX_RE = /(?:[0-9一二三四五六七八九十百零]+期)$/u;

function deriveAliases(name) {
  const aliases = new Set();
  const add = (value) => {
    const text = String(value ?? "").trim();
    if (text.length >= 2 && text !== name) aliases.add(text);
  };
  const withoutPhase = name.replace(PHASE_SUFFIX_RE, "");
  if (withoutPhase !== name) add(withoutPhase);
  const withoutSuffix = withoutPhase.replace(GENERIC_SUFFIX_RE, "");
  if (withoutSuffix !== withoutPhase) add(withoutSuffix);
  return [...aliases];
}

function addUnique(list, value) {
  const text = String(value ?? "").trim();
  if (text && !list.includes(text)) list.push(text);
}

function cleanAddress(value) {
  return String(value ?? "")
    .replace(/^(?:原表地址|地址)[：:\s]*/u, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function mergeRecordIntoCommunity(community, record) {
  community.recordIds.push(record.id);
  for (const tag of record.tags ?? []) community.tags.add(tag);
  for (const member of record.entity_members ?? []) {
    const value = String(member ?? "").trim();
    if (value) community.members.add(value);
  }
  const rawName = String(record.entity_name ?? "").trim();
  if (rawName && rawName !== community.name) addUnique(community.aliases, rawName);
  for (const alias of record.entity_aliases ?? []) addUnique(community.aliases, alias);
  for (const extra of parentheticals(rawName)) {
    if (looksLikeAddress(extra)) addUnique(community.addresses, cleanAddress(extra));
    else addUnique(community.aliases, extra);
    if (/期/u.test(extra)) community.phase = extra;
  }
  if (record.address) addUnique(community.addresses, cleanAddress(record.address));
  for (const candidate of extractAddressCandidates(record.affected_scope)) addUnique(community.addresses, cleanAddress(candidate));
  for (const alias of deriveAliases(community.name)) addUnique(community.aliases, alias);
  for (const alias of deriveAliases(rawName)) addUnique(community.aliases, alias);
  community.aliases = community.aliases.filter((item) => item !== community.name);
}

function sectionText(block, heading) {
  const prefix = `### ${heading}`;
  const index = block.indexOf(prefix + "\n");
  if (index < 0) return "";
  const start = index + prefix.length + 1;
  const next = block.indexOf("\n### ", start);
  return block.slice(start, next < 0 ? undefined : next).trim();
}

function sectionParagraphs(block, heading) {
  const text = sectionText(block, heading);
  if (!text) return [];
  return text
    .split(/\n{2,}/u)
    .map((item) => item.replace(/^[-*]\s*/u, "").replace(/^>\s*/u, "").trim())
    .filter(Boolean);
}

function flattenRecord(record) {
  const block = record.text;
  const metadata = record.metadata;
  const issueSummary = sectionText(block, "历史问题概括（整理者归纳）") || record.overview;
  const affectedScope = sectionText(block, "涉及范围") || record.affectedScope;
  const handling = sectionText(block, "当时处理进展") || record.handling;
  const limitations = sectionText(block, "使用限制") || record.limitations;
  const officialFindings = sectionParagraphs(block, "发布材料实际记载或回应（整理者归纳）");
  const quotes = sectionParagraphs(block, "原文短引文");
  const reportedClaims = sectionParagraphs(block, "当事人或代表反映（不等同于已证实事实）");
  const sourceSection = sectionText(block, "来源");
  return {
    ...metadata,
    issue_summary: issueSummary,
    affected_scope: affectedScope,
    handling_progress: handling,
    limitations,
    official_findings: officialFindings,
    quotes,
    reported_claims: reportedClaims,
    source_title: metadata.source_title ?? sourceSection,
  };
}

function communityFor(record, id) {
  const rawName = record.entity_name;
  const name = normalizeName(rawName) || String(rawName).trim();
  return {
    id,
    name,
    city: record.city,
    district: record.district,
    addresses: [],
    aliases: [],
    phase: "",
    recordIds: [],
    members: new Set(),
    tags: new Set(),
  };
}

function jsonStable(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function byteSize(text) {
  return Buffer.byteLength(text, "utf8");
}

function slugDistrict(district, index) {
  return `d${String(index + 1).padStart(2, "0")}`;
}

export function buildKnowledge({
  ragPath = DEFAULT_RAG,
  outDir = DEFAULT_OUT,
  dataDir = DEFAULT_DATA,
} = {}) {
  if (!existsSync(ragPath)) throw new Error(`RAG source not found: ${ragPath}`);
  const markdown = readFileSync(ragPath, "utf8").replace(/^\uFEFF/u, "");
  const parsed = parseHistoricalLibrary(markdown);
  const records = parsed.map(flattenRecord);

  const byName = new Map();
  for (const record of records) {
    const baseKey = [record.city, record.district, normalizeName(record.entity_name)].join("|");
    if (!byName.has(baseKey)) byName.set(baseKey, []);
    byName.get(baseKey).push(record);
  }

  const communities = new Map();
  for (const [baseKey, bucketRecords] of byName) {
    const byAddress = new Map();
    for (const record of bucketRecords) {
      const addressKey = normalizeAddressKey(record.address);
      if (!byAddress.has(addressKey)) byAddress.set(addressKey, []);
      byAddress.get(addressKey).push(record);
    }
    const addressKeys = [...byAddress.keys()].filter(Boolean);
    const groups = [];
    if (addressKeys.length <= 1) {
      // 只有一个地址（或全都没地址）时，同名的无地址记录并入该社区。
      groups.push([addressKeys[0] ?? "", bucketRecords]);
    } else {
      // 同名多地址：每个地址独立成社区，绝不把 A 的记录并进 B。
      for (const [addressKey, recordsAtAddress] of byAddress) {
        if (addressKey) groups.push([addressKey, recordsAtAddress]);
      }
      const unknown = byAddress.get("") ?? [];
      if (unknown.length) groups.push(["", unknown]);
    }
    for (const [addressKey, recordsAtAddress] of groups) {
      const key = `${baseKey}|${addressKey}`;
      const id = `c_${sha256(key).slice(0, 12)}`;
      const community = communityFor(recordsAtAddress[0], id);
      for (const record of recordsAtAddress) mergeRecordIntoCommunity(community, record);
      communities.set(key, community);
    }
  }

  const communityList = [...communities.values()].sort((a, b) =>
    [a.city, a.district, a.name, a.addresses[0] ?? ""].join("|")
      .localeCompare([b.city, b.district, b.name, b.addresses[0] ?? ""].join("|"), "zh-CN"),
  );

  const recordById = new Map(records.map((record) => [record.id, record]));
  const recordCommunity = new Map();
  for (const community of communityList) {
    for (const id of community.recordIds) recordCommunity.set(id, community);
  }
  for (const [id, community] of recordCommunity) {
    const record = recordById.get(id);
    if (record) record.communityId = community.id;
  }
  const coords = existsSync(join(dataDir, "community-coords.json"))
    ? JSON.parse(readFileSync(join(dataDir, "community-coords.json"), "utf8"))
    : null;
  const coordsRecords = coords?.records ?? {};

  // 按社区装箱，保证同一社区不被拆到两个 chunk。
  const groupsByDistrict = new Map();
  for (const community of communityList) {
    const key = `${community.city}|${community.district}`;
    if (!groupsByDistrict.has(key)) groupsByDistrict.set(key, []);
    groupsByDistrict.get(key).push(community);
  }

  const chunks = [];
  const districtStats = new Map();
  const districtIndex = new Map();
  for (const [districtKey, districtCommunities] of groupsByDistrict) {
    const [city, district] = districtKey.split("|");
    if (!districtIndex.has(districtKey)) districtIndex.set(districtKey, districtIndex.size);
    const slug = slugDistrict(district, districtIndex.get(districtKey));
    let part = 0;
    let current = [];
    let currentBytes = 0;
    const flush = () => {
      if (!current.length) return;
      part += 1;
      const fileName = `shanghai-${slug}-${part}.json`;
      const payload = {
        schema: "fangxiaocha-kb-chunk/v1",
        city,
        district,
        records: current,
      };
      const text = jsonStable(payload);
      const bytes = byteSize(text);
      if (bytes > 200 * 1024) {
        throw new Error(`chunk ${fileName} is ${bytes} bytes > 204800`);
      }
      const filePath = join(outDir, "chunks", fileName);
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, text, "utf8");
      const chunk = {
        path: `chunks/${fileName}`,
        district,
        bytes,
        gzipBytes: gzipSync(Buffer.from(text)).length,
        sha256: sha256(text),
        records: current.length,
        communities: new Set(current.map((record) => recordCommunity.get(record.id)?.id).filter(Boolean)).size,
      };
      chunks.push(chunk);
      for (const record of current) {
        const community = recordCommunity.get(record.id);
        if (community) community.chunk = chunk.path;
      }
      const stats = districtStats.get(districtKey) ?? { records: 0, communities: 0, chunks: [] };
      stats.records += current.length;
      stats.communities += chunk.communities;
      stats.chunks.push(chunk.path);
      districtStats.set(districtKey, stats);
      current = [];
      currentBytes = 0;
    };
    for (const community of districtCommunities) {
      const groupRecords = community.recordIds.map((id) => recordById.get(id)).filter(Boolean);
      const groupBytes = byteSize(JSON.stringify(groupRecords));
      if (current.length && currentBytes + groupBytes > CHUNK_BUDGET_BYTES) flush();
      current.push(...groupRecords);
      currentBytes += groupBytes;
    }
    flush();
  }

  // 社区记录数、chunk 指针、标签。
  const communityPayload = communityList.map((community) => ({
    id: community.id,
    name: community.name,
    city: community.city,
    district: community.district,
    addresses: community.addresses.sort(),
    aliases: community.aliases.sort(),
    phase: community.phase,
    recordIds: community.recordIds.sort(),
    recordCount: community.recordIds.length,
    members: [...community.members].sort(),
    joint: community.members.size > 0,
    tags: [...community.tags].sort(),
    chunk: community.chunk ?? null,
  }));

  const nameCounts = new Map();
  for (const community of communityPayload) {
    const key = `${community.city}|${community.district}|${community.name}`;
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
  }
  const searchEntries = communityPayload.map((community) => {
    const duplicate = (nameCounts.get(`${community.city}|${community.district}|${community.name}`) ?? 0) > 1;
    return {
      id: community.id,
      name: community.name,
      district: community.district,
      aliases: community.aliases,
      ...(duplicate ? { address: community.addresses[0] ?? "" } : {}),
      recordCount: community.recordCount,
      members: community.members,
      joint: community.joint,
    };
  });
  const searchIndex = { schema: "fangxiaocha-kb-search/v1", communities: searchEntries };
  const searchText = jsonStable(searchIndex);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "search-index.json"), searchText, "utf8");
  const corpusText = JSON.stringify(records);
  const corpusMeta = {
    path: "corpus.json",
    bytes: byteSize(corpusText),
    gzipBytes: gzipSync(Buffer.from(corpusText)).length,
    sha256: sha256(corpusText),
    records: records.length,
  };
  writeFileSync(join(outDir, "corpus.json"), corpusText, "utf8");

  const aliasCovered = communityPayload.filter((item) => item.aliases.length > 0).length;  const addressCovered = communityPayload.filter((item) => item.addresses.length > 0).length;
  const coordCovered = communityPayload.filter((item) =>
    item.recordIds.some((id) => coordsRecords[id]?.status === "resolved"),
  ).length;
  const multiRecord = communityPayload.filter((item) => item.recordCount > 1);
  const sourceTypes = {};
  const years = {};
  for (const record of records) {
    sourceTypes[record.source_type ?? "?"] = (sourceTypes[record.source_type ?? "?"] ?? 0) + 1;
    const year = String(record.published_at ?? record.record_date ?? "").slice(0, 4);
    if (/^\d{4}$/u.test(year)) years[year] = (years[year] ?? 0) + 1;
  }

  const manifest = {
    schema: "fangxiaocha-kb-manifest/v1",
    source: relative(ROOT, ragPath).replace(/\\/gu, "/"),
    sourceSha256: sha256(markdown),
    city: "上海市",
    counts: {
      records: records.length,
      communities: communityPayload.length,
      districts: districtStats.size,
      chunks: chunks.length,
    },
    coverage: {
      alias: Number(((aliasCovered / communityPayload.length) * 100).toFixed(1)),
      address: Number(((addressCovered / communityPayload.length) * 100).toFixed(1)),
      coords: Number(((coordCovered / communityPayload.length) * 100).toFixed(1)),
    },
    searchIndex: {
      path: "search-index.json",
      bytes: byteSize(searchText),
      gzipBytes: gzipSync(Buffer.from(searchText)).length,
      sha256: sha256(searchText),
    },
    corpus: corpusMeta,
    districts: [...districtStats.entries()].map(([key, stats]) => {
      const [city, district] = key.split("|");
      return {
        city,
        district,
        records: stats.records,
        communities: stats.communities,
        chunks: stats.chunks,
      };
    }),
    chunks,
  };
  const manifestText = jsonStable(manifest);
  writeFileSync(join(outDir, "manifest.json"), manifestText, "utf8");
  mkdirSync(dataDir, { recursive: true });

  const communityText = jsonStable({ schema: "fangxiaocha-kb-communities/v1", communities: communityPayload });
  writeFileSync(join(dataDir, "kb-communities.json"), communityText, "utf8");

  const quality = [
    "# 知识库质量报告",
    "",
    `- 记录：${records.length}`,
    `- 社区：${communityPayload.length}`,
    `- 多记录社区：${multiRecord.length}；合并记录数：${records.length - communityPayload.length}`,
    `- 别名覆盖：${aliasCovered}/${communityPayload.length}（${manifest.coverage.alias}%）；多记录社区别名覆盖：${multiRecord.filter((item) => item.aliases.length > 0).length}/${multiRecord.length}`,
    `- 地址覆盖：${addressCovered}/${communityPayload.length}（${manifest.coverage.address}%）`,
    `- 坐标覆盖：${coordCovered}/${communityPayload.length}（${manifest.coverage.coords}%）`,
    `- 分片：${chunks.length}，最大 ${Math.max(...chunks.map((item) => item.bytes))} 字节`,
    `- manifest：${byteSize(manifestText)} 字节；search-index：${byteSize(searchText)} 字节 / gzip ${gzipSync(Buffer.from(searchText)).length} 字节`,
    `- corpus：${corpusMeta.bytes} 字节 / gzip ${corpusMeta.gzipBytes} 字节`,
    "",
    "## 多记录社区 Top 20",
    "",
    ...multiRecord
      .sort((a, b) => b.recordCount - a.recordCount)
      .slice(0, 20)
      .map((item) => `- ${item.name}（${item.district}）：${item.recordCount} 条；别名 ${item.aliases.length}；地址 ${item.addresses.length}`),
    "",
    "## 来源类型",
    "",
    ...Object.entries(sourceTypes).sort((a, b) => b[1] - a[1]).map(([key, count]) => `- ${key}：${count}`),
    "",
    "## 缺地址社区 Top 20",
    "",
    ...communityPayload
      .filter((item) => item.addresses.length === 0)
      .slice(0, 20)
      .map((item) => `- ${item.name}（${item.district}）：${item.recordCount} 条记录`),
    "",
    "## 缺坐标社区 Top 20",
    "",
    ...communityPayload
      .filter((item) => !item.recordIds.some((id) => coordsRecords[id]?.status === "resolved"))
      .slice(0, 20)
      .map((item) => `- ${item.name}（${item.district}）：${item.recordCount} 条记录`),
    "",
    "## 年份",
    "",
    ...Object.entries(years).sort((a, b) => a[0].localeCompare(b[0])).map(([key, count]) => `- ${key}：${count}`),
    "",
  ].join("\n");
  writeFileSync(join(dataDir, "kb-quality.md"), quality, "utf8");

  return { manifest, communities: communityPayload, chunks, quality };
}

function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const dataIndex = args.indexOf("--data");
  const ragIndex = args.indexOf("--rag");
  const outDir = outIndex >= 0 ? resolve(args[outIndex + 1]) : DEFAULT_OUT;
  const dataDir = dataIndex >= 0 ? resolve(args[dataIndex + 1]) : DEFAULT_DATA;
  const ragPath = ragIndex >= 0 ? resolve(args[ragIndex + 1]) : DEFAULT_RAG;
  const result = buildKnowledge({ ragPath, outDir, dataDir });
  console.log(JSON.stringify({
    records: result.manifest.counts.records,
    communities: result.manifest.counts.communities,
    chunks: result.manifest.counts.chunks,
    alias: result.manifest.coverage.alias,
    address: result.manifest.coverage.address,
    coords: result.manifest.coverage.coords,
    searchIndexGzip: result.manifest.searchIndex.gzipBytes,
  }, null, 2));
  if (result.manifest.searchIndex.gzipBytes > SEARCH_INDEX_BUDGET_GZIP) {
    console.error(`✖ search-index gzip ${result.manifest.searchIndex.gzipBytes} > ${SEARCH_INDEX_BUDGET_GZIP}`);
    process.exit(1);
  }
  const manifestGzip = gzipSync(Buffer.from(readFileSync(join(outDir, "manifest.json"), "utf8"))).length;
  if (manifestGzip > 30 * 1024) {
    console.error(`✖ manifest gzip ${manifestGzip} > 30720`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
