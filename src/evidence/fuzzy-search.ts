/**
 * 小区名称模糊搜索引擎（严格遵循 community_fuzzy_search_PRD.md）。
 *
 * 设计要点：
 * 1. 纯 TypeScript、零第三方运行时依赖，可在浏览器与 Node 24 下直接运行。
 * 2. 查询预处理：去首尾/内部空格与特殊符号、NFKC 全半角统一、英文小写，绝不改动原始标准名。
 * 3. 六路召回（按唯一小区 ID 去重并取最高分，严禁叠加）：
 *    - 100: 标准名精确匹配 (exact)
 *    -  95: 别名/联合项目成员精确匹配 (alias)
 *    -  85: 常见形近/通用字匹配 (similar_char，仅用于召回排序，绝不合并不同小区)
 *    -  80: 包含匹配 (contains)
 *    -  75: 编辑距离 <= 1（词长 >= 3）(edit_distance_1)
 *    -  70: 拼音全拼 / 同音字匹配 (pinyin_full)
 *    -  60: 编辑距离 <= 2（词长 >= 6）(edit_distance_2)
 *    -  50: 拼音首字母匹配 (pinyin_initials)
 * 4. 城市 / 行政区为硬过滤条件，绝不跨区泄露。
 */

export interface CommunityEntry {
  id: string;
  name: string;
  city?: string;
  district?: string;
  address?: string;
  aliases?: string[];
  members?: string[];
}

export type FuzzyMatchReason =
  | "exact"
  | "alias"
  | "similar_char"
  | "contains"
  | "edit_distance_1"
  | "pinyin_full"
  | "edit_distance_2"
  | "pinyin_initials";

export interface FuzzySearchMatch<T extends CommunityEntry = CommunityEntry> {
  entry: T;
  score: number;
  reason: FuzzyMatchReason;
  matchedText: string;
  charSimilarity: number;
}

export interface FuzzySearchOptions {
  city?: string;
  district?: string;
  limit?: number;
}

export interface PinyinResult {
  full: string;
  initials: string;
  syllables: string[];
}

export interface NormalizedTerm {
  raw: string;
  normalized: string;
  canonical: string;
  hasCjk: boolean;
  isLatinOnly: boolean;
}

import { CORPUS_SYLLABLE_CHARS, POLYPHONE_SYLLABLES } from "./pinyin-table.ts";
import { PLACE_POLYPHONE_CHARS } from "./pinyin-polyphones.ts";

const SIMILAR_CHAR_GROUPS: readonly string[] = [
  "苑园院原",
  "台臺",
  "汇滙匯",
  "湾灣",
  "里裡裏",
  "阁閣",
  "轩軒",
  "景境璟",
  "庭廷亭",
  "佳嘉家",
  "豪浩昊",
  "铭名明茗",
  "华華桦",
  "悦阅越",
  "锦金津",
  "府福富",
  "城诚成",
  "欣馨新鑫",
  "尚上",
  "怡颐宜逸",
  "郡君俊",
  "翠萃",
];

const SIMILAR_CHAR_MAP = new Map<string, string>();
for (const group of SIMILAR_CHAR_GROUPS) {
  const chars = [...group];
  const canonical = chars[0];
  for (const ch of chars) {
    SIMILAR_CHAR_MAP.set(ch, canonical);
  }
}

export function canonicalizeSimilarChars(text: string): string {
  let out = "";
  for (const ch of text) {
    out += SIMILAR_CHAR_MAP.get(ch) ?? ch;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. 查询词预处理（PRD §4.1）
// ---------------------------------------------------------------------------

const CJK_RE = /[\u4e00-\u9fff]/u;
const LATIN_ONLY_RE = /^[a-z0-9]+$/u;
const HAS_LETTER_RE = /[a-z]/u;

export function normalizeSearchTerm(input: string): NormalizedTerm {
  const raw = String(input ?? "").trim();
  // NFKC 全半角统一 + 英文小写 + 仅保留汉字、英文字母与数字
  const normalized = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\u4e00-\u9fffa-z0-9]/gu, "");
  const canonical = canonicalizeSimilarChars(normalized);
  const hasCjk = CJK_RE.test(normalized);
  const isLatinOnly =
    normalized.length > 0 &&
    !hasCjk &&
    LATIN_ONLY_RE.test(normalized) &&
    HAS_LETTER_RE.test(normalized);
  return { raw, normalized, canonical, hasCjk, isLatinOnly };
}

function normalizeCity(city?: string): string {
  return String(city ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, "")
    .replace(/市$/u, "")
    .toLowerCase();
}

function normalizeDistrict(district?: string): string {
  const cleaned = String(district ?? "")
    .normalize("NFKC")
    .replace(/\s+/gu, "");
  return cleaned || "区属未注明";
}

// ---------------------------------------------------------------------------
// 3. 轻量级中文转拼音（Intl.Collator zh-CN 音节边界表 + 常见地名/小区多音字修正）
// ---------------------------------------------------------------------------

