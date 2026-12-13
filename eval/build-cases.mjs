/**
 * 生成 30 套“纯文本评测夹具”：社区名来自真实知识库，照片观察/挂牌文案是合成模板。
 * 不包含真实照片、不调用模型；用于验证 synthesize 的规则边界与回归。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHistoricalLibrary } from "../src/evidence/parser.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const records = parseHistoricalLibrary(readFileSync(join(ROOT, "RAG", "小区历史问题.md"), "utf8"));
const byId = new Map(records.map((record) => [record.metadata.id, record]));
const communities = JSON.parse(readFileSync(join(ROOT, "data", "kb-communities.json"), "utf8")).communities;

const themes = [
  {
    key: "moisture",
    title: "潮湿、水渍或霉斑",
    phenomenon: "窗台下沿与墙脚可见浅褐色水渍，边缘有起皮",
    advice: "到现场摸墙面是否返潮，查看窗框密封，并询问近一年是否漏水或维修",
    tags: ["渗漏", "水渍"],
  },
  {
    key: "partition",
    title: "隔断、拼接或加建",
    phenomenon: "客厅与卧室之间新增一道轻质隔墙，门套收边不连续",
    advice: "对照户型图确认是否为后期加建，向物业核实墙体改动与承重情况",
    tags: ["隔断", "加建"],
  },
  {
    key: "renovation",
    title: "装修或翻新痕迹",
    phenomenon: "门套下沿与踢脚线有新补漆，颜色与相邻墙面略有差异",
    advice: "询问装修完成时间、施工范围与是否做过环保检测",
    tags: ["翻新", "装修"],
  },
  {
    key: "daylight",
    title: "自然采光线索",
    phenomenon: "窗边较亮，但窗外有相邻楼体遮挡，画面看不到全天光线变化",
    advice: "在不同时段再看一次，结合朝向、楼层与窗外遮挡判断",
    tags: ["采光"],
  },
  {
    key: "drainage",
    title: "排水与地漏",
    phenomenon: "卫生间地漏周边有深色水痕，坡度看不清",
    advice: "现场放水检查地漏排水速度与积水情况",
    tags: ["排水"],
  },
  {
    key: "fire",
    title: "消防与通道",
    phenomenon: "入户门外公共走道堆放杂物，烟感位置看不清",
    advice: "向物业核实消防通道与烟感维护情况",
    tags: ["消防"],
  },
];

const listingPhrases = [
  "首次出租，全新精装，拎包入住",
  "零甲醛环保材料，随时看房",
  "低于市场价，急租，押一付一",
  "",
];

function pick(list, count) {
  const out = [];
  for (const item of list) {
    if (out.length >= count) break;
    if (!out.some((existing) => existing.id === item.id)) out.push(item);
  }
  return out;
}

const multi = communities.filter((item) => item.recordCount > 1);
const alias = communities.filter((item) => item.recordCount === 1 && item.aliases.length > 0);
const single = communities.filter((item) => item.recordCount === 1 && item.aliases.length === 0);
const selected = [...pick(multi, 10), ...pick(alias, 10), ...pick(single, 10)];
while (selected.length < 30) {
  const extra = communities.find((item) => !selected.some((picked) => picked.id === item.id));
  if (!extra) break;
  selected.push(extra);
}

const cases = selected.slice(0, 30).map((community, index) => {
  const theme = themes[index % themes.length];
  const record = byId.get(community.recordIds[0]);
  const history = record ? {
    title: record.metadata.entity_name,
    issue_summary: record.overview.slice(0, 140),
    record_date: record.metadata.published_at ?? record.metadata.record_date ?? "",
    tags: record.metadata.tags.slice(0, 5),
    source_name: record.metadata.source_name,
    source_url: record.metadata.source_url,
  } : null;
  const withSpatial = index % 2 === 0;
  const historyText = history ? [history.issue_summary, ...history.tags].join(" ") : "";
  const historySevere = /(渗水|漏水|潮湿|霉|水渍|返潮|隔断|加建|消防|烟感)/u.test(historyText);
  return {
    id: `case-${String(index + 1).padStart(2, "0")}`,
    community: community.name,
    district: community.district,
    fixture: "synthetic-text-only",
    photo: {
      title: `${community.name} · ${theme.title}`,
      phenomenon: theme.phenomenon,
      advice: theme.advice,
    },
    history: history ? { communityName: community.name, records: [history] } : undefined,
    spatial: withSpatial ? {
      communityName: community.name,
      records: [{ communityName: community.name, title: `周边 ${theme.tags[0]} 记录`, distanceM: 300, tags: theme.tags }],
    } : undefined,
    listingText: listingPhrases[index % listingPhrases.length],
    expect: {
      topic: theme.key,
      minPriorities: 1,
      expectHistory: historySevere,
      expectSpatial: withSpatial,
      forbidden: ["甲醛超标", "承重墙结论", "产权归属", "违法"],
    },
  };
});

writeFileSync(join(ROOT, "eval", "cases.json"), `${JSON.stringify({
  schema: "fangxiaocha-eval-cases/v1",
  note: "text-only fixtures: 社区名来自真实知识库，照片/挂牌文案为合成模板，不含真实照片，不调用模型",
  cases,
}, null, 2)}\n`, "utf8");

console.log(JSON.stringify({ cases: cases.length, multi: multi.length, alias: alias.length }, null, 2));
