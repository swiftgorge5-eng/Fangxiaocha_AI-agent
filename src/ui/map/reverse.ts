/**
 * Turns an AMap reverse-geocode payload (plus nearby residential POIs) into the
 * four text fields the page uses. Pure functions: no DOM, no network, testable.
 *
 * 为什么要两路数据：
 * - 逆地理编码的 `aois` 只说明「这个点落在哪个面里」，它可能是小区，也可能是商场；
 *   而且 aois 没有 distance 字段，无法排序。
 * - `PlaceSearch` 按住宅类型搜出来的 POI 带准确距离，可以用来交叉验证。
 * 两者都指向同一个小区才认定为 area；否则退到 nearby（带距离）。
 */
import type { RegeocodeResult } from "./amap.ts";

export interface ResidentialPoi {
  name: string;
  distance: number;
  /** 高德分类，形如「商务住宅;住宅区;住宅小区」 */
  type?: string;
}

export interface PickedPlace {
  city: string;
  district: string;
  /** 小区名称；只取清洗后的核心名，可能为空 */
  communityName: string;
  address: string;
  /** 距离准星多少米；AOI 自带距离缺失时可能为 null */
  distance: number | null;
  /**
   * area   ：命中小区的面，可信度最高
   * nearby ：只有附近的住宅点，按距离提示
   * address：只拿到门牌地址，无法确认小区
   */
  precision: "area" | "nearby" | "address";
}

export const MAX_FIELD_LENGTH = 120;
/** 命中 AOI 时，住宅 POI 在这个距离内才算交叉验证通过 */
export const AREA_MATCH_RADIUS_M = 120;
/** 兜底用附近住宅 POI 时允许的最远距离；再远就不猜了 */
export const NEARBY_RADIUS_M = 200;

/** Strip entry/exit suffixes and characters that the input validator rejects. */
export function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[（(][^）)]{0,24}[）)]/gu, " ")
    .replace(/[<>\u0000-\u001f\u007f]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_FIELD_LENGTH);
}

/** 期数 / 方位 / 地块 / 楼栋形态 / 括号备注等“尾巴”：中远两湾城三期、金华苑南区、宝林六村西块、呼玛一村西南块、宝钢十村多层都是住宅。 */
const COMMUNITY_TAIL = "(?:\\s*(?:[（(][^）)]{0,12}[）)]|[一二三四五六七八九十百0-9]+期|[东西南北中]{0,2}[0-9]*[区块组团栋]|[A-Za-z][0-9]?[区块组团]?|[0-9]+|大楼|多层|高层|小高层|低层))*";
const COMMUNITY_SUFFIX_SOURCE = "小区|花园|花苑|家园|新村|雅苑|苑|园|院|湾|里|庭|府|坊|村|城|邸|居|寓|阁|轩|郡|墅|景|华庭|名邸|嘉园|世家|大家园|半岛|雅筑|河畔|新都|二村|三村|四村|五村|六村|七村|八村|九村|十村";
const COMMUNITY_SUFFIX = new RegExp(`(?:${COMMUNITY_SUFFIX_SOURCE})${COMMUNITY_TAIL}$`, "u");
/**
 * 高德常把小区名和门牌拼成一个 AOI：大桥小区长宁支路133弄、银河小区南码头路240弄、侨鑫公寓环城东路260弄。
 * 只接受「已知小区主体 + 2–10 个汉字的道路名 + 门牌」的形态，避免把「梅园东路100弄」这种纯路名当小区。
 */
const COMMUNITY_WITH_ADDRESS = new RegExp(
  `^(.*?(?:${COMMUNITY_SUFFIX_SOURCE}))[\\u4e00-\\u9fff]{2,10}(?:路|街|道|弄|巷)\\s*\\d+[^\\s]*$`,
  "u",
);

/**
 * 行政、商业、工程类名称：既不能当小区名，也不能作为 500m 命名的可信证据。
 * 尤其「人民政府」也以「府」结尾、「美丽家园」也以「家园」结尾，只看后缀会把它们误判成住宅。
 */
const NON_RESIDENTIAL_NAME = /(人民政府|政府|委员会|街道办|办事处|管理中心|党群服务中心|法院|检察院|公安|派出所|学校|小学|中学|大学|学院|幼儿园|医院|卫生院|护理院|养老院|颐养院|福利院|疗养院|商场|广场|大厦|中心|公园$|商城|批发|市场|停车场|(?:地铁站?|车站)$|(?:产业|工业|科技|创意|创业|企业|物流|农业|生态|文化|软件|动漫|设计|电商|众创|孵化|智慧|总部|商务|办公|易)园$|公司|银行|美丽家园|综合修缮|改造|工程|项目|地块)/u;
/** 只有通用后缀、没有具体小区名的名称（如「小区」「花园」「美丽家园」）。 */
const GENERIC_NAME = /^(小区|花园|花苑|家园|新村|雅苑|公寓|名苑|名园|苑|园|院|城|里|庭|府|坊|村|美丽家园|综合修缮|改造|工程|项目|地块)$/u;

