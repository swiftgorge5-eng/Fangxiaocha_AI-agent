import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadKbCorpus, loadKbSearchIndex } from "./kb-loader.ts";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const records = JSON.stringify([{ id: "SH1", entity_name: "甲" }]);
const search = JSON.stringify({ communities: [{ id: "c1", name: "甲", district: "x", recordCount: 1 }] });
const manifest = (over = {}) => JSON.stringify({
  schema: "x", source: "x", sourceSha256: "x",
  searchIndex: { path: "search-index.json", sha256: sha(search) },
  corpus: { path: "corpus.json", sha256: sha(records), records: 1 },
  ...over,
});
const memCache = (seed = {}) => { const m = new Map(Object.entries(seed)); return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), m }; };
const respond = (body) => ({ ok: true, status: 200, text: async () => body });

test("sha256 不一致：拒绝并且不写入缓存", async () => {
  const cache = memCache();
  const fetchImpl = async (url) => respond(url.endsWith("manifest.json") ? manifest() : "[{\"id\":\"tampered\"}]");
  await assert.rejects(() => loadKbCorpus({ baseUrl: "https://e.com/kb", fetchImpl, cache }), /sha256/);
  assert.equal(cache.m.size, 0);
});

test("缓存内容损坏：自动回源并覆盖，而不是抛 JSON 错误", async () => {
  const cache = memCache({ [`corpus:${sha(records)}`]: "{not json" });
  const fetchImpl = async (url) => respond(url.endsWith("manifest.json") ? manifest() : records);
  const result = await loadKbCorpus({ baseUrl: "https://e.com/kb", fetchImpl, cache });
  assert.equal(result.fromCache, false);
  assert.equal(cache.m.get(`corpus:${sha(records)}`), records);
});

test("manifest 路径含 .. / 绝对路径 / 协议 / 编码穿越：直接拒绝", async () => {
  for (const bad of [
    "../secret.json",
    "/etc/passwd",
    "https://evil.example/x.json",
    "%2e%2e/secret.json",
    "%2E%2E%2Fsecret.json",
    "%252e%252e/secret.json",
    "chunks/..%5csecret.json",
    "corpus.json?x=1",
    "corpus%00.json",
  ]) {
    const fetchImpl = async () => respond(manifest({ corpus: { path: bad, sha256: sha(records), records: 1 } }));
    await assert.rejects(() => loadKbCorpus({ baseUrl: "https://e.com/kb", fetchImpl, cache: memCache() }), /不安全/, bad);
  }
});

test("manifest 用 no-cache 重新验证版本；内容文件才用 force-cache", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), cache: init?.cache });
    return respond(String(url).endsWith("manifest.json") ? manifest() : records);
  };
  await loadKbCorpus({ baseUrl: "https://e.com/kb", fetchImpl, cache: memCache() });
  assert.equal(seen.find((x) => x.url.endsWith("manifest.json"))?.cache, "no-cache");
  assert.equal(seen.find((x) => x.url.endsWith("corpus.json"))?.cache, "force-cache");
});

test("manifest 缺 searchIndex 指针：加载搜索索引时给出明确错误", async () => {
  const { searchIndex: _drop, ...broken } = JSON.parse(manifest());
  const fetchImpl = async () => respond(JSON.stringify(broken));
  await assert.rejects(
    () => loadKbSearchIndex({ baseUrl: "https://e.com/kb", fetchImpl, cache: memCache() }),
    /缺少 searchIndex/,
  );
});

test("缓存内容被篡改但 JSON 合法：sha256 不一致时回源覆盖，不展示坏数据", async () => {
  const tampered = JSON.stringify([{ id: "tampered" }]);
  const cache = memCache({ [`corpus:${sha(records)}`]: tampered });
  let dataCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).endsWith("manifest.json")) return respond(manifest());
    dataCalls += 1;
    return respond(records);
  };
  const result = await loadKbCorpus({ baseUrl: "https://e.com/kb", fetchImpl, cache });
  assert.equal(result.fromCache, false);
  assert.equal(result.records[0].id, "SH1");
  assert.equal(dataCalls, 1);
  assert.equal(cache.m.get(`corpus:${sha(records)}`), records);
});

test("缓存内容与 sha 一致时命中，不再请求内容文件", async () => {
  const cache = memCache({ [`corpus:${sha(records)}`]: records });
  let dataCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).endsWith("manifest.json")) return respond(manifest());
    dataCalls += 1;
    return respond(records);
  };
  const result = await loadKbCorpus({ baseUrl: "https://e.com/kb", fetchImpl, cache });
  assert.equal(result.fromCache, true);
  assert.equal(result.records[0].id, "SH1");
  assert.equal(dataCalls, 0);
});

test("请求超时：抛出明确的超时错误", async () => {
  const fetchImpl = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  const started = Date.now();
  await assert.rejects(
    () => loadKbSearchIndex({ baseUrl: "https://e.com/kb", fetchImpl, cache: memCache(), timeoutMs: 50 }),
    /超时/,
  );
  assert.ok(Date.now() - started < 2_000);
});