// 按 zh-CN 拼音序排列的普通话音节边界表（每个音节对应其首字）
const PINYIN_BOUNDARIES: readonly (readonly [string, string])[] = [
  ["a", "阿"], ["ai", "哎"], ["an", "安"], ["ang", "肮"], ["ao", "凹"],
  ["ba", "八"], ["bai", "掰"], ["ban", "扳"], ["bang", "邦"], ["bao", "包"],
  ["bei", "杯"], ["ben", "奔"], ["beng", "崩"], ["bi", "逼"], ["bian", "边"],
  ["biao", "标"], ["bie", "憋"], ["bin", "宾"], ["bing", "冰"], ["bo", "拨"],
  ["bu", "逋"],
  ["ca", "擦"], ["cai", "猜"], ["can", "餐"], ["cang", "仓"], ["cao", "操"],
  ["ce", "册"], ["cen", "岑"], ["ceng", "曾"], ["cha", "叉"], ["chai", "拆"],
  ["chan", "搀"], ["chang", "昌"], ["chao", "抄"], ["che", "车"], ["chen", "尘"],
  ["cheng", "撑"], ["chi", "吃"], ["chong", "充"], ["chou", "抽"], ["chu", "初"],
  ["chuai", "揣"], ["chuan", "川"], ["chuang", "窗"], ["chui", "吹"], ["chun", "春"],
  ["chuo", "戳"], ["ci", "疵"], ["cong", "聪"], ["cou", "凑"], ["cu", "粗"],
  ["cuan", "汆"], ["cui", "崔"], ["cun", "村"], ["cuo", "搓"],
  ["da", "搭"], ["dai", "呆"], ["dan", "丹"], ["dang", "当"], ["dao", "刀"],
  ["de", "得"], ["deng", "登"], ["di", "低"], ["dian", "颠"],
  ["diao", "刁"], ["die", "爹"], ["ding", "丁"], ["diu", "丢"], ["dong", "东"],
  ["dou", "都"], ["du", "督"], ["duan", "端"], ["dui", "堆"], ["dun", "敦"],
  ["duo", "多"],
  ["e", "鹅"], ["en", "恩"], ["er", "儿"],
  ["fa", "发"], ["fan", "帆"], ["fang", "方"], ["fei", "飞"], ["fen", "分"],
  ["feng", "风"], ["fo", "佛"], ["fou", "否"], ["fu", "敷"],
  ["ga", "嘎"], ["gai", "该"], ["gan", "干"], ["gang", "刚"], ["gao", "高"],
  ["ge", "哥"], ["gei", "给"], ["gen", "根"], ["geng", "更"], ["gong", "工"],
  ["gou", "勾"], ["gu", "姑"], ["gua", "瓜"], ["guai", "乖"], ["guan", "关"],
  ["guang", "光"], ["gui", "归"], ["gun", "滚"], ["guo", "锅"],
  ["ha", "哈"], ["hai", "嗨"], ["han", "酣"], ["hang", "夯"], ["hao", "蒿"],
  ["he", "喝"], ["hei", "黑"], ["hen", "痕"], ["heng", "哼"], ["hong", "轰"],
  ["hou", "侯"], ["hu", "呼"], ["hua", "花"], ["huai", "怀"], ["huan", "欢"],
  ["huang", "荒"], ["hui", "灰"], ["hun", "昏"], ["huo", "豁"],
  ["ji", "鸡"], ["jia", "加"], ["jian", "尖"], ["jiang", "江"], ["jiao", "交"],
  ["jie", "阶"], ["jin", "斤"], ["jing", "京"], ["jiong", "窘"], ["jiu", "纠"],
  ["ju", "居"], ["juan", "捐"], ["jue", "决"], ["jun", "军"],
  ["ka", "咖"], ["kai", "开"], ["kan", "刊"], ["kang", "康"], ["kao", "尻"],
  ["ke", "科"], ["ken", "肯"], ["keng", "坑"], ["kong", "空"], ["kou", "抠"],
  ["ku", "枯"], ["kua", "夸"], ["kuai", "蒯"], ["kuan", "宽"], ["kuang", "框"],
  ["kui", "亏"], ["kun", "昆"], ["kuo", "扩"],
  ["la", "拉"], ["lai", "来"], ["lan", "兰"], ["lang", "郎"], ["lao", "捞"],
  ["le", "乐"], ["lei", "雷"], ["leng", "棱"], ["li", "哩"], ["lia", "俩"],
  ["lian", "联"], ["liang", "良"], ["liao", "撩"], ["lie", "列"], ["lin", "邻"],
  ["ling", "伶"], ["liu", "溜"], ["long", "龙"], ["lou", "楼"], ["lu", "卢"],
  ["lv", "驴"], ["luan", "峦"], ["lue", "略"], ["lun", "抡"], ["luo", "罗"],
  ["ma", "妈"], ["mai", "埋"], ["man", "蛮"], ["mang", "忙"], ["mao", "猫"],
  ["me", "么"], ["mei", "眉"], ["men", "门"], ["meng", "蒙"], ["mi", "咪"],
  ["mian", "眠"], ["miao", "苗"], ["mie", "咩"], ["min", "民"], ["ming", "名"],
  ["miu", "谬"], ["mo", "摸"], ["mou", "谋"], ["mu", "母"],
  ["na", "拿"], ["nai", "乃"], ["nan", "男"], ["nang", "囊"], ["nao", "挠"],
  ["ne", "呢"], ["nei", "内"], ["nen", "嫩"], ["neng", "能"], ["ni", "妮"],
  ["nian", "年"], ["niang", "娘"], ["niao", "鸟"], ["nie", "捏"], ["nin", "您"],
  ["ning", "宁"], ["niu", "牛"], ["nong", "农"], ["nu", "奴"], ["nv", "女"],
  ["nuan", "暖"], ["nue", "虐"], ["nuo", "挪"],
  ["o", "哦"], ["ou", "欧"],
  ["pa", "趴"], ["pai", "拍"], ["pan", "潘"], ["pang", "乓"], ["pao", "抛"],
  ["pei", "胚"], ["pen", "喷"], ["peng", "烹"], ["pi", "批"], ["pian", "偏"],
  ["piao", "飘"], ["pie", "撇"], ["pin", "拼"], ["ping", "乒"], ["po", "坡"],
  ["pou", "剖"], ["pu", "扑"],
  ["qi", "七"], ["qia", "掐"], ["qian", "千"], ["qiang", "枪"], ["qiao", "敲"],
  ["qie", "切"], ["qin", "亲"], ["qing", "青"], ["qiong", "穷"], ["qiu", "丘"],
  ["qu", "区"], ["quan", "圈"], ["que", "缺"], ["qun", "群"],
  ["ran", "然"], ["rang", "瓤"], ["rao", "饶"], ["re", "惹"], ["ren", "人"],
  ["reng", "扔"], ["ri", "日"], ["rong", "荣"], ["rou", "柔"], ["ru", "如"],
  ["ruan", "软"], ["rui", "锐"], ["run", "闰"], ["ruo", "若"],
  ["sa", "撒"], ["sai", "腮"], ["san", "三"], ["sang", "桑"], ["sao", "骚"],
  ["se", "色"], ["sen", "森"], ["seng", "僧"], ["sha", "杀"], ["shai", "筛"],
  ["shan", "山"], ["shang", "伤"], ["shao", "烧"], ["she", "奢"], ["shen", "申"],
  ["sheng", "升"], ["shi", "诗"], ["shou", "收"], ["shu", "书"], ["shua", "刷"],
  ["shuai", "衰"], ["shuan", "栓"], ["shuang", "双"], ["shui", "谁"], ["shun", "顺"],
  ["shuo", "说"], ["si", "丝"], ["song", "松"], ["sou", "搜"], ["su", "苏"],
  ["suan", "酸"], ["sui", "虽"], ["sun", "孙"], ["suo", "唆"],
  ["ta", "他"], ["tai", "胎"], ["tan", "坍"], ["tang", "汤"], ["tao", "涛"],
  ["te", "特"], ["teng", "腾"], ["ti", "梯"], ["tian", "天"], ["tiao", "挑"],
  ["tie", "贴"], ["ting", "厅"], ["tong", "通"], ["tou", "偷"], ["tu", "凸"],
  ["tuan", "团"], ["tui", "推"], ["tun", "吞"], ["tuo", "拖"],
  ["wa", "挖"], ["wai", "歪"], ["wan", "弯"], ["wang", "汪"], ["wei", "威"],
  ["wen", "温"], ["weng", "翁"], ["wo", "窝"], ["wu", "乌"],
  ["xi", "西"], ["xia", "瞎"], ["xian", "先"], ["xiang", "乡"], ["xiao", "枭"],
  ["xie", "歇"], ["xin", "心"], ["xing", "星"], ["xiong", "兄"], ["xiu", "修"],
  ["xu", "虚"], ["xuan", "宣"], ["xue", "靴"], ["xun", "勋"],
  ["ya", "压"], ["yan", "烟"], ["yang", "央"], ["yao", "腰"], ["ye", "耶"],
  ["yi", "一"], ["yin", "音"], ["ying", "应"], ["yo", "哟"], ["yong", "拥"],
  ["you", "优"], ["yu", "迂"], ["yuan", "冤"], ["yue", "约"], ["yun", "晕"],
  ["za", "匝"], ["zai", "灾"], ["zan", "簪"], ["zang", "脏"], ["zao", "遭"],
  ["ze", "则"], ["zei", "贼"], ["zen", "怎"], ["zeng", "增"], ["zha", "扎"],
  ["zhai", "斋"], ["zhan", "沾"], ["zhang", "张"], ["zhao", "招"], ["zhe", "遮"],
  ["zhen", "真"], ["zheng", "争"], ["zhi", "之"], ["zhong", "中"], ["zhou", "周"],
  ["zhu", "朱"], ["zhua", "抓"], ["zhuai", "拽"], ["zhuan", "专"], ["zhuang", "装"],
  ["zhui", "追"], ["zhun", "准"], ["zhuo", "捉"], ["zi", "资"], ["zong", "宗"],
  ["zou", "邹"], ["zu", "租"], ["zuan", "钻"], ["zui", "嘴"], ["zun", "尊"],
  ["zuo", "作"],
];

