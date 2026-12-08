/**
 * 构建期脚本：扫描知识库中出现的全部汉字，生成紧凑的静态「音节 -> 汉字串」映射表与多音字表。
 *
 * 用法：
 *   node tools/search/build-pinyin.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");

const PINYIN_BOUNDARIES = [
  ["a", "阿"], ["ai", "哎"], ["an", "安"], ["ang", "肮"], ["ao", "凹"],
  ["ba", "八"], ["bai", "掰"], ["ban", "扳"], ["bang", "邦"], ["bao", "包"],
  ["bei", "杯"], ["ben", "奔"], ["beng", "崩"], ["bi", "逼"], ["bian", "边"],
  ["biao", "标"], ["bie", "憋"], ["bin", "宾"], ["bing", "冰"], ["bo", "拨"], ["bu", "逋"],
  ["ca", "擦"], ["cai", "猜"], ["can", "餐"], ["cang", "仓"], ["cao", "操"],
  ["ce", "册"], ["cen", "参"], ["ceng", "曾"], ["cha", "叉"], ["chai", "拆"],
  ["chan", "搀"], ["chang", "昌"], ["chao", "抄"], ["che", "车"], ["chen", "尘"],
  ["cheng", "撑"], ["chi", "吃"], ["chong", "充"], ["chou", "抽"], ["chu", "初"],
  ["chuai", "揣"], ["chuan", "川"], ["chuang", "窗"], ["chui", "吹"], ["chun", "春"],
  ["chuo", "戳"], ["ci", "疵"], ["cong", "聪"], ["cou", "凑"], ["cu", "粗"],
  ["cuan", "汆"], ["cui", "崔"], ["cun", "村"], ["cuo", "搓"],
  ["da", "搭"], ["dai", "呆"], ["dan", "丹"], ["dang", "当"], ["dao", "刀"],
  ["de", "得"], ["dei", "得"], ["deng", "登"], ["di", "低"], ["dian", "颠"],
  ["diao", "刁"], ["die", "爹"], ["ding", "丁"], ["diu", "丢"], ["dong", "东"],
  ["dou", "都"], ["du", "督"], ["duan", "端"], ["dui", "堆"], ["dun", "敦"], ["duo", "多"],
  ["e", "鹅"], ["en", "恩"], ["er", "儿"],
  ["fa", "发"], ["fan", "帆"], ["fang", "方"], ["fei", "飞"], ["fen", "分"],
  ["feng", "风"], ["fo", "佛"], ["fou", "否"], ["fu", "夫"],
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
  ["lian", "联"], ["liang", "良"], ["liao", "撩"], ["lie", "列"], ["lin", "林"],
  ["ling", "拎"], ["liu", "溜"], ["long", "龙"], ["lou", "楼"], ["lu", "卢"],
  ["lv", "驴"], ["luan", "峦"], ["lue", "略"], ["lun", "抡"], ["luo", "罗"],
  ["ma", "妈"], ["mai", "埋"], ["man", "蛮"], ["mang", "忙"], ["mao", "猫"],
  ["me", "么"], ["mei", "眉"], ["men", "门"], ["meng", "蒙"], ["mi", "咪"],
  ["mian", "眠"], ["miao", "苗"], ["mie", "咩"], ["min", "民"], ["ming", "名"],
  ["miu", "谬"], ["mo", "摸"], ["mou", "谋"], ["mu", "模"],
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
  ["xi", "西"], ["xia", "瞎"], ["xian", "先"], ["xiang", "乡"], ["xiao", "肖"],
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
  ["zou", "邹"], ["zu", "租"], ["zuan", "钻"], ["zui", "嘴"], ["zun", "尊"], ["zuo", "作"],
];

const OVERRIDES = {
  紫: "zi", 竹: "zhu", 花: "hua", 苑: "yuan", 园: "yuan", 院: "yuan",
  中: "zhong", 远: "yuan", 两: "liang", 湾: "wan", 城: "cheng",
  浦: "pu", 江: "jiang", 颐: "yi", 尚: "shang", 荻: "di", 狄: "di", 泾: "jing",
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
  泊: "bo", 栖: "qi", 晟: "sheng", 璟: "jing", 蕰: "yun", 乾: "qian",
  玺: "xi", 玥: "yue", 宸: "chen", 珺: "jun", 瀚: "han", 澜: "lan",
  幢: "zhuang", 弄: "long", 街: "jie", 坊: "fang", 弄: "long",
};

const zhCollator = new Intl.Collator("zh-CN");
const sorted = [...PINYIN_BOUNDARIES].sort((a, b) => zhCollator.compare(a[1], b[1]));

function resolveChar(ch) {
  if (OVERRIDES[ch]) return OVERRIDES[ch];
  let lo = 0;
  let hi = sorted.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (zhCollator.compare(sorted[mid][1], ch) <= 0) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return sorted[ans]?.[0] ?? "";
}

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const s = html.indexOf(">", html.indexOf('id="knowledge"')) + 1;
const corpus = JSON.parse(html.slice(s, html.indexOf("</script>", s)));

const chars = new Set(Object.keys(OVERRIDES));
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
for (const ch of [...chars].sort((a, b) => a.codePointAt(0) - b.codePointAt(0))) {
  const py = resolveChar(ch);
  if (!py) continue;
  bySyllable.set(py, (bySyllable.get(py) ?? "") + ch);
}

const entries = [...bySyllable.entries()].sort(([a], [b]) => a.localeCompare(b));

const out = `/**
 * 构建期生成的静态汉字 -> 拼音映射表与地名多音字表（由 tools/search/build-pinyin.mjs 生成）。
 * 覆盖当前知识库全部小区/地址用字及高频同音字（共 ${chars.size} 字），初始化 O(1) 查表。
 */

export const CORPUS_SYLLABLE_CHARS: Readonly<Record<string, string>> = Object.freeze({
${entries.map(([py, str]) => `  ${py}: ${JSON.stringify(str)},`).join("\n")}
});

/** 常见小区/上海地名多音字：建索引时展开多条全拼与首字母路径，消除单音盲区。 */
export const POLYPHONE_SYLLABLES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  长: ["chang", "zhang"],
  重: ["zhong", "chong"],
  行: ["hang", "xing"],
  乐: ["le", "yue"],
  厦: ["sha", "xia"],
  朝: ["chao", "zhao"],
  莘: ["xin", "shen"],
  弄: ["long", "nong"],
  都: ["du", "dou"],
  盛: ["sheng", "cheng"],
  柏: ["bai", "bo"],
  调: ["tiao", "diao"],
  单: ["shan", "dan"],
  翟: ["zhai", "di"],
  区: ["qu", "ou"],
  乾: ["qian", "gan"],
});
`;

const targetPath = path.join(ROOT, "src/evidence/pinyin-table.ts");
fs.writeFileSync(targetPath, out, "utf8");
console.log(`✓ 已生成 ${targetPath}（覆盖 ${chars.size} 个汉字，${entries.length} 个音节，${Buffer.byteLength(out)} 字节）`);
