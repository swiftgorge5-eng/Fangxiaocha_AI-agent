import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFuzzySearchIndex, toPinyin } from "./fuzzy-search.ts";
import { POLYPHONE_SYLLABLES } from "./pinyin-table.ts";
import { PLACE_POLYPHONE_CHARS } from "./pinyin-polyphones.ts";
import { PREFERRED_READINGS } from "../../tools/search/pinyin-preferences.mjs";

const source = JSON.parse(
  readFileSync(new URL("../../tools/search/pinyin-source.json", import.meta.url), "utf8"),
);

test("常用同音字已进静态表：不再依赖 Collator 猜音（出夫灯郭付/模穆…/ü 音节）", () => {
  const expected = {
    出: "chu", 夫: "fu", 灯: "deng", 郭: "guo", 付: "fu",
    模: "mo", 穆: "mu", 慕: "mu", 牧: "mu", 暮: "mu",
    参: "can", 岑: "cen", 盟: "meng", 薄: "bo",
    // ü 不能在建表时被当普通 u：吕/女/旅/律/略/虐
    吕: "lv", 女: "nv", 旅: "lv", 律: "lv", 略: "lve", 虐: "nve",
  };
  for (const [ch, py] of Object.entries(expected)) assert.equal(toPinyin(ch).full, py, ch);
});

test("pinyin-source 全部常用字（知识库用字 + GB2312 一级）都与静态表一致", () => {
  const mismatches = [];
  for (const [ch, readings] of Object.entries(source)) {
    const expected = PREFERRED_READINGS[ch] ?? readings[0];
    const actual = toPinyin(ch).full;
    if (actual !== expected) mismatches.push(`${ch}: expected ${expected}, got ${actual}`);
  }
  assert.deepEqual(mismatches, []);
});

test("多音字备选读音表只包含运行时白名单，避免首屏携带无用数据", () => {
  const allowed = new Set([...PLACE_POLYPHONE_CHARS]);
  const extra = Object.keys(POLYPHONE_SYLLABLES).filter((ch) => !allowed.has(ch));
  assert.deepEqual(extra, []);
  // 白名单里确实有字保留了多条读音（防止生成器把多音表全删空）
  assert.ok(Object.values(POLYPHONE_SYLLABLES).some((list) => list.length > 1));
});

test("英文/同音错字查询能命中此前被 Collator 错读的常用字", () => {
  const index = createFuzzySearchIndex([
    { id: "guo", name: "郭园", city: "上海市", district: "徐汇区" },
    { id: "fu", name: "付园", city: "上海市", district: "徐汇区" },
  ]);
  assert.equal(index.search("guoyuan")[0]?.entry.id, "guo");
  assert.equal(index.search("果园")[0]?.entry.id, "guo");
  assert.equal(index.search("fuyuan")[0]?.entry.id, "fu");
  assert.equal(index.search("富园")[0]?.entry.id, "fu");
});