// 住宅小区、上海地名与多音字精准映射（覆盖 Collator 边界误差与常用多音字）
const PINYIN_OVERRIDES: Readonly<Record<string, string>> = {
  紫: "zi", 竹: "zhu", 花: "hua", 苑: "yuan", 园: "yuan", 院: "yuan",
  中: "zhong", 远: "yuan", 两: "liang", 湾: "wan", 城: "cheng",
  浦: "pu", 江: "jiang", 颐: "yi", 尚: "shang", 荻: "di", 泾: "jing",
  长: "chang", 重: "zhong", 行: "hang", 闵: "min", 弄: "long",
  莘: "xin", 佘: "she", 泗: "si", 漕: "cao", 颛: "zhuan", 浜: "bang",
  厦: "sha", 乐: "le", 景: "jing", 庭: "ting", 坊: "fang", 村: "cun",
  区: "qu", 期: "qi", 号: "hao", 路: "lu", 街: "jie", 巷: "xiang",
  世: "shi", 博: "bo", 家: "jia", 新: "xin", 虹: "hong", 桥: "qiao",
  杨: "yang", 徐: "xu", 汇: "hui", 静: "jing", 安: "an", 黄: "huang",
  普: "pu", 陀: "tuo", 宝: "bao", 山: "shan", 嘉: "jia", 定: "ding",
  青: "qing", 松: "song", 金: "jin", 奉: "feng", 贤: "xian", 崇: "chong",
  明: "ming", 东: "dong", 西: "xi", 南: "nan", 北: "bei", 翠: "cui",
  绿: "lv", 银: "yin", 御: "yu", 锦: "jin", 绣: "xiu", 华: "hua",
  府: "fu", 邸: "di", 居: "ju", 里: "li", 寓: "yu", 阁: "ge",
  轩: "xuan", 悦: "yue", 雅: "ya", 馨: "xin", 润: "run", 泰: "tai",
  康: "kang", 和: "he", 顺: "shun", 福: "fu", 祥: "xiang", 瑞: "rui",
  兴: "xing", 盛: "sheng", 茂: "mao", 达: "da", 通: "tong", 海: "hai",
  河: "he", 湖: "hu", 溪: "xi", 泉: "quan", 林: "lin", 森: "sen",
  枫: "feng", 梅: "mei", 兰: "lan", 桂: "gui", 桃: "tao", 樱: "ying",
  柳: "liu", 柏: "bai", 梧: "wu", 桐: "tong", 碧: "bi", 玉: "yu",
  珠: "zhu", 星: "xing", 辰: "chen", 月: "yue", 阳: "yang", 春: "chun",
  秋: "qiu", 风: "feng", 云: "yun", 天: "tian", 水: "shui", 龙: "long",
  凤: "feng", 逸: "yi", 豪: "hao", 尊: "zun", 领: "ling", 馆: "guan",
  筑: "zhu", 境: "jing", 岛: "dao", 洲: "zhou", 岸: "an", 滨: "bin",
  畔: "pan", 郡: "jun", 镇: "zhen", 庄: "zhuang", 墅: "shu", 房: "fang",
  楼: "lou", 晶: "jing", 都: "du", 会: "hui", 广: "guang", 场: "chang",
  大: "da", 心: "xin", 公: "gong", 小: "xiao", 佳: "jia", 名: "ming",
  国: "guo", 际: "ji", 社: "she", 朝: "chao", 陆: "lu", 嘴: "zui",
  泊: "bo", 栖: "qi", 晟: "sheng", 璟: "jing",
  模: "mo", 穆: "mu", 慕: "mu", 牧: "mu", 暮: "mu", 参: "can", 岑: "cen", 盟: "meng", 薄: "bo",
  玺: "xi", 玥: "yue", 宸: "chen", 珺: "jun", 瀚: "han", 澜: "lan",
};

const zhCollator = new Intl.Collator("zh-CN");
const charPinyinCache = new Map<string, string>();

// 启动即从构建期静态表预填充 O(1) 缓存（覆盖知识库全部汉字与常见同音字，0 次 Collator 调用）
for (const [syllable, chars] of Object.entries(CORPUS_SYLLABLE_CHARS)) {
  for (const ch of chars) {
    if (!charPinyinCache.has(ch)) {
      charPinyinCache.set(ch, syllable);
    }
  }
}
for (const [ch, py] of Object.entries(PINYIN_OVERRIDES)) {
  charPinyinCache.set(ch, py);
}

// 仅在用户输入了静态表之外的罕见汉字时，才惰性初始化一次 Collator 音节边界表兜底
let sortedBoundaries: readonly (readonly [string, string])[] | null = null;
function getSortedBoundaries(): readonly (readonly [string, string])[] {
  if (!sortedBoundaries) {
    sortedBoundaries = [...PINYIN_BOUNDARIES].sort((a, b) => zhCollator.compare(a[1], b[1]));
  }
  return sortedBoundaries;
}

function charToPinyin(ch: string): string {
  const cached = charPinyinCache.get(ch);
  if (cached !== undefined) return cached;

  if (!CJK_RE.test(ch)) {
    const low = ch.toLowerCase();
    charPinyinCache.set(ch, low);
    return low;
  }

  const boundaries = getSortedBoundaries();
  let lo = 0;
  let hi = boundaries.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = zhCollator.compare(boundaries[mid][1], ch);
    if (cmp <= 0) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const syllable = boundaries[ans]?.[0] ?? "";
  charPinyinCache.set(ch, syllable);
  return syllable;
}

export function toPinyin(text: string): PinyinResult {
  const syllables: string[] = [];
  let full = "";
  let initials = "";
  for (const ch of text) {
    if (CJK_RE.test(ch)) {
      const py = charToPinyin(ch);
      syllables.push(py);
      full += py;
      if (py) initials += py[0];
    } else if (/[a-zA-Z0-9]/u.test(ch)) {
      const low = ch.toLowerCase();
      syllables.push(low);
      full += low;
      initials += low;
    }
  }
  return { full, initials, syllables };
}

// ---------------------------------------------------------------------------
// 4. 编辑距离（Levenshtein）
// ---------------------------------------------------------------------------

let levPrev = new Int32Array(64);
let levCurr = new Int32Array(64);

export function levenshteinDistance(a: string, b: string, maxLimit = Infinity): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  if (Math.abs(la - lb) > maxLimit) return maxLimit + 1;

  if (lb + 1 > levPrev.length) {
    const nextSize = Math.max(lb + 1, levPrev.length * 2);
    levPrev = new Int32Array(nextSize);
    levCurr = new Int32Array(nextSize);
  }
  const prev = levPrev;
  const curr = levCurr;
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost,
      );
      curr[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > maxLimit) return maxLimit + 1;
    for (let j = 0; j <= lb; j++) prev[j] = curr[j];
  }
  return prev[lb];
}

export function isSimilarCharMatch(a: string, b: string): boolean {
  const na = normalizeSearchTerm(a);
  const nb = normalizeSearchTerm(b);
  return na.normalized.length > 0 && na.canonical === nb.canonical;
}

// ---------------------------------------------------------------------------
// 5. 索引结构与六路召回
// ---------------------------------------------------------------------------

interface PinyinVariant {
  full: string;
  initials: string;
  coreInitials: string;
  syllableJoined: string;
  strippedSyllableJoined: string;
  syllableCount: number;
  boundaryFlags: Uint8Array;
}

interface IndexedText {
  raw: string;
  norm: string;
  canonical: string;
  pinyinFull: string;
  pinyinInitials: string;
  variants: PinyinVariant[];
}

interface IndexedEntry<T extends CommunityEntry> {
  entry: T;
  normCity: string;
  normDistrict: string;
  normLen: number;
  sortRank: number;
  name: IndexedText;
  aliases: IndexedText[];
  addressNorm: string;
}

const GENERIC_SUFFIX_RE = /(小区|花园|花苑|家园|新村|雅苑|公寓|名苑|名园|苑|园|院|城|里|庭|府)$/u;
const LEADING_PROJECT_PREFIX_RE = /^(?:\d{4}年)?(?:上海市)?(?:浦东新区|闵行区|松江区|宝山区|嘉定区|青浦区|奉贤区|金山区|崇明区|徐汇区|长宁区|普陀区|静安区|虹口区|杨浦区|黄浦区)?(?:精品小区)?/u;
const REPEATED_GIBBERISH_RE = /^([a-z0-9])\1{3,}$/u;

function buildVariantFromSyllables(syllables: readonly string[], strippedLen: number, prefixSkipCount: number): PinyinVariant {
  let full = "";
  let initials = "";
  const offsets: number[] = [];
  for (let i = 0; i < syllables.length; i++) {
    const s = syllables[i];
    if (!s) continue;
    offsets.push(full.length);
    full += s;
    initials += s[0];
  }
  const boundaryFlags = new Uint8Array(full.length + 1);
  for (let i = 0; i < offsets.length; i++) boundaryFlags[offsets[i]] = 1;
  const coreInitials = prefixSkipCount > 0 && prefixSkipCount < initials.length
    ? initials.slice(prefixSkipCount)
    : initials;
  const syllableJoined = `|${syllables.join("|")}|`;
  const strippedSyllables = strippedLen >= 2 && strippedLen < syllables.length
    ? syllables.slice(0, strippedLen)
    : syllables;
  const strippedSyllableJoined = `|${strippedSyllables.join("|")}|`;
  return {
    full,
    initials,
    coreInitials,
    syllableJoined,
    strippedSyllableJoined,
    syllableCount: syllables.length,
    boundaryFlags,
  };
}

