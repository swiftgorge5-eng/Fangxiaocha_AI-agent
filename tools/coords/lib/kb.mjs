/**
 * 知识库读取：直接复用仓库里的 TS 解析器（Node 24 原生支持类型剥离），
 * 不写第二份解析实现——否则两套规则一定会漂移。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseHistoricalLibrary } from "../../../src/evidence/parser.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../../..");
export const LIBRARY_PATH = path.join(ROOT, "RAG", "小区历史问题.md");
export const WORK_DIR = path.join(ROOT, "tools", "coords", ".work");
export const CACHE_DIR = path.join(ROOT, "tools", "coords", ".cache");
export const ARTIFACT_PATH = path.join(ROOT, "data", "community-coords.json");

export function loadRecords() {
  return parseHistoricalLibrary(fs.readFileSync(LIBRARY_PATH, "utf8"));
}

/**
 * 一条记录的补齐策略瀑布（按顺序试，命中即停）。
 * 顺序有讲究：结构化地址最准 → 记录自带地址 → POI 关键字 → 联合项目成员 → 别名。
 */
export function queryCandidates(meta) {
  const city = meta.city;
  const district = meta.district ?? "";
  const out = [];
  const isAddressPoint = /(点位|门口|附近)$/u.test(meta.entity_name ?? "");

  if (meta.address && isAddressPoint) {
    out.push({
      strategy: "geocode-address",
      kind: "address",
      label: meta.entity_name,
      request: { type: "geocode", address: `${city}${district}${meta.address}`, city },
    });
  }

  out.push({
    strategy: "geocode-structured",
    kind: isAddressPoint ? "address" : "entity",
    label: meta.entity_name,
    request: { type: "geocode", address: `${city}${district}${meta.entity_name}`, city },
  });

  if (meta.address && !isAddressPoint) {
    out.push({
      strategy: "geocode-address",
      kind: "entity",
      label: meta.entity_name,
      request: { type: "geocode", address: `${city}${district}${meta.address}`, city },
    });
  }

  out.push({
    strategy: "poi-text",
    kind: "entity",
    label: meta.entity_name,
    request: { type: "place-text", keywords: meta.entity_name, city },
  });

  for (const member of meta.entity_members ?? []) {
    out.push({
      strategy: "member-fanout",
      kind: "member",
      label: member,
      request: { type: "place-text", keywords: member, city },
    });
  }

  for (const alias of meta.entity_aliases ?? []) {
    out.push({
      strategy: "alias-retry",
      kind: "entity",
      label: alias,
      request: { type: "place-text", keywords: alias, city },
    });
  }

  return out;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function normalizeName(value) {
  return String(value ?? "").normalize("NFKC").replace(/[\s\u3000（）()]/gu, "").trim();
}

export function normalizeDistrict(value) {
  return String(value ?? "").normalize("NFKC").replace(/[\s\u3000]/gu, "").replace(/区$/u, "");
}
