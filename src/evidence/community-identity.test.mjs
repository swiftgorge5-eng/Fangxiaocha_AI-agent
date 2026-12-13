import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledge, normalizeAddressKey } from "../../scripts/build-knowledge.mjs";

function metadata(id, address) {
  return {
    id,
    record_purpose: "ISSUE_RECORD",
    city: "上海市",
    district: "浦东新区",
    entity_name: "同名小区",
    entity_aliases: [],
    entity_members: [],
    address,
    building: null,
    scope: "小区",
    published_at: "2024-01-01",
    issued_at: null,
    record_date: "2024-01-01",
    record_date_note: null,
    collected_at: "2024-01-02",
    historical_handling_status: "NOT_CLASSIFIED",
    current_status_verified: false,
    source_name: "测试来源",
    source_type: "政府官方公开网页",
    source_url: `https://example.com/${id}`,
    tags: ["渗漏"],
  };
}

function record(meta) {
  return `## ${meta.id}｜上海市｜浦东新区｜同名小区

\`\`\`json
${JSON.stringify(meta, null, 2)}
\`\`\`

### 历史问题概括（整理者归纳）

同名小区在 ${meta.address} 有一处测试记录。

### 涉及范围

仅测试记录。

### 当时处理进展

未处理。

### 使用限制

仅用于同名不同地址回归测试。
`;
}

test("同名不同地址：构建成两个社区，不把 A 的记录并进 B", () => {
  const dir = mkdtempSync(join(tmpdir(), "kb-identity-"));
  try {
    const rag = join(dir, "rag.md");
    const a = metadata("SH001", "测试路1弄");
    const b = metadata("SH002", "测试路2弄");
    writeFileSync(rag, record(a) + record(b), "utf8");
    const result = buildKnowledge({
      ragPath: rag,
      outDir: join(dir, "kb"),
      dataDir: join(dir, "data"),
    });

    assert.equal(result.manifest.counts.communities, 2);
    const search = JSON.parse(readFileSync(join(dir, "kb", "search-index.json"), "utf8"));
    assert.equal(search.communities.length, 2);
    assert.deepEqual(search.communities.map((item) => item.address).sort(), ["测试路1弄", "测试路2弄"]);

    const corpus = JSON.parse(readFileSync(join(dir, "kb", "corpus.json"), "utf8"));
    const byId = new Map(corpus.map((item) => [item.id, item]));
    assert.ok(byId.get("SH001").communityId);
    assert.ok(byId.get("SH002").communityId);
    assert.notEqual(byId.get("SH001").communityId, byId.get("SH002").communityId);

    const communities = JSON.parse(readFileSync(join(dir, "data", "kb-communities.json"), "utf8")).communities;
    assert.equal(communities.length, 2);
    assert.deepEqual(communities.map((item) => item.recordIds).flat().sort(), ["SH001", "SH002"]);
    assert.ok(communities.every((item) => item.recordIds.length === 1));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("地址指纹：同弄不同门牌合并，同区不同弄分开，阶段词保留", () => {
  assert.equal(normalizeAddressKey("测试路1弄"), normalizeAddressKey("测试路1弄3号"));
  assert.notEqual(normalizeAddressKey("测试路1弄"), normalizeAddressKey("测试路2弄"));
  assert.notEqual(normalizeAddressKey("同名小区（西块）"), normalizeAddressKey("同名小区（东块）"));
});