/**
 * 真正会出现在小区/地名里的多音字。字典里的其他“备选读音”多是生僻读法（区 ou、路 luo、大 tai…），
 * 全部展开会让组合数爆炸并挤掉真正有用的读音，所以只展开这份白名单。
 */
const PLACE_POLYPHONES = new Set([...PLACE_POLYPHONE_CHARS]);
const MAX_PINYIN_COMBOS = 16;

function polyphoneOptions(ch: string): readonly string[] {
  const all = POLYPHONE_SYLLABLES[ch];
  if (all && PLACE_POLYPHONES.has(ch)) return all;
  return [charToPinyin(ch)];
}

function expandPinyinVariants(norm: string): PinyinVariant[] {
  if (!norm) return [];
  const stripped = norm.replace(GENERIC_SUFFIX_RE, "");
  const strippedLen = [...stripped].length;
  const afterPrefix = norm.replace(LEADING_PROJECT_PREFIX_RE, "");
  const prefixSkipCount = [...norm].length - [...afterPrefix].length;

  let combos: string[][] = [[]];
  for (const ch of norm) {
    let options: readonly string[];
    if (CJK_RE.test(ch)) {
      options = polyphoneOptions(ch);
    } else {
      options = [ch.toLowerCase()];
    }
    if (options.length > 1 && combos.length * options.length <= MAX_PINYIN_COMBOS) {
      const next: string[][] = [];
      for (const prefix of combos) {
        for (const opt of options) next.push([...prefix, opt]);
      }
      combos = next;
    } else {
      const primary = options[0] ?? "";
      for (const prefix of combos) prefix.push(primary);
    }
  }
  return combos.map((syls) => buildVariantFromSyllables(syls, strippedLen, prefixSkipCount));
}

function indexText(raw: string): IndexedText {
  const term = normalizeSearchTerm(raw);
  const variants = expandPinyinVariants(term.normalized);
  const primary = variants[0];
  return {
    raw,
    norm: term.normalized,
    canonical: term.canonical,
    pinyinFull: primary?.full ?? "",
    pinyinInitials: primary?.initials ?? "",
    variants,
  };
}

export interface FuzzySearchIndex<T extends CommunityEntry> {
  readonly size: number;
  search(query: string, options?: FuzzySearchOptions): FuzzySearchMatch<T>[];
}

const BASE_GENERIC_SUFFIX_ONLY_RE = /^(?:小区|花园|花苑|家园|新村|雅苑|公寓|名苑|名园|苑|园|院|城|里|庭|府)$/u;

function charSimilarityScore(queryNorm: string, targetNorm: string): number {
  if (!queryNorm || !targetNorm) return 0;
  if (queryNorm === targetNorm) return 1;
  const maxLen = Math.max(queryNorm.length, targetNorm.length);
  const dist = levenshteinDistance(queryNorm, targetNorm);
  const levSim = Math.max(0, 1 - dist / maxLen);
  const startsWith = targetNorm.startsWith(queryNorm);
  const prefixBonus = startsWith ? 0.15 : 0;
  const containsBonus = targetNorm.includes(queryNorm) ? 0.08 : 0;
  let sim = Math.min(1, levSim + prefixBonus + containsBonus);
  // 1) 前缀匹配优先于中段/尾部包含：长名前缀匹配不应被长度惩罚压到短名中段包含之后。
  if (startsWith && queryNorm.length >= 2) sim = Math.max(sim, 0.9);
  // 2) 查询 + 单个通用住宅后缀 = 候选标准名（如「逸兴」→「逸兴家园」）：用户省略后缀时与标准名同等可信。
  if (startsWith && targetNorm.length > queryNorm.length) {
    const rest = targetNorm.slice(queryNorm.length);
    if (BASE_GENERIC_SUFFIX_ONLY_RE.test(rest)) sim = Math.max(sim, 0.95);
  }
  return sim;
}

/** 查询末尾多写/少写的通用后缀（只收多字后缀；单字「苑/园/院」不剥，避免误伤真实名称）。 */
const QUERY_GENERIC_SUFFIX_RE = /(?:小区|花园|花苑|家园|新村|雅苑|公寓|名苑|名园)$/u;
/** 只剩通用词时不能当回退查询，否则「上海小区」会被拆成「小区」召回一堆无关结果。 */
const QUERY_GENERIC_ONLY_RE = /^(?:小区|花园|花苑|家园|新村|雅苑|公寓|名苑|名园|苑|园|院|城|里|庭|府|大楼|大厦|广场|中心|商厦)$/u;
const QUERY_LATIN_GENERIC_ONLY_RE = /^(?:xiaoqu|huayuan|jiayuan|xincun|yayuan|gongyu|mingyuan)$/u;
/**
 * 楼栋/楼层/房间等噪音尾巴：中远两湾城241号楼802室、仁美里三楼朝南、XX小区3号楼2单元301。
 * 必须含「号楼/楼/栋/幢/单元/室/层/户/座」之一；裸「XX路1455弄2号」不剥，避免把真实门牌地址拆成路名。
 */
const QUERY_NOISE_SUFFIX_RE = /(?:[0-9]+|[一二三四五六七八九十百]+)(?:号|弄)?(?:[0-9]+|[一二三四五六七八九十百]+)?(?:号楼|楼|栋|幢|单元|室|层|户|座).*$/u;
/** 全拼查询末尾多写的通用后缀：shangjingyuanxiaoqu → shangjingyuan。 */
const QUERY_LATIN_SUFFIX_RE = /(?:xiaoqu|huayuan|jiayuan|xincun|yayuan|gongyu|mingyuan)$/u;
/** 地址型查询（路/街/弄/号/方位描述等）：用于启用「完整地址精确命中」同分优先。 */
const ADDRESS_LIKE_QUERY_RE = /(?:路|街|道|弄|巷|号|靠近|旁边|对面|附近)/u;
/**
 * 只有门牌号/弄、没有「号楼/楼/室」等强楼栋标记的尾巴：中远两湾城241号、宝林六村12号、张园12弄。
 * 只在去掉尾巴后能精确命中小区别名/名称时启用，避免把真实道路门牌拆成路名。
 */
const QUERY_WEAK_ADDRESS_TAIL_RE = /(?:[0-9]+|[一二三四五六七八九十百]+)(?:号|弄)$/u;
const ROAD_ONLY_CORE_RE = /(?:路|街|道)$/u;

interface QueryPrefixSets {
  city: readonly string[];
  district: readonly string[];
  districtBare: readonly string[];
  /** 仅由行政区划词构成，不能作为回退查询（如「上海」「浦东」「新区」）。 */
  all: ReadonlySet<string>;
}

function sortLongestFirst(values: Iterable<string>): string[] {
  return [...new Set(values)]
    .filter((value) => value.length >= 2)
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
}

/** 从索引条目收集城市/区县前缀（含「上海市」→「上海」、「浦东新区」→「浦东」），供带地名查询回退。 */
function buildQueryPrefixSets<T extends CommunityEntry>(entries: readonly T[]): QueryPrefixSets {
  const city = new Set<string>(["上海", "上海市"]);
  const district = new Set<string>();
  const districtBare = new Set<string>();

  for (const entry of entries) {
    if (!entry) continue;
    const c = normalizeSearchTerm(typeof entry.city === "string" ? entry.city : "").normalized;
    if (c.length >= 2) {
      city.add(c);
      const bare = c.replace(/市$/u, "");
      if (bare.length >= 2) city.add(bare);
    }
    const d = normalizeSearchTerm(typeof entry.district === "string" ? entry.district : "").normalized;
    if (d.length >= 3 && /(?:新区|区|县)$/u.test(d)) {
      district.add(d);
      const bare = d.replace(/(?:新区|区|县)$/u, "");
      if (bare.length >= 2) districtBare.add(bare);
    }
  }

  // 全拼城市/区县前缀（shanghai、pudong、minhang…）：让 shanghaishangjingyuan 也能回退到 shangjingyuan。
  const latinCity = new Set<string>(["shanghai", "shanghaishi"]);
  for (const entry of entries) {
    if (!entry) continue;
    if (typeof entry.city === "string" && entry.city) {
      const full = toPinyin(entry.city).full;
      if (full) {
        latinCity.add(full);
        const bare = full.replace(/shi$/u, "");
        if (bare.length >= 2) latinCity.add(bare);
      }
    }
    if (typeof entry.district === "string" && /(?:新区|区|县)$/u.test(entry.district)) {
      const full = toPinyin(entry.district).full;
      if (full) {
        district.add(full);
        const bare = full.replace(/(?:xinqu|qu|xian)$/u, "");
        if (bare.length >= 2) districtBare.add(bare);
      }
    }
  }
  for (const value of latinCity) city.add(value);

  const cityList = sortLongestFirst(city);
  const districtList = sortLongestFirst(district);
  const bareList = sortLongestFirst(districtBare)
    .filter((value) => !cityList.includes(value) && !districtList.includes(value));
  return {
    city: cityList,
    district: districtList,
    districtBare: bareList,
    all: new Set([...cityList, ...districtList, ...bareList, "新区", "区", "县", "市"]),
  };
}

