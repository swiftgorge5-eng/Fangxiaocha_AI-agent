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
  /** 单次请求超时（毫秒），默认 20 秒 */
  timeoutMs?: number;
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

const FETCH_TIMEOUT_MS = 20_000;

/**
 * manifest 里的相对路径只能指向 baseUrl 之内：拒绝 ..、绝对路径、带协议的地址、查询串，
 * 以及 %2e%2e / %2f 这类编码后的路径穿越（浏览器 URL 解析会把它还原成 ..）。
 */
function assertSafeRelativePath(path: unknown, label: string): string {
  let decoded = typeof path === "string" ? path : "";
  let stable = false;
  for (let round = 0; round < 8; round++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      throw new Error(`知识库 manifest 的 ${label} 路径不安全`);
    }
    if (next === decoded) {
      stable = true;
      break;
    }
    decoded = next;
  }
  if (
    !stable ||
    !decoded ||
    decoded.includes("..") ||
    decoded.includes("%") ||
    decoded.includes("\\") ||
    decoded.includes("?") ||
    decoded.includes("#") ||
    /[\u0000-\u001f\u007f]/u.test(decoded) ||
    decoded.startsWith("/") ||
    decoded.startsWith("\\") ||
    /^[a-z][a-z0-9+.-]*:/iu.test(decoded)
  ) {
    throw new Error(`知识库 manifest 的 ${label} 路径不安全`);
  }
  return path as string;
}

async function fetchText(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
  cacheMode: RequestCache = "force-cache",
): Promise<string> {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(url, { cache: cacheMode, ...(controller ? { signal: controller.signal } : {}) });
    if (!response.ok) throw new Error(`知识库请求失败：${url} (${response.status})`);
    return await response.text();
  } catch (error) {
    if (controller?.signal.aborted) throw new Error(`知识库请求超时：${url}`);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 64 位十六进制才校验（测试夹具里的占位值跳过）；不一致必须当作损坏，不能放进缓存或界面。 */
async function verifySha256(text: string, expected: unknown, label: string): Promise<void> {
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/iu.test(expected)) return;
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) return;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  const actual = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual !== expected.toLowerCase()) throw new Error(`知识库 ${label} 校验失败（sha256 不一致）`);
}

async function fetchManifest(baseUrl: string, fetchImpl: typeof fetch, timeoutMs?: number): Promise<KbManifest> {
  // manifest 是“版本指针”，必须每次向服务端确认（no-cache 允许 304）；不能用 force-cache 锁死旧版本。
  const text = await fetchText(endpoint(baseUrl, "manifest.json"), fetchImpl, timeoutMs, "no-cache");
  const manifest = JSON.parse(text) as KbManifest;
  if (!manifest?.corpus?.path || !manifest.corpus.sha256) throw new Error("知识库 manifest 缺少 corpus 指针");
  assertSafeRelativePath(manifest.corpus.path, "corpus");
  if (manifest.searchIndex?.path) assertSafeRelativePath(manifest.searchIndex.path, "searchIndex");
  return manifest;
}

/** 同一 baseUrl 的并发加载共用一个在途 Promise；失败不缓存，允许重试。注入 fetchImpl（测试）时不共享。 */
const inflight = new Map<string, Promise<unknown>>();
function shared<T>(options: KbLoadOptions, kind: string, run: () => Promise<T>): Promise<T> {
  if (options.fetchImpl) return run();
  const key = `${options.baseUrl ?? "./kb"}|${kind}`;
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = run().finally(() => {
    if (inflight.get(key) === promise) inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
}

function parseCached<T>(cached: string | null, accept: (value: unknown) => value is T): T | null {
  if (!cached) return null;
  try {
    const value: unknown = JSON.parse(cached);
    return accept(value) ? value : null;
  } catch {
    return null; // 缓存损坏：当作未命中，回源重新下载
  }
}

/** 缓存命中也要对 sha256：IndexedDB 可被改坏/篡改，校验失败时丢弃并回源，而不是直接展示。 */
async function cacheIntact(text: string, expected: unknown): Promise<boolean> {
  try {
    await verifySha256(text, expected, "缓存");
    return true;
  } catch {
    return false;
  }
}

export function loadKbCorpus(options: KbLoadOptions = {}): Promise<KbCorpusResult> {
  return shared(options, "corpus", async () => {
    const baseUrl = options.baseUrl ?? "./kb";
    const fetchImpl = resolveFetch(options.fetchImpl);
    const cache = options.cache ?? createIndexedDbCache();
    const manifest = await fetchManifest(baseUrl, fetchImpl, options.timeoutMs);
    const key = `corpus:${manifest.corpus.sha256}`;
    const cachedText = await cache.get(key);
    const cachedRecords = parseCached(cachedText, (v): v is KbRecord[] => Array.isArray(v) && v.length > 0);
    if (cachedRecords && cachedText !== null && (await cacheIntact(cachedText, manifest.corpus.sha256))) {
      return { manifest, records: cachedRecords, fromCache: true };
    }
    const text = await fetchText(endpoint(baseUrl, manifest.corpus.path), fetchImpl, options.timeoutMs);
    await verifySha256(text, manifest.corpus.sha256, "corpus");
    const records = JSON.parse(text) as KbRecord[];
    if (!Array.isArray(records) || records.length === 0) throw new Error("知识库 corpus 为空");
    await cache.set(key, text);
    return { manifest, records, fromCache: false };
  });
}

type SearchPayload = { communities: KbCommunity[] };
const isSearchPayload = (v: unknown): v is SearchPayload =>
  Boolean(v) && typeof v === "object" && Array.isArray((v as SearchPayload).communities);

export function loadKbSearchIndex(options: KbLoadOptions = {}): Promise<KbSearchIndexResult> {
  return shared(options, "search", async () => {
    const baseUrl = options.baseUrl ?? "./kb";
    const fetchImpl = resolveFetch(options.fetchImpl);
    const cache = options.cache ?? createIndexedDbCache();
    const manifest = await fetchManifest(baseUrl, fetchImpl, options.timeoutMs);
    if (!manifest.searchIndex?.path || !manifest.searchIndex.sha256) {
      throw new Error("知识库 manifest 缺少 searchIndex 指针");
    }
    const key = `search:${manifest.searchIndex.sha256}`;
    const cachedText = await cache.get(key);
    const cachedPayload = parseCached(cachedText, isSearchPayload);
    if (cachedPayload && cachedText !== null && (await cacheIntact(cachedText, manifest.searchIndex.sha256))) {
      return { manifest, communities: cachedPayload.communities, fromCache: true };
    }
    const text = await fetchText(endpoint(baseUrl, manifest.searchIndex.path), fetchImpl, options.timeoutMs);
    await verifySha256(text, manifest.searchIndex.sha256, "search-index");
    const payload = JSON.parse(text) as { communities?: KbCommunity[] };
    if (!Array.isArray(payload.communities)) throw new Error("知识库 search-index 格式错误");
    await cache.set(key, text);
    return { manifest, communities: payload.communities, fromCache: false };
  });
}
