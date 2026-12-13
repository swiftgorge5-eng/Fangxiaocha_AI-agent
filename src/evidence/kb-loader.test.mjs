import assert from "node:assert/strict";
import test from "node:test";
import { loadKbCorpus, loadKbSearchIndex } from "./kb-loader.ts";

const manifest = {
  schema: "fangxiaocha-kb-manifest/v1",
  source: "RAG/小区历史问题.md",
  sourceSha256: "source",
  counts: { records: 2, communities: 1, districts: 1, chunks: 1 },
  coverage: { alias: 100, address: 100, coords: 100 },
  searchIndex: { path: "search-index.json", bytes: 1, gzipBytes: 1, sha256: "search" },
  corpus: { path: "corpus.json", bytes: 1, gzipBytes: 1, sha256: "corpus", records: 2 },
  districts: [],
  chunks: [],
};

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("kb-loader：加载 corpus，第二次走缓存", async () => {
  let corpusCalls = 0;
  let manifestCalls = 0;
  const store = new Map();
  const cache = {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
    },
  };
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/manifest.json")) {
      manifestCalls += 1;
      return response(manifest);
    }
    if (String(url).endsWith("/corpus.json")) {
      corpusCalls += 1;
      return response([{ id: "SH001", entity_name: "测试小区" }]);
    }
    return response({}, 404);
  };

  const first = await loadKbCorpus({ baseUrl: "https://example.com/kb", fetchImpl, cache });
  assert.equal(first.records.length, 1);
  assert.equal(first.fromCache, false);
  assert.equal(corpusCalls, 1);

  const second = await loadKbCorpus({ baseUrl: "https://example.com/kb", fetchImpl, cache });
  assert.equal(second.fromCache, true);
  assert.equal(corpusCalls, 1);
  assert.equal(manifestCalls, 2);
});

test("kb-loader：search-index 缓存命中仍返回数组", async () => {
  let searchCalls = 0;
  const store = new Map();
  const cache = {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
    },
  };
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/manifest.json")) return response(manifest);
    if (String(url).endsWith("/search-index.json")) {
      searchCalls += 1;
      return response({ schema: "fangxiaocha-kb-search/v1", communities: [{ id: "c1", name: "测试小区" }] });
    }
    return response({}, 404);
  };
  const first = await loadKbSearchIndex({ baseUrl: "https://example.com/kb", fetchImpl, cache });
  const second = await loadKbSearchIndex({ baseUrl: "https://example.com/kb", fetchImpl, cache });
  assert.equal(Array.isArray(first.communities), true);
  assert.equal(first.fromCache, false);
  assert.equal(Array.isArray(second.communities), true);
  assert.equal(second.communities.length, 1);
  assert.equal(second.fromCache, true);
  assert.equal(searchCalls, 1);
});

test("kb-loader：manifest/搜索索引格式错误时抛错", async () => {
  const fetchImpl = async (url) => {
    if (String(url).endsWith("/manifest.json")) return response({ ...manifest, corpus: {} });
    return response({}, 404);
  };
  await assert.rejects(() => loadKbCorpus({ baseUrl: "https://example.com/kb", fetchImpl, cache: { get: async () => null, set: async () => {} } }));

  const goodFetch = async (url) => {
    if (String(url).endsWith("/manifest.json")) return response(manifest);
    if (String(url).endsWith("/search-index.json")) return response({ communities: "bad" });
    return response({}, 404);
  };
  await assert.rejects(() => loadKbSearchIndex({ baseUrl: "https://example.com/kb", fetchImpl: goodFetch, cache: { get: async () => null, set: async () => {} } }));
});