/** 拉丁查询是否命中某个小区/别名/成员的完整全拼（而非更长拼音串里的前缀）。 */
function isExactPinyinHit(entry: CommunityEntry, query: string): boolean {
  const names = [entry.name, ...(entry.aliases ?? []), ...(entry.members ?? [])];
  return names.some((name) => typeof name === "string" && name.length > 0 && toPinyin(name).full === query);
}

/** 回退词是否只是原查询去掉末尾通用后缀（小区/花园…）得到的；用于保护已有的 contains 命中。 */
function isSuffixOnlyFallback(base: string, fallback: string): boolean {
  if (!base.startsWith(fallback) || base === fallback) return false;
  let rest = base.slice(fallback.length);
  for (let round = 0; round < 4 && rest; round += 1) {
    const next = rest.replace(QUERY_GENERIC_SUFFIX_RE, "").replace(QUERY_LATIN_SUFFIX_RE, "");
    if (next === rest) break;
    rest = next;
  }
  return rest === "";
}

/**
 * 原始查询无结果时，按“代价从小到大”生成回退查询：
 *   1. 去掉末尾多写的「小区/花园/公寓…」（如 尚景园小区 → 尚景园）
 *   2. 去掉城市/区县前缀（如 上海尚景园 / 闵行区尚景园 → 尚景园）
 *   3. 两者组合（如 上海市闵行区尚景园小区 → 尚景园）
 * 顺序很重要：先试「静安新城小区 → 静安新城」，再试「静安 + 新城小区」，
 * 避免把含区名的社区名误拆。回退只在原始查询零结果时启用，不影响正常命中。
 */
