import test from "node:test";
import assert from "node:assert/strict";
import { createFuzzySearchIndex, toPinyin } from "./fuzzy-search.ts";

/**
 * 拼音金标：期望值来自 pinyin-data（见 tools/search/pinyin-source.json），
 * 不是用运行时 toPinyin 自己生成，避免“表错了测试也跟着错”的循环论证。
 */
const GOLDEN = [
  ["建德花园", "jiandehuayuan", "jdhy"],
  ["兆丰花园", "zhaofenghuayuan", "zfhy"],
  ["富力桃园", "fulitaoyuan", "flty"],
  ["谈家桥地块成套改造项目", "tanjiaqiaodikuaichengtaogaizaoxiangmu", "tjqdkctgzxm"],
  ["宝钢十村多层", "baogangshicunduoceng", "bgscdc"],
  ["美丽家园", "meilijiayuan", "mljy"],
  ["上海市浦东新区人民政府", "shanghaishipudongxinqurenminzhengfu", "shspdxqrmzf"],
  ["禄德华苑", "ludehuayuan", "ldhy"],
];

test("拼音表：地名/小区常用字与字典一致（修掉 Collator 猜音的错音）", () => {
  for (const [name, full, initials] of GOLDEN) {
    assert.equal(toPinyin(name).full, full, `${name} 全拼`);
    assert.equal(toPinyin(name).initials, initials, `${name} 首字母`);
  }
  for (const [char, expected] of [["地", "di"], ["德", "de"], ["的", "de"], ["复", "fu"], ["富", "fu"], ["层", "ceng"], ["丰", "feng"], ["峨", "e"]]) {
    assert.equal(toPinyin(char).full, expected, `${char} 读音`);
  }
});

test("拼音金标：用字典期望拼音能召回对应小区", () => {
  const index = createFuzzySearchIndex([
    { id: "a", name: "建德花园牡丹苑", city: "上海市", district: "普陀区" },
    { id: "b", name: "兆丰花园", city: "上海市", district: "长宁区" },
    { id: "c", name: "富力桃园", city: "上海市", district: "闵行区" },
  ]);
  assert.equal(index.search("jiandehuayuanmudanyuan")[0]?.entry.id, "a");
  assert.equal(index.search("zhaofenghuayuan")[0]?.entry.id, "b");
  assert.equal(index.search("fulitaoyuan")[0]?.entry.id, "c");
});