export function isGenericPlaceName(name: string): boolean {
  const clean = cleanName(name);
  return clean.length > 0 && GENERIC_NAME.test(clean);
}

export function isAdministrativeOrGenericName(name: string): boolean {
  const clean = cleanName(name);
  return clean.length > 0 && (NON_RESIDENTIAL_NAME.test(clean) || isGenericPlaceName(clean));
}

/** AOI 是否像住宅：用来在拿不到住宅 POI 时，挡掉商场、写字楼、政府楼一类的面，以及只有通用后缀的空名。 */
export function looksResidential(name: string): boolean {
  const clean = cleanName(name);
  if (clean.length === 0 || isAdministrativeOrGenericName(clean)) return false;
  if (COMMUNITY_SUFFIX.test(clean)) return true;
  const composite = COMMUNITY_WITH_ADDRESS.exec(clean);
  return Boolean(composite?.[1] && !isAdministrativeOrGenericName(composite[1]));
}

function overlapRatio(left: string, right: string): number {
  const a = new Set([...left]);
  const b = new Set([...right]);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const char of a) if (b.has(char)) shared += 1;
  return shared / Math.max(a.size, b.size);
}

/**
 * 两个名字是否在说同一个小区（只用于交叉验证，不是模糊搜索）。
 * 不裁掉「苑/家园/花园」这类词：那会把「曹杨雅苑」和「曹杨家园」误并成一个。
 */
export function sameCommunity(left: string, right: string): boolean {
  const a = cleanName(left);
  const b = cleanName(right);
  if (!a || !b) return false;
  if (a === b) return true;
  // 通用词（小区/花园/美丽家园/工程…）不能靠“包含”把不同主体并成一个。
  if (isAdministrativeOrGenericName(a) || isAdministrativeOrGenericName(b)) return false;
  // 两个字的短名歧义太大（如“浦江” vs “浦江颐城”），不做包含/相似度兜底。
  if (a.length < 3 || b.length < 3) return false;
  if (a.includes(b) || b.includes(a)) return true;
  // 等长但不同名：不再用字符集相似度兜底。
  // 否则「香樟苑 / 香樟园」这种一字之差会以 2/3 ≈ 0.67 被并成一个，
  // 把隔壁小区认成本小区——召回半径才 500 米，这种错并会让提示直接指错楼。
  if (a.length === b.length) return false;
  return overlapRatio(a, b) >= 0.6;
}

/** 高德的「住宅区」分类里混着商场、KTV、门牌号，靠名字再筛一遍。 */
const COMMERCIAL_HINT = /(广场|大厦|写字楼|商务|酒店|旅馆|青旅|宾馆|超市|便利店|商场|购物|影城|影院|餐厅|咖啡|银行|医院|学校|学院|大学|地铁|车站|停车场|俱乐部|会所|KTV|酒吧|美容|健身|中心|club)/iu;
/** 形如「潮州路536号」「礼尚路88弄」的是地址，不是小区。 */
const STREET_ADDRESS = /(路|街|道|弄|巷)\s*\d/u;
/** “XX路1455弄小区”这类以小区结尾的是真实小区名，不是裸门牌。 */
const ENDS_WITH_COMMUNITY = /(小区|新村|花园|家园|公寓)$/u;
/** 只有「住宅区 / 住宅小区」才算住宅；「商务住宅相关」是写字楼那类。 */
// 文字分类与数字 typecode 都支持：120300 住宅区 / 120301 别墅 / 120302 住宅小区；120303 宿舍不算。
const RESIDENTIAL_TYPE = /住宅小区|住宅区|住宅楼|别墅|^(?:120300|120301|120302)$/u;