function queryFallbackTerms(term: NormalizedTerm, prefixes: QueryPrefixSets): NormalizedTerm[] {
  const start = term.normalized;
  // 带「小区」等显式后缀时允许回退到两字名（张园小区 → 张园）；否则至少三字，避免「浦东机场 → 机场」。
  // 全拼查询至少保留 5 个字母：避免 huijiayuan（无此小区）被剥成 hui 后误召回一批汇/惠系小区。
  const minLen = term.isLatinOnly ? 5 : (QUERY_GENERIC_SUFFIX_RE.test(start) ? 2 : 3);
  const accepted = (value: string): boolean =>
    value.length >= minLen
    && value !== start
    && !prefixes.all.has(value)
    && !QUERY_GENERIC_ONLY_RE.test(value)
    && !QUERY_LATIN_GENERIC_ONLY_RE.test(value);

  const best = new Map<string, number>([[start, 0]]);
  const queue: Array<{ value: string; cost: number }> = [{ value: start, cost: 0 }];

  while (queue.length > 0 && best.size < 40) {
    queue.sort((a, b) => a.cost - b.cost || b.value.length - a.value.length || a.value.localeCompare(b.value));
    const current = queue.shift()!;
    if (current.cost >= 8 || current.cost > (best.get(current.value) ?? Number.POSITIVE_INFINITY)) continue;

    const enqueue = (next: string, extra: number): void => {
      if (!accepted(next)) return;
      const nextCost = current.cost + extra;
      const known = best.get(next);
      if (known === undefined || nextCost < known) {
        best.set(next, nextCost);
        queue.push({ value: next, cost: nextCost });
      }
    };

    const suffixStripped = current.value.replace(QUERY_GENERIC_SUFFIX_RE, "");
    if (suffixStripped !== current.value) enqueue(suffixStripped, 1);

    const noiseStripped = current.value.replace(QUERY_NOISE_SUFFIX_RE, "");
    if (noiseStripped !== current.value) enqueue(noiseStripped, 1);

    const latinSuffixStripped = current.value.replace(QUERY_LATIN_SUFFIX_RE, "");
    if (latinSuffixStripped !== current.value) enqueue(latinSuffixStripped, 1);

    // 城市/区县前缀可能互相包含（shanghai / shanghaishi、pudong / pudongxinqu），全部尝试；
    // 避免「shanghai + 市京一村」被误拆成「shanghaishi + 境一村」。
    for (const prefix of prefixes.city) {
      if (current.value.length > prefix.length && current.value.startsWith(prefix)) {
        enqueue(current.value.slice(prefix.length), 2);
      }
    }
    for (const prefix of prefixes.district) {
      if (current.value.length > prefix.length && current.value.startsWith(prefix)) {
        enqueue(current.value.slice(prefix.length), 2);
      }
    }
    for (const prefix of prefixes.districtBare) {
      if (current.value.length > prefix.length && current.value.startsWith(prefix)) {
        enqueue(current.value.slice(prefix.length), 3);
      }
    }
  }

  return [...best.entries()]
    .filter(([value]) => value !== start)
    .sort((a, b) => a[1] - b[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([value]) => normalizeSearchTerm(value))
    .filter((candidate) => candidate.normalized && candidate.normalized !== start);
}

/**
 * 处理「小区名 + 12号/12弄」这类只有门牌号的查询：
 * 先去掉尾部号/弄，再对核心递归做常规回退（支持 上海市长宁区中远两湾城241号、张园小区12号）。
 * 只在核心本身是真实小区名/别名且精确命中时由调用方采用，避免把「控江路1455弄」等真实地址乱拆。
 */
function weakAddressTailTerms(
  term: NormalizedTerm,
  prefixes: QueryPrefixSets,
  knownFallbackTerms: readonly NormalizedTerm[],
): NormalizedTerm[] {
  const sources = [term, ...knownFallbackTerms];
  if (!sources.some((source) => QUERY_WEAK_ADDRESS_TAIL_RE.test(source.normalized))) return [];
  const out = new Map<string, NormalizedTerm>();
  const add = (candidate: NormalizedTerm): void => {
    const value = candidate.normalized;
    if (!value || value === term.normalized) return;
    if (value.length < 2 || prefixes.all.has(value)) return;
    if (QUERY_GENERIC_ONLY_RE.test(value) || QUERY_LATIN_GENERIC_ONLY_RE.test(value)) return;
    if (ROAD_ONLY_CORE_RE.test(value)) return;
    if (!out.has(value)) out.set(value, candidate);
  };
  for (const source of sources) {
    const stripped = source.normalized.replace(QUERY_WEAK_ADDRESS_TAIL_RE, "");
    if (stripped === source.normalized || stripped.length < 2) continue;
    if (ROAD_ONLY_CORE_RE.test(stripped)) continue;
    const strippedTerm = normalizeSearchTerm(stripped);
    add(strippedTerm);
    for (const fallback of queryFallbackTerms(strippedTerm, prefixes)) add(fallback);
  }
  return [...out.values()];
}

export function createFuzzySearchIndex<T extends CommunityEntry>(
  entries: readonly T[],
): FuzzySearchIndex<T> {
  // 按唯一 ID 去重（保留首次出现的记录，不合并不同小区）
  const seenIds = new Set<string>();
  const indexed: IndexedEntry<T>[] = [];

  for (const entry of entries) {
    if (!entry || !entry.id || seenIds.has(entry.id)) continue;
    seenIds.add(entry.id);
    const aliasStrings = [
      ...(entry.aliases ?? []),
      ...(entry.members ?? []),
    ].filter((s): s is string => typeof s === "string" && s.trim().length > 0);
    const uniqueAliases = [...new Set(aliasStrings)];

      const nameText = indexText(entry.name);
      indexed.push({
        entry,
        normCity: normalizeCity(entry.city),
        normDistrict: normalizeDistrict(entry.district),
        normLen: nameText.norm.length,
        sortRank: 0,
        name: nameText,
        aliases: uniqueAliases.map(indexText),
        addressNorm: normalizeSearchTerm(entry.address ?? "").normalized,
      });
    }

    // 预计算中文词典序排名：查询排序时只做一次整数减法，0 次 Collator 与 normalize 调用
    const order = indexed.map((_, idx) => idx);
    order.sort((ia, ib) => {
      const cmp = zhCollator.compare(indexed[ia].entry.name, indexed[ib].entry.name);
      return cmp !== 0 ? cmp : indexed[ia].entry.id.localeCompare(indexed[ib].entry.id);
    });
    for (let rank = 0; rank < order.length; rank++) {
      indexed[order[rank]].sortRank = rank;
    }

    const queryPrefixes = buildQueryPrefixSets(entries);

  return {
    size: indexed.length,
    search(query: string, options: FuzzySearchOptions = {}): FuzzySearchMatch<T>[] {
      const baseTerm = normalizeSearchTerm(query);
      if (!baseTerm.normalized) return [];
      const normalFallbackTerms = queryFallbackTerms(baseTerm, queryPrefixes);
      const knownTerms = [baseTerm, ...normalFallbackTerms];
      const knownTermSet = new Set(knownTerms.map((term) => term.normalized));
      const weakTailTerms = weakAddressTailTerms(baseTerm, queryPrefixes, normalFallbackTerms)
        .filter((term) => !knownTermSet.has(term.normalized));
      const weakTailSet = new Set(weakTailTerms.map((term) => term.normalized));
      const attempts = [...knownTerms, ...weakTailTerms];

      // 原始查询有 exact/alias（>=90）时立即采用；包含/形近/弱匹配才尝试回退。
      // 回退结果必须更强（exact/alias 覆盖弱匹配；exact 可覆盖 contains，如「榴云新村小区」）。
      let attemptNo = 0;
      let baseHadResults = false;
      let baseTopScore = -1;
      let bestTopScore = -1;
      let bestResults: FuzzySearchMatch<T>[] | null = null;
      for (const term of attempts) {
      const isWeakTail = weakTailSet.has(term.normalized);
      const q = term.normalized;
      const qCanonical = term.canonical;
      const qLen = q.length;
      const qPinyin = term.hasCjk ? toPinyin(q) : null;
      const qSyllableToken = qPinyin && qPinyin.syllables.length > 0
        ? `|${qPinyin.syllables.join("|")}|`
        : "";
      const isRepeatedGibberish = term.isLatinOnly && REPEATED_GIBBERISH_RE.test(q);

      // 城市与行政区：严格硬过滤（PRD §5.3）
      const filterCity = options.city ? normalizeCity(options.city) : "";
      const filterDistrict = options.district
        ? normalizeDistrict(options.district)
        : "";

      // PRD §4.2(5) & §7.2: 词长 1-2 不启用通用编辑距离；3-5 允许距离 <= 1；>= 6 允许距离 <= 2
      const maxEditDist = qLen <= 2 ? 0 : qLen <= 5 ? 1 : 2;

      interface RankedCandidate {
        entry: T;
        score: number;
        reason: FuzzyMatchReason;
        matchedText: string;
        charSimilarity: number;
        lenDiff: number;
        sortRank: number;
        /** 同分时候选是否精确命中查询全拼（如「华会公寓」→「华汇公寓」huahui），用于压过普通编辑距离。 */
        pinyinExact: boolean;
        /** 地址型查询是否与候选地址完全相等（整条地址比「地址包含」更强）。 */
        addressExact: boolean;
      }

      const results: RankedCandidate[] = [];
      // 地址型查询的判定与具体候选无关，提到循环外，避免每个候选重复跑正则。
      const addressQuery = term.hasCjk && q.length >= 4 && ADDRESS_LIKE_QUERY_RE.test(q);

      for (const item of indexed) {
        if (filterCity && item.normCity !== filterCity) {
          continue;
        }
        if (filterDistrict && item.normDistrict !== filterDistrict) {
          continue;
        }

        let bestScore = 0;
        let bestReason: FuzzyMatchReason | null = null;
        let bestText = item.name.raw;
        let bestLatinTarget = "";
        let hasExactPinyin = false;
        // 街道/门牌类查询长度>=4 且与某小区地址完全一致时，同分优先于「地址包含」与「名称包含」。
        // 短道路名（如「新华路」）不启用，避免把「新华路一号」换成只写路名的地址。
        const addressExact = addressQuery && Boolean(item.addressNorm) && item.addressNorm === q;

        const consider = (
          score: number,
          reason: FuzzyMatchReason,
          matchedText: string,
          latinTarget = "",
        ): void => {
          if (
            score > bestScore ||
            (score === bestScore &&
              latinTarget &&
              (!bestLatinTarget ||
                Math.abs(latinTarget.length - qLen) < Math.abs(bestLatinTarget.length - qLen)))
          ) {
            bestScore = score;
            bestReason = reason;
            bestText = matchedText;
            if (latinTarget) bestLatinTarget = latinTarget;
          }
        };

        // 1. 标准名精确匹配 (100)
        if (item.name.norm === q) {
          consider(100, "exact", item.name.raw);
        }

        // 2. 别名/成员精确匹配 (95)
        if (bestScore < 95) {
          for (const alias of item.aliases) {
            if (alias.norm === q) {
              consider(95, "alias", alias.raw);
              break;
            }
          }
        }

        // 3. 常见形近/通用字匹配 (85)
        if (bestScore < 85 && term.hasCjk && qLen >= 2) {
          if (item.name.canonical === qCanonical && item.name.norm !== q) {
            consider(85, "similar_char", item.name.raw);
          } else {
            for (const alias of item.aliases) {
              if (alias.canonical === qCanonical && alias.norm !== q) {
                consider(85, "similar_char", alias.raw);
                break;
              }
            }
          }
        }

        // 4. 包含匹配 (80)
        if (bestScore < 80) {
          if (item.name.norm.includes(q)) {
            consider(80, "contains", item.name.raw);
          } else {
            let aliasHit = false;
            for (const alias of item.aliases) {
              if (alias.norm.includes(q)) {
                consider(80, "contains", alias.raw);
                aliasHit = true;
                break;
              }
            }
            if (!aliasHit && qLen >= 3 && item.addressNorm && item.addressNorm.includes(q)) {
              consider(80, "contains", item.entry.address ?? item.name.raw);
            }
          }
        }

        // 5. 编辑距离匹配（75 for dist<=1, 60 for dist<=2；三字名漏中间一字如「尚园->尚景园」归入 60）
        if (bestScore < 75 && term.hasCjk) {
          if (maxEditDist > 0) {
            const checkEdit = (target: IndexedText): void => {
              if (!target.norm) return;
              const d = levenshteinDistance(q, target.norm, maxEditDist);
              if (d === 1) {
                consider(75, "edit_distance_1", target.raw);
              } else if (d === 2 && maxEditDist >= 2) {
                consider(60, "edit_distance_2", target.raw);
              }
            };
            checkEdit(item.name);
            if (bestScore < 75) {
              for (const alias of item.aliases) {
                checkEdit(alias);
                if (bestScore >= 75) break;
              }
            }
          } else if (qLen === 2 && bestScore < 75) {
            // 精准补齐三字小区名漏中间一字（如「尚园」->「尚景园」），不影响四字及以上（如「紫花」不误命中「紫竹花苑」）。
            // PRD 中编辑距离1=75；此前给 60 会被同音(70)/包含(80)压过，现按 75 对齐，reason 仍是 edit_distance_1。
            if (
              item.name.norm.length === 3 &&
              item.name.norm[0] === q[0] &&
              item.name.norm[2] === q[1]
            ) {
              consider(75, "edit_distance_1", item.name.raw);
            } else {
              for (const alias of item.aliases) {
                if (
                  alias.norm.length === 3 &&
                  alias.norm[0] === q[0] &&
                  alias.norm[2] === q[1]
                ) {
                  consider(75, "edit_distance_1", alias.raw);
                  break;
                }
              }
            }
          }
        }

        // 6. 拼音匹配（全拼/同音字 70，首字母 50；支持多音字、音节边界校验与同音前缀/去后缀召回）
        // 中文查询即使已有编辑距离(75)命中，也继续识别「全拼精确命中」用于同分 tie-break：
        // 「华会公寓」→「华汇公寓」与「华飞公寓」同为编辑距离 1，但前者 huahui 完全同音，应排前。
        const pinyinGate = term.hasCjk ? 80 : 70;
        if (bestScore < pinyinGate) {
          if (term.hasCjk && bestScore >= 70 && qPinyin) {
            // 已有编辑距离1(75)等候选时，全拼70分不会改变分数，只做轻量「完整同音」识别供同分 tie-break，
            // 不再跑完整拼音召回（显著降低热路径开销）。
            const full = qPinyin.full;
            // 完整同音必然等长（少数字母/多音字除外，但本路径只做同分 tie-break），先比长度可跳过绝大多数候选。
            const sameLength = item.name.norm.length === qLen
              || item.aliases.some((alias) => alias.norm.length === qLen);
            if (sameLength && (
              (item.name.norm.length === qLen && item.name.variants.some((v) => v.full === full))
              || item.aliases.some((alias) => alias.norm.length === qLen && alias.variants.some((v) => v.full === full))
            )) {
              hasExactPinyin = true;
            }
          } else {
          const checkPinyin = (target: IndexedText): void => {
            if (term.isLatinOnly && qLen >= 2) {
              for (const v of target.variants) {
                if (v.full === q) {
                  hasExactPinyin = true;
                  consider(70, "pinyin_full", target.raw, v.full);
                  return;
                }
                if (qLen >= 4 && !isRepeatedGibberish) {
                  const idx = v.full.indexOf(q);
                  if (idx !== -1 && v.boundaryFlags[idx] === 1) {
                    consider(70, "pinyin_full", target.raw, v.full);
                  }
                }
                if (
                  v.initials === q ||
                  (!isRepeatedGibberish &&
                    (v.initials.startsWith(q) || v.coreInitials.startsWith(q)))
                ) {
                  consider(50, "pinyin_initials", target.raw, v.initials);
                }
              }
            } else if (term.hasCjk && qPinyin && qLen >= 2 && qSyllableToken) {
              for (const v of target.variants) {
                const fullEqual = Boolean(v.full && v.full === qPinyin.full);
                if (fullEqual) hasExactPinyin = true;
                if (
                  fullEqual ||
                  v.strippedSyllableJoined === qSyllableToken ||
                  (qLen >= 3 && v.syllableJoined.includes(qSyllableToken))
                ) {
                  consider(70, "pinyin_full", target.raw, v.full);
                  return;
                }
              }
            }
          };

          checkPinyin(item.name);
          if (bestScore < pinyinGate) {
            for (const alias of item.aliases) {
              checkPinyin(alias);
              if (bestScore >= 70 && bestLatinTarget.length === qLen) break;
            }
          }
          }
        }

        if (bestReason !== null && bestScore > 0) {
          let sim: number;
          let lenDiff: number;
          if (term.isLatinOnly && bestLatinTarget) {
            // 拉丁拼音查询应与目标拼音串比较相似度和长度差，避免 14 字母全拼错误偏爱 14 字长工程名
            sim = charSimilarityScore(q, bestLatinTarget);
            lenDiff = Math.abs(bestLatinTarget.length - qLen);
          } else if (bestReason === "pinyin_full" && qPinyin && bestLatinTarget) {
            sim = Math.max(
              charSimilarityScore(q, item.name.norm),
              charSimilarityScore(qPinyin.full, bestLatinTarget),
            );
            lenDiff = Math.abs(item.normLen - qLen);
          } else {
            sim = charSimilarityScore(q, item.name.norm);
            lenDiff = Math.abs(item.normLen - qLen);
          }
          results.push({
            entry: item.entry,
            score: bestScore,
            reason: bestReason,
            matchedText: bestText,
            charSimilarity: sim,
            lenDiff,
            sortRank: item.sortRank,
            pinyinExact: hasExactPinyin,
            addressExact,
          });
        }
      }

      // PRD §5.2 排序规则（0 次运行时 normalize 与 0 次 Collator 调用）：
      results.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        // 同分时，精确同音（查询全拼 == 候选全拼）优先于普通编辑距离/形近候选。
        if (a.pinyinExact !== b.pinyinExact) return Number(b.pinyinExact) - Number(a.pinyinExact);
        // 地址型查询同分时，完整地址精确命中优先于地址/名称部分包含。
        if (a.addressExact !== b.addressExact) return Number(b.addressExact) - Number(a.addressExact);
        if (Math.abs(b.charSimilarity - a.charSimilarity) > 1e-6) {
          return b.charSimilarity - a.charSimilarity;
        }
        if (a.lenDiff !== b.lenDiff) return a.lenDiff - b.lenDiff;
        return a.sortRank - b.sortRank;
      });

      if (results.length > 0) {
        const defaultLimit = qLen <= 2 ? 20 : 50;
        const limit = options.limit ?? defaultLimit;
        const sliced = limit > 0 ? results.slice(0, limit) : results;
        const mapped = sliced.map(({ entry, score, reason, matchedText, charSimilarity }) => ({
          entry,
          score,
          reason,
          matchedText,
          charSimilarity,
        }));
        const topScore = results[0].score;
        // 完整全拼命中（查询恰好等于本名/别名/成员的拼音，而不是更长拼音串里的前缀）按 exact 级看待；
        // 这样 pudongxinquhuajiayuan 会选「华佳苑 huajiayuan」而不是「浦东新区华夏金桂苑 pudongxinquhua…」。
        const exactPinyin = term.isLatinOnly && results[0].reason === "pinyin_full"
          && isExactPinyinHit(results[0].entry, term.normalized);
        const rankScore = exactPinyin ? Math.max(topScore, 90) : topScore;
        if (attemptNo === 0) {
          baseHadResults = true;
          baseTopScore = topScore;
          // exact/alias 或完整全拼直接采用，不做回退。
          if (topScore >= 90 || exactPinyin) return mapped;
          // 原始查询只有 contains/形近/弱匹配时先保留它；后续回退结果必须更强才会覆盖。
          bestTopScore = rankScore;
          bestResults = mapped;
        } else if (isWeakTail) {
          // 「小区名+12号/12弄」只有去掉尾巴后精确命中真实小区/别名时才采用；不采用其模糊命中。
          // 原查询已有编辑距离1(75)/包含(80)的强候选时保留原候选，避免把「通河二村-6号」的号段记录
          // 降级成泛化的「通河二村」，也保证既有 dropMid 等指标不回退。
          if (rankScore >= 90 && rankScore > bestTopScore && baseTopScore < 75) {
            bestTopScore = rankScore;
            bestResults = mapped;
          }
        } else if (
          rankScore > bestTopScore
          && (!baseHadResults || (rankScore >= 90 && (baseTopScore < 80 || isSuffixOnlyFallback(baseTerm.normalized, term.normalized))))
        ) {
          // 已有 contains/形近(>=80) 命中时，只有「原查询去末尾小区/花园后缀」得到的 strong 回退才能覆盖；
          // 避免「上海大花园」被剥成「大花园」后抢走「上海大花园小区」的 contains；同时让「榴云新村小区」优先于长工程名。
          bestTopScore = rankScore;
          bestResults = mapped;
        }
        if (bestTopScore >= 100) break;
      }
      attemptNo += 1;
      }
      return bestResults ?? [];
    },
  };
}

