/**
 * 小区/上海地名里真正需要展开备选读音的多音字白名单。
 *
 * 两个消费者必须共用同一份名单：
 * - `fuzzy-search.ts`：建索引/高亮时只对这些字展开全部读音；
 * - `tools/search/build-pinyin.mjs`：只把这些字写进 `POLYPHONE_SYLLABLES`。
 *
 * 否则源表里 1000+ 个多音字的备选读音会全部打进首屏 JS，而运行时永远不会读。
 */
export const PLACE_POLYPHONE_CHARS = "长重行乐厦弄莘曾都盛殷叶单解查朝柏番蕃缪葛翟仇朴种召堡角宿泊澄莞盖蚌贾辟阿降圩蕰幢绿六";