/** 高德多分类 POI 用 `|` 分隔；只有全部分类都是住宅区/住宅小区才按住宅类型放行。 */
function isResidentialType(type: string): boolean {
  const parts = String(type ?? "").split("|").map((part) => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((part) => RESIDENTIAL_TYPE.test(part));
}

export function isResidentialPoi(poi: ResidentialPoi): boolean {
  const name = cleanName(poi.name);
  if (!name) return false;
  if (isAdministrativeOrGenericName(name)) return false;
  if (poi.type && !isResidentialType(poi.type)) return false;
  // 名称里带住宅主体时，允许「车站新村」「地铁家园」这类含商业词的社区名；裸「XX酒店/超市」仍挡掉。
  if (COMMERCIAL_HINT.test(name) && !looksResidential(name)) return false;
  if (STREET_ADDRESS.test(name) && !ENDS_WITH_COMMUNITY.test(name) && !looksResidential(name)) return false;
  return true;
}

function distanceOf(item: { distance?: string | number }): number {
  const raw = item.distance;
  const value = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
}

/**
 * 逆地理自带 POI 的弱提示也要过住宅过滤：它可能只是最近的便利店/酒店/商场，
 * 不能把商铺名当成小区名回填（PlaceSearch 返回的 type 是文字分类，逆地理 POI 可能是数字编码）。
 */
function isResidentialGeocodePoi(poi: { name?: string; type?: string }): boolean {
  const name = cleanName(poi?.name);
  if (!name) return false;
  if (isAdministrativeOrGenericName(name) || (COMMERCIAL_HINT.test(name) && !looksResidential(name))) return false;
  if (STREET_ADDRESS.test(name) && !ENDS_WITH_COMMUNITY.test(name) && !looksResidential(name)) return false;
  const type = typeof poi?.type === "string" ? poi.type : "";
  if (type && isResidentialType(type)) return true;
  // 文字形式的非住宅分类（含混合分类，如住宅+购物）直接否决；数字编码或无分类则看名字。
  if (type && type.split("|").some((part) => /[^\d;\s]/u.test(part.trim()))) return false;
  return looksResidential(name);
}

function nearestResidentialGeocodePoi(result: RegeocodeResult): string {
  const candidates = (Array.isArray(result.pois) ? result.pois : [])
    .filter(isResidentialGeocodePoi)
    .map((poi) => ({ name: cleanName(poi.name), distance: distanceOf(poi) }))
    .sort((left, right) => left.distance - right.distance);
  return candidates[0]?.name ?? "";
}

/** 一个点可能同时落在多个 AOI 里（商场/小区/道路面重叠）；返回全部清洗后的候选名。 */
function aoiNames(result: RegeocodeResult): string[] {
  const aois = Array.isArray(result.aois) ? result.aois : [];
  const names: string[] = [];
  for (const aoi of aois) {
    const name = cleanName(aoi?.name);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * @param result           逆地理编码结果（extensions: "all"）
 * @param residentialPois  PlaceSearch 按「住宅区」搜出来的点，已按距离升序
 */
export function resolvePlace(
  result: RegeocodeResult | null | undefined,
  residentialPois: readonly ResidentialPoi[] = [],
): PickedPlace | null {
  if (!result || typeof result !== "object") return null;

  const component = result.addressComponent ?? {};
  // 直辖市里 province 与 city 同名，优先城市字段，缺失时退回省份。
  const city = cleanName(component.city || component.province);
  const district = cleanName(component.district);
  const township = cleanName(component.township);
  const street = cleanName(result.formattedAddress);
  // formattedAddress 已含省市区与街道，再拼 township 会重复。
  const address = (street || township).slice(0, MAX_FIELD_LENGTH);

  const residentialList = [...residentialPois]
    .filter(isResidentialPoi)
    .sort((left, right) => distanceOf(left) - distanceOf(right));
  const residential = residentialList[0];
  const aoiCandidates = aoiNames(result);
  const canonicalAoi = aoiCandidates[0] ?? "";
  const geocodePoiName = nearestResidentialGeocodePoi(result);

  const base = { city, district, address };

  // 1) AOI 可信：
  //    a) 任一 AOI 与 120m 内某个住宅 POI 同名（AOI 顺序不保证把小区排第一）；
  //    b) 否则取第一个本身像住宅的 AOI（点确实落在该面内，比 188m 外的隔壁 POI 可信）；
  //    c) 都不满足才退到附近住宅 POI / 门牌。
  let aoiMatch: { name: string; poi: ResidentialPoi } | undefined;
  for (const poi of residentialList) {
    if (distanceOf(poi) > AREA_MATCH_RADIUS_M) break;
    const name = aoiCandidates.find((candidate) => sameCommunity(candidate, poi.name));
    if (name) {
      aoiMatch = { name, poi };
      break;
    }
  }
  // 两字地标（如「张园」）单凭「园」后缀不足以当小区；只有与住宅 POI 同名时才算 area。
  const residentialAoi = aoiMatch?.name
    ?? aoiCandidates.find((name) => [...name].length >= 3 && looksResidential(name))
    ?? "";
  if (residentialAoi) {
    return {
      ...base,
      communityName: residentialAoi,
      distance: aoiMatch ? distanceOf(aoiMatch.poi) : null,
      precision: "area",
    };
  }

  // 2) 兜底：附近的住宅点足够近才采用，并保留距离让用户自己判断。
  const residentialDistance = residential ? distanceOf(residential) : Number.POSITIVE_INFINITY;
  if (residential && residentialDistance <= NEARBY_RADIUS_M) {
    return {
      ...base,
      communityName: cleanName(residential.name),
      distance: Math.round(residentialDistance),
      precision: "nearby",
    };
  }

  // 3) 只有逆地理编码自带的兴趣点，没有距离信息，只作弱提示。
  if (!canonicalAoi && !residential && geocodePoiName) {
    return { ...base, communityName: geocodePoiName, distance: null, precision: "nearby" };
  }

  // 什么都没拿到时不要伪造一个空地点。
  if (!city && !district && !address) return null;
  return { ...base, communityName: "", distance: null, precision: "address" };
}

/** Backwards-compatible single-argument form. */
export function placeFromRegeocode(result: RegeocodeResult | null | undefined): PickedPlace | null {
  return resolvePlace(result, []);
}

/** Filled only when the picker found something usable; never invents a value. */
export function hasUsablePlace(place: PickedPlace | null): place is PickedPlace {
  return Boolean(place && (place.communityName || place.district));
}