export function searchCommunities<T extends CommunityEntry>(
  entries: readonly T[],
  query: string,
  options?: FuzzySearchOptions,
): FuzzySearchMatch<T>[] {
  return createFuzzySearchIndex(entries).search(query, options);
}

// ---------------------------------------------------------------------------
// 6. 匹配字符高亮（PRD §6.2，输出经过 HTML 转义的安全标记）
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return String(value ?? "").replace(
    /[&<>"']/gu,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c] ?? c,
  );
}

interface CharReading {
  full: string;
  init: string;
}

/** 单个字符（NFKC 后）的所有可能读音；标点/空白返回空数组（匹配时视为透明）。 */
function readingsOfNorm(norm: string): CharReading[] {
  if (!norm) return [];
  if (norm.length === 1 && CJK_RE.test(norm)) {
    return polyphoneOptions(norm).map((s) => ({ full: s, init: s[0] ?? "" }));
  }
  // 拉丁字母/数字（含 Ⅱ→ii 这类 NFKC 展开）：每个字母自成一个首字母单位
  return [{ full: norm, init: norm }];
}

/**
 * 在 chars 上找一段连续区间，使其读音（按 full 或 init）依次拼成 q。
 * 起点必须落在字符边界；全拼允许最后一个音节只写前缀（如 sha 命中 shang）。
 * 返回 [起始字符下标, 结束字符下标]（闭区间）。
 */
