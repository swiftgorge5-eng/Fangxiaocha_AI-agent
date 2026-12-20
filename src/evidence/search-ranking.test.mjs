import test from "node:test";
import assert from "node:assert/strict";
import { createFuzzySearchIndex } from "./fuzzy-search.ts";

test("名称前缀匹配优先于中段包含", () => {
  const index = createFuzzySearchIndex([
    { id: "contains", name: "鑫中远两湾花园", district: "普陀区" },
    { id: "prefix", name: "中远两湾城", district: "普陀区" },
  ]);
  assert.equal(index.search("中远两湾")[0]?.entry.id, "prefix");
});

test("较短的标准名优先于带后缀的长名", () => {
  const index = createFuzzySearchIndex([
    { id: "long", name: "中远两湾城二期", district: "普陀区" },
    { id: "short", name: "中远两湾城", district: "普陀区" },
  ]);
  assert.equal(index.search("中远两湾")[0]?.entry.id, "short");
});

test("首字母完全相等优先于首字母前缀", () => {
  const index = createFuzzySearchIndex([
    { id: "long", name: "浦江颐城尚院", district: "闵行区" },
    { id: "short", name: "浦江颐城", district: "闵行区" },
  ]);
  assert.equal(index.search("pjyc")[0]?.entry.id, "short");
});

test("指定城市时排除城市不明的小区", () => {
  const index = createFuzzySearchIndex([
    { id: "missing", name: "紫竹花苑" },
    { id: "sh", name: "紫竹花苑", city: "上海市" },
  ]);
  assert.equal(index.search("紫竹花苑").length, 2);
  assert.deepEqual(index.search("紫竹花苑", { city: "上海" }).map(row => row.entry.id), ["sh"]);
});
