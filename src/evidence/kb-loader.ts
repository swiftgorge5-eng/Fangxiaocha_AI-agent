/**
 * 外置知识库加载器：manifest → corpus/search-index → IndexedDB 缓存。
 *
 * 设计：
 * - manifest 很小，每次启动都取（用于版本/缓存键）；
 * - corpus 按 sha256 缓存，第二次打开直接走 IndexedDB，不再下载；
 * - 不依赖第三方库；Node 测试通过注入 fetchImpl/cache 运行。
 */

export interface KbManifest {
  schema: string;
  source: string;
  sourceSha256: string;
  counts: { records: number; communities: number; districts: number; chunks: number };
  coverage: { alias: number; address: number; coords: number };
  searchIndex: { path: string; bytes: number; gzipBytes: number; sha256: string };
  corpus: { path: string; bytes: number; gzipBytes: number; sha256: string; records: number };
  districts: Array<{ city: string; district: string; records: number; communities: number; chunks: string[] }>;
  chunks: Array<{
    path: string;
    district: string;
    bytes: number;
    gzipBytes: number;
    sha256: string;
    records: number;
    communities: number;
  }>;
}

export interface KbRecord {
  id: string;
  entity_name?: string;
  city?: string;
  district?: string;
  [key: string]: unknown;
}

export interface KbCommunity {
  id: string;
  name: string;
  city?: string;
  district: string;
  addresses?: string[];
  address?: string;
  aliases?: string[];
  recordCount: number;
  recordIds?: string[];
  members?: string[];
  joint?: boolean;
  chunk?: string | null;
}

export interface KbCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export interface KbLoadOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  cache?: KbCache;
}

export interface KbCorpusResult {
  manifest: KbManifest;
  records: KbRecord[];
  fromCache: boolean;
}

export interface KbSearchIndexResult {
  manifest: KbManifest;
  communities: KbCommunity[];
  fromCache: boolean;
}

const DB_NAME = "fangxiaocha-kb";
const STORE_NAME = "kv";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 打开失败"));
  });
}

function noopCache(): KbCache {
  return {
    async get() {
      return null;
    },
    async set() {
      /* 无缓存环境（隐私模式/测试）直接跳过 */
    },
  };
}

export function createIndexedDbCache(): KbCache {
  if (typeof indexedDB === "undefined") return noopCache();
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => {
    dbPromise ??= openDb();
    return dbPromise;
  };
  return {
    async get(key) {
      try {
        const database = await db();
        return await new Promise<string | null>((resolve, reject) => {
          const tx = database.transaction(STORE_NAME, "readonly");
          const request = tx.objectStore(STORE_NAME).get(key);
          request.onsuccess = () => resolve(typeof request.result === "string" ? request.result : null);
          request.onerror = () => reject(request.error ?? new Error("IndexedDB 读取失败"));
        });
      } catch {
        return null;
      }
    },
    async set(key, value) {
      try {
        const database = await db();
        await new Promise<void>((resolve, reject) => {
          const tx = database.transaction(STORE_NAME, "readwrite");
          tx.objectStore(STORE_NAME).put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error("IndexedDB 写入失败"));
        });
      } catch {
        /* 隐私模式/配额不足：降级为不缓存 */
      }
    },
  };
}

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch {
  const candidate = fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!candidate) throw new Error("当前环境没有 fetch，无法加载知识库");
  return candidate;
}

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/u, "")}/${path.replace(/^\/+/u, "")}`;
}

async function fetchText(url: string, fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`知识库请求失败：${url} (${response.status})`);
  return response.text();
}

async function fetchManifest(baseUrl: string, fetchImpl: typeof fetch): Promise<KbManifest> {
  const text = await fetchText(endpoint(baseUrl, "manifest.json"), fetchImpl);
  const manifest = JSON.parse(text) as KbManifest;
  if (!manifest?.corpus?.path || !manifest.corpus.sha256) throw new Error("知识库 manifest 缺少 corpus 指针");
  return manifest;
}

export async function loadKbCorpus(options: KbLoadOptions = {}): Promise<KbCorpusResult> {
  const baseUrl = options.baseUrl ?? "./kb";
  const fetchImpl = resolveFetch(options.fetchImpl);
  const cache = options.cache ?? createIndexedDbCache();
  const manifest = await fetchManifest(baseUrl, fetchImpl);
  const key = `corpus:${manifest.corpus.sha256}`;
  const cached = await cache.get(key);
  if (cached) return { manifest, records: JSON.parse(cached) as KbRecord[], fromCache: true };
  const text = await fetchText(endpoint(baseUrl, manifest.corpus.path), fetchImpl);
  const records = JSON.parse(text) as KbRecord[];
  if (!Array.isArray(records) || records.length === 0) throw new Error("知识库 corpus 为空");
  await cache.set(key, text);
  return { manifest, records, fromCache: false };
}

export async function loadKbSearchIndex(options: KbLoadOptions = {}): Promise<KbSearchIndexResult> {
  const baseUrl = options.baseUrl ?? "./kb";
  const fetchImpl = resolveFetch(options.fetchImpl);
  const cache = options.cache ?? createIndexedDbCache();
  const manifest = await fetchManifest(baseUrl, fetchImpl);
  const key = `search:${manifest.searchIndex.sha256}`;
  const cached = await cache.get(key);
  if (cached) {
    const payload = JSON.parse(cached) as { communities?: KbCommunity[] };
    if (!Array.isArray(payload.communities)) throw new Error("知识库 search-index 缓存格式错误");
    return { manifest, communities: payload.communities, fromCache: true };
  }
  const text = await fetchText(endpoint(baseUrl, manifest.searchIndex.path), fetchImpl);
  const payload = JSON.parse(text) as { communities?: KbCommunity[] };
  if (!Array.isArray(payload.communities)) throw new Error("知识库 search-index 格式错误");
  await cache.set(key, text);
  return { manifest, communities: payload.communities, fromCache: false };
}