function matchPinyinRun(
  readings: readonly CharReading[][],
  q: string,
  key: "full" | "init",
): [number, number] | null {
  const n = readings.length;
  const walk = (i: number, pos: number, start: number, last: number): [number, number] | null => {
    if (pos === q.length) return [start, last];
    if (i >= n) return null;
    const opts = readings[i];
    if (opts.length === 0) return walk(i + 1, pos, start, last);
    for (const opt of opts) {
      const piece = opt[key];
      if (!piece) continue;
      if (q.startsWith(piece, pos)) {
        const hit = walk(i + 1, pos + piece.length, start < 0 ? i : start, i);
        if (hit) return hit;
      } else if (key === "full") {
        const rest = q.slice(pos);
        if (rest.length > 0 && piece.startsWith(rest)) return [start < 0 ? i : start, i];
      }
    }
    return null;
  };
  for (let s = 0; s < n; s++) {
    if (readings[s].length === 0) continue;
    const hit = walk(s, 0, -1, -1);
    if (hit) return hit;
  }
  return null;
}

/** 最长公共连续子串（按字符），返回 normJoined 上的 [起, 止) 偏移。 */
function longestCommonRun(text: string, q: string): [number, number] | null {
  let best = 0;
  let bestEnd = 0;
  let prev = new Int32Array(q.length + 1);
  for (let i = 1; i <= text.length; i++) {
    const curr = new Int32Array(q.length + 1);
    for (let j = 1; j <= q.length; j++) {
      if (text[i - 1] === q[j - 1]) {
        curr[j] = prev[j - 1] + 1;
        if (curr[j] > best) {
          best = curr[j];
          bestEnd = i;
        }
      }
    }
    prev = curr;
  }
  return best > 0 ? [bestEnd - best, bestEnd] : null;
}

export function highlightMatchedText(text: string, query: string): string {
  const source = String(text ?? "");
  const term = normalizeSearchTerm(query);
  if (!source || !term.normalized) return escapeHtml(source);

  const chars = [...source];
  const flags = new Uint8Array(chars.length);
  const q = term.normalized;
  const normChars = chars.map((ch) => normalizeSearchTerm(ch).normalized);
  const normJoined = normChars.join("");

  /** 把 normJoined 上的 [from, to) 偏移映射回原字符并打标。 */
  const flagOffsets = (from: number, to: number): void => {
    let offset = 0;
    for (let i = 0; i < chars.length; i++) {
      const len = normChars[i].length;
      if (len > 0 && offset + len > from && offset < to) flags[i] = 1;
      offset += len;
    }
  };

  const flagRun = (run: [number, number] | null): boolean => {
    if (!run) return false;
    for (let i = run[0]; i <= run[1]; i++) flags[i] = 1;
    return true;
  };

  let done = false;

  // 1) 连续子串（忽略大小写、全半角、标点空白）
  const exactIdx = normJoined.indexOf(q);
  if (exactIdx !== -1) {
    flagOffsets(exactIdx, exactIdx + q.length);
    done = true;
  }

  // 2) 形近字：按 canonical 做连续子串
  if (!done && term.hasCjk) {
    const canonJoined = canonicalizeSimilarChars(normJoined);
    const idx = canonJoined.indexOf(term.canonical);
    if (idx !== -1) {
      flagOffsets(idx, idx + term.canonical.length);
      done = true;
    }
  }

  const readings = chars.map((_, i) => readingsOfNorm(normChars[i]));

  // 3) 拉丁查询：全拼 / 首字母（支持多音字、按音节边界对齐）。
  //    两条都可能命中时取覆盖字符更多的一条：例如 "sh" 对「上海花园」，
  //    全拼前缀只能亮「上」，首字母完整命中应亮「上海」。
  //    查询回退新增的全拼后缀（xiaoqu）与城市/区县前缀（shanghai/pudong…）也要能高亮：
  //    先试原查询/去后缀，再从后部找与目标全拼对齐的片段（shanghaishangjingyuan → shangjingyuan）。
  if (!done && term.isLatinOnly) {
    const tryRun = (text: string): [number, number] | null => {
      if (!text) return null;
      const fullRun = matchPinyinRun(readings, text, "full");
      const initRun = matchPinyinRun(readings, text, "init");
      return fullRun && initRun
        ? (initRun[1] - initRun[0] > fullRun[1] - fullRun[0] ? initRun : fullRun)
        : fullRun ?? initRun;
    };
    let best: [number, number] | null = null;
    const considerRun = (run: [number, number] | null): void => {
      if (run && (!best || run[1] - run[0] > best[1] - best[0])) best = run;
    };

    const bases: string[] = [q];
    let stripped = q;
    for (let round = 0; round < 2; round += 1) {
      const next = stripped.replace(QUERY_LATIN_SUFFIX_RE, "");
      if (next === stripped) break;
      stripped = next;
      bases.push(stripped);
    }

    for (const base of bases) considerRun(tryRun(base));
    // 城市/区县全拼前缀（shanghai / pudong / minhang…）在查询开头时，目标全拼位于后部；
    // 尝试各个后缀片段，取覆盖目标字符最多的一条。必须覆盖 >=2 个字，
    // 避免 shanghaishangjingyuan 对「上海大花园」只凭末尾 yuan 亮一个「园」。
    if (!best) {
      let suffixBest: [number, number] | null = null;
      for (const base of bases) {
        for (let start = 1; start < base.length; start += 1) {
          const slice = base.slice(start);
          if (slice.length < 2) break;
          const run = tryRun(slice);
          if (run && run[1] - run[0] + 1 >= 2 && (!suffixBest || run[1] - run[0] > suffixBest[1] - suffixBest[0])) {
            suffixBest = run;
          }
        }
      }
      best = suffixBest;
    }
    done = flagRun(best);
  }

  // 4) 中文查询的同音/近音：用查询自己的全拼去对齐，得到连续区间
  if (!done && term.hasCjk) {
    const qFull = toPinyin(q).full;
    done = flagRun(matchPinyinRun(readings, qFull, "full"));
  }

  // 5) 兜底：只高亮最长公共连续片段（≥2 字），避免整句里散落的单字乱亮
  if (!done) {
    const run = longestCommonRun(normJoined, q);
    if (run && (run[1] - run[0] >= 2 || q.length <= 2)) {
      flagOffsets(run[0], run[1]);
    }
  }

  // 被标点/空白隔开的两段高亮合并成一段，避免 <mark> 被切碎
  for (let i = 1; i < chars.length - 1; i++) {
    if (flags[i] === 0 && normChars[i] === "" && flags[i - 1] === 1) {
      let j = i;
      while (j < chars.length && normChars[j] === "" && flags[j] === 0) j++;
      if (j < chars.length && flags[j] === 1) for (let k = i; k < j; k++) flags[k] = 1;
    }
  }

  let html = "";
  let inMark = false;
  for (let i = 0; i < chars.length; i++) {
    const marked = flags[i] === 1;
    if (marked && !inMark) {
      html += '<mark class="loc-hl">';
      inMark = true;
    } else if (!marked && inMark) {
      html += "</mark>";
      inMark = false;
    }
    html += escapeHtml(chars[i]);
  }
  if (inMark) html += "</mark>";
  return html;
}
