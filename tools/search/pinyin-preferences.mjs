/**
 * 小区/上海地名用字的优先读音（覆盖 pinyin-data 字典默认读音）。
 * 仅影响生成期的首选读音；多音字备选读音由字典与 pinyin-source.json 共同提供。
 */
export const PREFERRED_READINGS = Object.freeze({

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
  // 常见姓氏/地名读音，字典默认 báo 不适合做小区检索；与运行时 PINYIN_OVERRIDES 保持一致。
  薄: "bo",
});
