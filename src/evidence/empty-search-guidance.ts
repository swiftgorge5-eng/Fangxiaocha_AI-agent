/**
 * 小区查询无匹配结果时的意图诊断与资料库覆盖范围引导（关联 BUG-007）。
 *
 * 覆盖用例与已知残余风险：
 * 1. 跨城查询识别：覆盖“北京市朝阳区”“天通苑（北京）”“北京天通苑”等显式外地查询；
 *    豁免“南京西路”“北京东路”“四川北路”“重庆南路”等道路名，以及“北京大厦”“南京大楼”“武汉公寓”等本地通用楼宇名；
 *    无法确定归属时保守返回 null（残余风险：未列入常见城市表的小城市名，或外地确以“某城大厦”命名且未带“市”字的查询不会触发跨城提示）。
 * 2. 门牌/期数后缀剥离：覆盖“3期 / 三期”、名称与数字间空格、“XX号楼802室”等后缀；
 *    仅在调用方确认核心词有匹配记录时给出改搜建议。
 * 3. 动态范围说明：城市名与记录条数均由调用方传入；缺失有效条数时，other_city_in_query 与 shanghai_unrecorded 文案不展示数字，
 *    district_filtered 仍保留 allDistrictCount；同时声明“未收录不等于房源没有风险”。
 */

export type EmptySearchKind =
  | "district_filtered"
  | "other_city_in_query"
  | "core_term_suggestion"
  | "shanghai_unrecorded";

export interface EmptySearchDiagnosisInput {
  query: string;
  city: string;
  totalRecords: number;
  district?: string;
  allDistrictCount?: number;
  /** 回调检查剥离后缀后的核心词在当前城市资料库中能命中多少个小区组 */
  countCoreMatches?: (coreQuery: string) => number;
}

export interface EmptySearchDiagnosis {
  kind: EmptySearchKind;
  title: string;
  explanation: string;
  scopeNotice: string;
  detectedCity?: string;
  suggestedQuery?: string;
  suggestedCount?: number;
}

const OTHER_CITIES = [
  "北京", "天津", "重庆", "广州", "深圳", "杭州", "南京", "苏州",
  "成都", "武汉", "西安", "长沙", "郑州", "青岛", "宁波", "厦门",
  "合肥", "无锡", "福州", "济南", "大连", "沈阳", "哈尔滨", "昆明",
  "佛山", "东莞", "珠海", "海口", "三亚", "南昌", "贵阳", "太原",
  "石家庄", "长春", "南宁", "兰州", "乌鲁木齐", "呼和浩特", "银川", "西宁", "拉萨",
] as const;

/** 上海常见以城市/省份命名的道路与水系后缀（如南京西路、北京东路、四川北路、重庆南路、苏州河） */
const SHANGHAI_ROAD_OR_GEO_RE =
  /^(?:(?:东|南|西|北|中)?(?:路|街|道|支路|大道|高架|弄|巷|里弄)|河|江|泾|浜|港|湾|桥)/u;

/**
 * 本地常见以城市二字直接冠名的单体楼宇/住宅通名（如北京大厦、南京大楼、武汉公寓）：
 * 无“市”字且无独立专名隔离时无法确定是否跨城，保守不判跨城。
 */
const LOCAL_TWO_CHAR_BUILDING_RE =
  /^(?:大厦|大楼|公寓|新村|花园|花苑|小区|名邸|公馆|家园|佳苑|雅苑|豪庭|豪园|山庄|别墅|广场|中心|商城|商场|商厦|市场|市民|百货|饭店|宾馆|酒店|医院|学校|中学|小学|幼儿园|大学|学院|银行|影城|大戏院|剧院|会馆)/u;

