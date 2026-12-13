import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledge } from "../../scripts/build-knowledge.mjs";

test("build-knowledge：1057 记录、分片不超 200KB、两次构建字节一致", () => {
  const dir = mkdtempSync(join(tmpdir(), "kb-build-"));
  try {
    const first = buildKnowledge({ outDir: join(dir, "kb1"), dataDir: join(dir, "data1") });
    const second = buildKnowledge({ outDir: join(dir, "kb2"), dataDir: join(dir, "data2") });

    assert.equal(first.manifest.counts.records, 1057);
    assert.ok(first.manifest.counts.communities > 900);
    assert.ok(first.manifest.counts.chunks > 0);
    for (const chunk of first.manifest.chunks) {
      assert.ok(chunk.bytes <= 200 * 1024, `${chunk.path} ${chunk.bytes} > 200KB`);
    }
    assert.ok(first.manifest.searchIndex.gzipBytes < 30 * 1024);
    assert.equal(first.manifest.corpus.records, 1057);
    assert.ok(first.manifest.corpus.bytes > 0);
    assert.ok(existsSync(join(dir, "kb1", "corpus.json")));
    assert.equal(JSON.stringify(first.manifest), JSON.stringify(second.manifest));
    assert.equal(
      readFileSync(join(dir, "kb1", "search-index.json"), "utf8"),
      readFileSync(join(dir, "kb2", "search-index.json"), "utf8"),
    );
    assert.ok(existsSync(join(dir, "data1", "kb-communities.json")));
    assert.ok(existsSync(join(dir, "data1", "kb-quality.md")));
    const search = JSON.parse(readFileSync(join(dir, "kb1", "search-index.json"), "utf8"));
    assert.ok(search.communities.every((community) => typeof community.recordCount === "number"));
    assert.equal(search.communities.reduce((sum, community) => sum + community.recordCount, 0), 1057);
    assert.ok(search.communities.every((community) => !("addresses" in community) && !("chunk" in community)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
