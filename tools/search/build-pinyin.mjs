/**
 * 构建期脚本：从 pinyin-source.json 生成紧凑的静态「音节 -> 汉字串」表与多音字表。
 *
 * 数据来源：mozillazg/pinyin-data（MIT），裁剪为知识库用字 + GB2312 一级常用字，存于
 * tools/search/pinyin-source.json；小区/上海地名用字的优先读音由
 * tools/search/pinyin-preferences.mjs 覆盖。常用字全部进入运行时静态表，避免依赖
 * 不同浏览器/系统版本的 Intl.Collator 兜底猜音；备选读音只生成
 * src/evidence/pinyin-polyphones.ts 白名单内的字，避免首屏携带永不被读取的多音数据。
 *
 * 用法：
 *   node tools/search/build-pinyin.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PREFERRED_READINGS } from "./pinyin-preferences.mjs";
import { PLACE_POLYPHONE_CHARS } from "../../src/evidence/pinyin-polyphones.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SOURCE_PATH = path.join(HERE, "pinyin-source.json");

const source = JSON.parse(fs.readFileSync(SOURCE_PATH, "utf8"));

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const s = html.indexOf(">", html.indexOf('id="knowledge"')) + 1;
const corpus = JSON.parse(html.slice(s, html.indexOf("</script>", s)));

const chars = new Set(Object.keys(PREFERRED_READINGS));
// pinyin-source.json 已裁剪为知识库用字 + GB2312 常用字；让这些常用字也进入运行时表，
// 用户输入同音错字/生僻同音字时不再依赖 Collator 猜音。
for (const ch of Object.keys(source)) {
  if (/[\u4e00-\u9fff]/u.test(ch)) chars.add(ch);
}
const extraCommon = "万弯源诚心家井会金月亭狄京普姜隆脆律亥鸣台臺滙匯灣裡裏閣軒境廷亭嘉浩昊茗華桦阅越津富成欣新鑫上颐宜郡君俊萃花园苑院里弄号栋期东西南北中大小区村城府庭阁轩居寓邸馆湾岛洲岸滨广场大厦中心公馆锦绣阳光世纪国际时代绿地保利万科龙湖华润招商金地中海仁恒瑞安绿城";
for (const ch of extraCommon) if (/[\u4e00-\u9fff]/u.test(ch)) chars.add(ch);

for (const item of corpus) {
  const fields = [
    item.entity_name,
    item.city,
    item.district,
    item.address,
    ...(item.entity_aliases ?? []),
    ...(item.entity_members ?? []),
  ];
  for (const field of fields) {
    if (!field) continue;
    for (const ch of String(field)) {
      if (/[\u4e00-\u9fff]/u.test(ch)) chars.add(ch);
    }
  }
}

const bySyllable = new Map();
const polyphones = new Map();
const missing = [];

for (const ch of [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0))) {
  const readings = Array.isArray(source[ch]) ? source[ch] : [];
  const primary = PREFERRED_READINGS[ch] ?? readings[0];
  if (!primary) {
    missing.push(ch);
    continue;
  }
  bySyllable.set(primary, (bySyllable.get(primary) ?? "") + ch);
  const unique = [...new Set([primary, ...readings])].filter(Boolean);
  // 只有运行时白名单里的字会展开备选读音；其余多音字只保留首选读音，避免无用的首屏体积。
  if (unique.length > 1 && PLACE_POLYPHONE_CHARS.includes(ch)) polyphones.set(ch, unique);
}

if (missing.length) {
  console.warn(`[build-pinyin] 缺少拼音数据的汉字：${missing.join("")}`);
}

const entries = [...bySyllable.entries()].sort(([a], [b]) => a.localeCompare(b));
const polyphoneEntries = [...polyphones.entries()].sort(([a], [b]) => a.localeCompare(b));

const out = `/**
 * 构建期生成的静态汉字 -> 拼音映射表与地名多音字表。
 *
 * 数据来源：mozillazg/pinyin-data（MIT），经 tools/search/pinyin-source.json 裁剪；
 * 优先读音由 tools/search/pinyin-preferences.mjs 覆盖。
 * 覆盖当前知识库全部小区/地址用字、GB2312 一级常用字与高频同音字（共 ${chars.size - missing.length} 字），初始化 O(1) 查表。
 * 重新生成：node tools/search/build-pinyin.mjs
 */

export const CORPUS_SYLLABLE_CHARS: Readonly<Record<string, string>> = Object.freeze({
${entries.map(([py, str]) => `  ${py}: ${JSON.stringify(str)},`).join("\n")}
});

/** 常见小区/上海地名多音字：建索引时展开多条全拼与首字母路径，消除单音盲区。 */
export const POLYPHONE_SYLLABLES: Readonly<Record<string, readonly string[]>> = Object.freeze({
${polyphoneEntries.map(([ch, list]) => `  ${ch}: ${JSON.stringify(list)},`).join("\n")}
});
`;

fs.writeFileSync(path.join(ROOT, "src/evidence/pinyin-table.ts"), out, "utf8");
console.log(`[build-pinyin] chars=${chars.size} written=${chars.size - missing.length} polyphones=${polyphoneEntries.length} missing=${missing.length}`);
