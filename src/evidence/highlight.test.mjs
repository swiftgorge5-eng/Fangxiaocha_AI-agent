import test from "node:test";
import assert from "node:assert/strict";
import { highlightMatchedText, createFuzzySearchIndex } from "./fuzzy-search.ts";

const marked = (html) => [...html.matchAll(/<mark class="loc-hl">(.*?)<\/mark>/gu)].map((m) => m[1]);

test("高亮：多音字全拼/首字母能对上（zhangle / zlxq / lqdx）", () => {
  assert.deepEqual(marked(highlightMatchedText("长乐小区", "zhangle")), ["长乐"]);
  assert.deepEqual(marked(highlightMatchedText("长乐小区", "zlxq")), ["长乐小区"]);
  assert.deepEqual(marked(highlightMatchedText("兰侨大厦", "lqdx")), ["兰侨大厦"]);
});

test("高亮：不在音节边界上的字母不乱亮（ang 不亮“长宁花园”）", () => {
  assert.deepEqual(marked(highlightMatchedText("长宁花园", "ang")), []);
});

test("高亮：首字母命中优先于“首音节前缀”，不把“上海”只亮成“上”", () => {
  assert.deepEqual(marked(highlightMatchedText("上海花园", "sh")), ["上海"]);
  assert.deepEqual(marked(highlightMatchedText("长虹小区", "ch")), ["长虹"]);
  // 全拼仍按完整音节/前缀高亮
  assert.deepEqual(marked(highlightMatchedText("长乐小区", "chang")), ["长"]);
  assert.deepEqual(marked(highlightMatchedText("上海花园", "shangh")), ["上海"]);
});

test("搜索-高亮契约：首字母查询命中的结果，高亮覆盖相同字符", () => {
  const idx = createFuzzySearchIndex([
    { id: "sh", name: "上海大花园小区", city: "上海市", district: "杨浦区" },
    { id: "ch", name: "长宏新苑", city: "上海市", district: "徐汇区" },
  ]);
  const shHit = idx.search("sh").find((m) => m.entry.id === "sh");
  assert.equal(shHit?.reason, "pinyin_initials");
  assert.deepEqual(marked(highlightMatchedText("上海大花园小区", "sh")), ["上海"]);
  const chHit = idx.search("ch").find((m) => m.entry.id === "ch");
  assert.equal(chHit?.reason, "pinyin_initials");
  assert.deepEqual(marked(highlightMatchedText("长宏新苑", "ch")), ["长宏"]);
});

test("高亮：罗马数字经 NFKC 展开后不错位", () => {
  assert.deepEqual(marked(highlightMatchedText("紫竹花苑Ⅱ期", "zzhyiiq")), ["紫竹花苑Ⅱ期"]);
});

test("高亮：同音错字得到连续区间；空格不把高亮切碎", () => {
  assert.deepEqual(marked(highlightMatchedText("荻泾花园", "狄泾花园")), ["荻泾花园"]);
  assert.deepEqual(marked(highlightMatchedText("玉兰香苑二期 A 块", "玉兰香苑二期A块")), ["玉兰香苑二期 A 块"]);
});

test("高亮：查询带城市前缀/小区后缀/楼栋房间噪音时，仍能标出命中小区名", () => {
  assert.deepEqual(marked(highlightMatchedText("尚景园", "上海尚景园")), ["尚景园"]);
  assert.deepEqual(marked(highlightMatchedText("尚景园", "上海市闵行区尚景园小区")), ["尚景园"]);
  assert.deepEqual(marked(highlightMatchedText("中远两湾城", "中远两湾城241号楼802室")), ["中远两湾城"]);
  assert.deepEqual(marked(highlightMatchedText("榴云新村", "榴云新村小区")), ["榴云新村"]);
});

test("高亮：全拼城市/区县前缀与 xiaoqu 后缀回退仍标出小区名，且不凭末尾 yuan 误亮", () => {
  assert.deepEqual(marked(highlightMatchedText("尚景园", "shangjingyuanxiaoqu")), ["尚景园"]);
  assert.deepEqual(marked(highlightMatchedText("尚景园", "shanghaishangjingyuan")), ["尚景园"]);
  assert.deepEqual(marked(highlightMatchedText("尚景园", "pudongshangjingyuan")), ["尚景园"]);
  assert.deepEqual(marked(highlightMatchedText("尚景园", "shanghaishangjingyuanxiaoqu")), ["尚景园"]);
  assert.deepEqual(marked(highlightMatchedText("市京一村", "shanghaishijingyicun")), ["市京一村"]);
  assert.deepEqual(marked(highlightMatchedText("华佳苑", "pudongxinquhuajiayuan")), ["华佳苑"]);
  // 同一查询对「上海大花园」只共享末尾 yuan，不能只亮一个「园」
  assert.deepEqual(marked(highlightMatchedText("上海大花园", "shanghaishangjingyuan")), []);
  assert.deepEqual(marked(highlightMatchedText("上海大花园", "pudongshangjingyuan")), []);
});

test("高亮：小区名+门牌号（号/弄）回退时仍标出小区名", () => {
  assert.deepEqual(marked(highlightMatchedText("中远两湾城", "中远两湾城241号")), ["中远两湾城"]);
  assert.deepEqual(marked(highlightMatchedText("宝林六村", "宝林六村12号")), ["宝林六村"]);
  assert.deepEqual(marked(highlightMatchedText("控江路1455弄", "控江路1455弄2号")), ["控江路1455弄"]);
  assert.deepEqual(marked(highlightMatchedText("张园", "张园12号")), ["张园"]);
});

test("高亮：输出始终转义 HTML，且无关字符不散落高亮", () => {
  assert.equal(highlightMatchedText("<b>花苑</b>", "x"), "&lt;b&gt;花苑&lt;/b&gt;");
  assert.deepEqual(marked(highlightMatchedText("浦东紫竹花苑一院", "紫竹花院")), ["紫竹花苑"]);
});

test("多音字展开只用白名单：长乐三种读音都能搜到，且不被生僻读音挤掉", () => {
  const idx = createFuzzySearchIndex([
    { id: "a", name: "长乐小区", city: "上海市", district: "徐汇区" },
    { id: "b", name: "万航渡路1424弄58号楼周边点位", city: "上海市", district: "静安区" },
  ]);
  for (const q of ["changle", "zhangle", "zlxq"]) assert.equal(idx.search(q)[0]?.entry.id, "a", q);
  assert.equal(idx.search("wanhangdulu")[0]?.entry.id, "b");
});
