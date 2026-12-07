/**
 * FR-1.1 构建侧验收：manifest 体积、分片指针、幂等性、大区二级切分。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildKnowledge } from "../../scripts/build-knowledge.mjs";

const SOURCE = new URL("../../RAG/小区历史问题.md", import.meta.url);
const markdown = readFileSync(SOURCE, "utf8");
const outDir = mkdtempSync(join(tmpdir(), "kb-build-"));

const first = buildKnowledge({ markdown, outDir });
const second = buildKnowledge({ markdown, outDir });

test("产出 manifest.json 与分片目录", () => {
  assert.ok(existsSync(join(outDir, "manifest.json")), "缺少 manifest.json");
  assert.ok(existsSync(join(outDir, "chunks")), "缺少 chunks 目录");
  assert.equal(first.records, 1057);
  assert.equal(first.entities, first.records);
});

test("manifest gzip 体积在 80 KB 预算内", () => {
  const bytes = gzipSync(readFileSync(join(outDir, "manifest.json"))).length;
  assert.ok(bytes <= 80 * 1024, `实得 ${(bytes / 1024).toFixed(1)} KB`);
});

test("每个实体指针都能在分片中解析到记录", () => {
  const manifest = JSON.parse(first.manifestText);
  const chunkRecords = new Map();
  for (const chunk of first.chunks) {
    chunkRecords.set(chunk.id, JSON.parse(chunk.body).records);
  }
  for (const entity of manifest.entities) {
    const chunk = manifest.chunks[entity.x];
    assert.ok(chunk, `分片下标越界：${entity.n}`);
    const records = chunkRecords.get(chunk.id);
    assert.ok(records && records[entity.k], `指针失效：${entity.n} -> ${chunk.id}#${entity.k}`);
  }
});

test("构建幂等：两次产物完全一致", () => {
  assert.equal(second.manifestText, first.manifestText);
  assert.equal(second.manifestGzip, first.manifestGzip);
});

test("单个分片不超过 200 KB，超限区已二级切分", () => {
  assert.ok(first.largestChunk <= 200 * 1024, `最大分片 ${(first.largestChunk / 1024).toFixed(0)} KB`);
  assert.ok(first.chunks.some((chunk) => /-p\d+$/.test(chunk.id)), "大区没有二级切分");
});

test("分片自带来源与时间字段，前端无需回读 Markdown", () => {
  const sample = JSON.parse(first.chunks[0].body).records[0];
  for (const field of ["id", "entity_name", "source_name", "source_url", "record_date"]) {
    assert.ok(field in sample, `分片记录缺少字段 ${field}`);
  }
});