const LOCAL_ONE_CHAR_BUILDING_RE =
  /^[里坊苑园楼馆院阁轩居邸府](?:$|[\s·\-—、，,（(0-9一二三四五六七八九十东中西南北a-zA-Z号栋幢座弄单元室层期])/u;

const BRACKET_OPEN_TAIL_RE = /[（(【\[〔]\s*$/u;
const BRACKET_CLOSE_HEAD_RE = /^\s*市?\s*[）)】\]〕]/u;
const WORD_BOUNDARY_BEFORE_RE = /[\s·\-—、，,（(【\[〔/]$/u;
const SHORT_LEAD_IN_PREFIX_RE =
  /^[\s·\-—、，,/:：]*(?:请问|帮我|我想|想)?(?:我|住|住在|在|位于|去|查|查询|查看|查下|查一下|搜|搜索|搜下|搜一下|找|找下|找一下|看|看看|看下|看一下|问|问问|问下|问一下){1,3}(?:的)?[\s·\-—、，,/:：]*$/u;
const LEADING_SEP_RE = /^[\s·\-—、，,/]+/u;

/**
 * 检测查询词是否明确指向上海以外城市；
 * 若属于上海道路名、本地通用楼宇名（如北京大厦/南京大楼/武汉公寓）或语境无法确定，则返回 null。
 */
export function detectOutOfShanghaiCity(query: string): string | null {
  const raw = String(query ?? "").trim();
  if (!raw || raw.includes("上海")) return null;

  for (const city of OTHER_CITIES) {
    let pos = raw.indexOf(city);
    while (pos !== -1) {
      const before = raw.slice(0, pos);
      const after = raw.slice(pos + city.length);
      const hasAllowedPrefix =
        pos === 0 || (before.length <= 12 && SHORT_LEAD_IN_PREFIX_RE.test(before));

      // 1. 括号显式标注城市：如“天通苑（北京）”“天通苑(北京市)”
      if (BRACKET_OPEN_TAIL_RE.test(before) && BRACKET_CLOSE_HEAD_RE.test(after)) {
        return city;
      }

      // 2. 显式带“市”行政区划词：如“北京市朝阳区”“我在北京市朝阳区”（排除“市场/市民”）
      if (
        after.startsWith("市") &&
        !after.startsWith("市场") &&
        !after.startsWith("市民") &&
        (hasAllowedPrefix || WORD_BOUNDARY_BEFORE_RE.test(before))
      ) {
        return city;
      }

      // 3. 词首或“我/在/查/搜/找/看/问”等短引导词后出现城市名 + 异地专名（排除道路水系与本地通用楼宇后缀）
      if (hasAllowedPrefix) {
        const afterClean = after.replace(LEADING_SEP_RE, "");
        if (
          afterClean &&
          !SHANGHAI_ROAD_OR_GEO_RE.test(afterClean) &&
          !LOCAL_TWO_CHAR_BUILDING_RE.test(afterClean) &&
          !LOCAL_ONE_CHAR_BUILDING_RE.test(afterClean) &&
          [...afterClean].length >= 2
        ) {
          return city;
        }
      }

      pos = raw.indexOf(city, pos + city.length);
    }
  }
  return null;
}

const TRAILING_SEP_RE = /[\s·\-—、，,]+$/u;
const SINGLE_TRAILING_NOISE_RE =
  /(?:[（(【\[][^）)】\]]{1,24}[）)】\]]|\d+\s*[-—~～]\s*\d+\s*(?:号楼|号|栋|幢|弄|支弄|单元|室|层|楼|座)?|(?:\d+|[一二三四五六七八九十百零]+)\s*(?:期|号楼|号|栋|幢|弄|支弄|单元|室|层|楼|座)|[a-zA-Z]\s*(?:座|栋|区|单元))$/u;

const MAX_EXTRACT_PASSES = 8;

/**
 * 剥离搜索词末尾附带的期数（含“3期/三期”）、楼栋号、单元号、室号或括号备注，提取核心小区名。
 * 采用单步尾部锚定循环，避免超长输入下的正则回溯。
 */
export function extractCoreCommunityQuery(query: string): string | null {
  const trimmed = String(query ?? "").trim();
  if (!trimmed || [...trimmed].length < 4) return null;

  let current = trimmed;
  for (let pass = 0; pass < MAX_EXTRACT_PASSES; pass++) {
    const withoutSep = current.replace(TRAILING_SEP_RE, "");
    const next = withoutSep.replace(SINGLE_TRAILING_NOISE_RE, "").replace(TRAILING_SEP_RE, "");
    if (!next || next === current) break;
    current = next;
  }

  if (current === trimmed || [...current].length < 2) return null;
  return current;
}

function normalizeCityDisplay(city: string): string {
  const base = String(city ?? "").trim().replace(/市$/u, "");
  return base ? `${base}市` : "当前城市";
}

function normalizeValidRecordCount(totalRecords: number): number | null {
  if (typeof totalRecords !== "number" || !Number.isFinite(totalRecords) || totalRecords <= 0) {
    return null;
  }
  return Math.floor(totalRecords);
}

export function diagnoseEmptySearch(input: EmptySearchDiagnosisInput): EmptySearchDiagnosis {
  const trimmed = String(input?.query ?? "").trim();
  const district = String(input?.district ?? "").trim();
  const allCount =
    typeof input?.allDistrictCount === "number" && Number.isFinite(input.allDistrictCount)
      ? Math.max(0, Math.floor(input.allDistrictCount))
      : 0;
  const cityLabel = normalizeCityDisplay(input?.city);
  const count = normalizeValidRecordCount(input?.totalRecords);

  const baseScope =
    count !== null
      ? `当前资料库仅收录${cityLabel}有公开新闻报道或政务披露的 ${count} 条历史问题记录（并非${cityLabel}所有小区完整名录）；未收录不等于房源没有风险。`
      : `当前资料库仅收录${cityLabel}有公开新闻报道或政务披露的历史问题记录（并非${cityLabel}所有小区完整名录）；未收录不等于房源没有风险。`;

  // 1. 优先判定跨城查询（避免选了行政区且模糊碰撞出全城计数时误报为行政区筛选拦截）
  const otherCity = detectOutOfShanghaiCity(trimmed);
  if (otherCity) {
    return {
      kind: "other_city_in_query",
      detectedCity: otherCity,
      title: `暂未收录${otherCity}的小区历史资料`,
      explanation:
        count !== null
          ? `检测到你输入了「${otherCity}」相关地名。当前历史资料库仅覆盖${cityLabel}（共 ${count} 条公开报道与政务记录），其他城市资料正在拓展中。`
          : `检测到你输入了「${otherCity}」相关地名。当前历史资料库仅覆盖${cityLabel}的公开报道与政务记录，其他城市资料正在拓展中。`,
      scopeNotice: "你仍可使用「上传房源照片分析」核查房屋室内的可见隐患与待核实事项。",
    };
  }

  // 2. 当前限定了行政区筛选，但在当前城市其他行政区存在匹配结果
  if (district && allCount > 0) {
    return {
      kind: "district_filtered",
      title: `${district}未检索到「${trimmed}」`,
      explanation: `当前筛选限定在「${district}」，但在${cityLabel}其他行政区共找到 ${allCount} 个名称相近的已收录小区。`,
      scopeNotice: baseScope,
    };
  }

  // 3. 带了期数/楼栋/房号后缀（如“仁恒河滨城 3期”“中远两湾城241号楼802室”），剥离后核心名在库内有命中
  const core = extractCoreCommunityQuery(trimmed);
  if (core && typeof input?.countCoreMatches === "function") {
    const coreCount = input.countCoreMatches(core);
    if (typeof coreCount === "number" && Number.isFinite(coreCount) && coreCount > 0) {
      const normalizedCoreCount = Math.floor(coreCount);
      return {
        kind: "core_term_suggestion",
        suggestedQuery: core,
        suggestedCount: normalizedCoreCount,
        title: `未精确匹配含门牌/后缀的「${trimmed}」`,
        explanation: `去掉楼栋或期数后缀后，「${core}」在${cityLabel}资料库中有 ${normalizedCoreCount} 个匹配小区。`,
        scopeNotice: baseScope,
      };
    }
  }

  // 4. 当前城市常规未收录小区
  return {
    kind: "shanghai_unrecorded",
    title: trimmed ? `暂未检索到「${trimmed}」的公开历史记录` : "暂未检索到匹配的公开历史记录",
    explanation:
      count !== null
        ? `当前资料库仅收录${cityLabel}有公开媒体报道或政务披露的历史问题案例（共 ${count} 条），并非${cityLabel}所有小区的完整名录。`
        : `当前资料库仅收录${cityLabel}有公开媒体报道或政务披露的历史问题案例，并非${cityLabel}所有小区的完整名录。`,
    scopeNotice:
      "未检索到仅代表本库暂无该小区的公开历史记录，不等于房源没有风险；若小区曾改名或分期名称不同，可点击「定位找小区」按位置查看周边关联记录。",
  };
}
