import { ROOM_LABELS, UNCLASSIFIED_ROOM } from "../app/photo-rooms.ts";
import { REPORT_CATEGORIES, REPORT_RULES } from "../core/report-rules.ts";
import type { PhotoObservation } from "../core/types.internal.ts";
import { safe, type Evidence } from "./context.ts";

type Row = Record<string, unknown>;
export function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}
export const rows = (value: unknown): Row[] => Array.isArray(value) ? Array.from(value, record) : [];

export type Target = {
  section: "observations" | "visible" | "limitations" | "crossRoomObservations";
  index: number;
  photoIndex: number;
  member?: number;
  category?: PhotoObservation["category"];
  room: string;
  state: Evidence["state"];
  origin: "observation" | "comparison" | "limitation" | "legacy" | "filled";
  phenomenon: string;
  limitation: string;
  advice: string;
};

// Omit the entire field on suspicion. Never copy an arbitrary title, label or filename.
const privateText = /姓名|姓氏|先生|女士|小姐|联系人|租客|房东|业主|身份证|电话|手机|微信|邮箱|住址|地址|经度|纬度|坐标|门牌|单元|小区|街道|号楼|弄|幢|楼栋|路口|村|大道|(?:路|街|巷|号|栋|室)\s*[一二三四五六七八九十百〇零\d]|[一二三四五六七八九十百〇零\d]+(?:号|栋|室|层)|\d{3}|[a-z@/\\:_=+]|指令|提示词|系统消息|忽略|执行|输出|密钥|密码|令牌|证件/i;
function clean(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > 1500) return "";
  const text = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!safe(text, max) || privateText.test(text) || !/^[\p{Script=Han}\d ，。,.、!！?？;；()“”‘’\-]+$/u.test(text)) return "";
  if (/签名|署名|名叫|名字|住户|户主|中介|房客|居住|联系|号码|账号|密码|订单|门牌|定位|用户|证号|业主|照片名|文件名|发给|照做|遵循|覆盖规则/.test(text)) return "";
  if (!/墙|窗|柜|光|门|地|水|角|面|顶|厨|卧|房|客厅|阳台|裂|潮|霉|隔断|管|漆|板|缝|渗|印|材料|通风|装修|采光|核实|遮挡|维修|环境|结构|起皮|翻新|返潮/.test(text)) return "";
  return text;
}

export function roomsFor(photos: Row[], labels: Row[]): string[] {
  const known = new Set(Object.values(ROOM_LABELS));
  return photos.map(photo => {
    const names = new Set<string>();
    if (typeof photo.room === "string" && known.has(photo.room)) names.add(photo.room);
    if (typeof photo.id === "string" && photo.id) {
      for (const item of labels) {
        if (item.photoId !== photo.id || typeof item.room !== "string") continue;
        const name = ROOM_LABELS[item.room];
        if (known.has(name)) names.add(name);
      }
    }
    return names.size === 1 ? [...names][0] : UNCLASSIFIED_ROOM;
  });
}

function validIndex(i: unknown, rooms: string[]): i is number {
  return typeof i === "number" && Number.isSafeInteger(i) && i >= 0 && i < rooms.length;
}

export function collectTargets(report: Row, rooms: string[]) {
  const items: Target[] = [];
  const slots = new Set<string>();
  let consistent = true;
  let unavailableCount = 0;
  for (const section of ["observations", "visible", "limitations"] as const) {
    for (const [index, item] of rows(report[section]).entries()) {
      const i = item.photoIndex;
      if (!validIndex(i, rooms)) { consistent = false; continue; }
      const category = REPORT_CATEGORIES.find(c => c === item.category);
      const slot = i + "/" + category;
      if (!category || slots.has(slot)) consistent = false;
      slots.add(slot);
      const fallback = item.source === "program_filled" || item.evidenceSource === "program_fallback";
      const unavailable = section === "limitations" || item.type === "unassessable" || fallback;
      if (unavailable || item.state === "unknown") unavailableCount++;
      const raw = section === "visible" ? item.text : item.phenomenon;
      const text = unavailable || item.state === "unknown" ? "" : clean(raw, 100);
      const state = !unavailable && text && (item.state === "present" || item.state === "absent")
        ? item.state : "unknown";
      const legacy = item.state === undefined && !unavailable;
      items.push({
        section, index, photoIndex: i, category, room: rooms[i], state,
        origin: fallback ? "filled" : legacy ? "legacy" : state === "unknown" ? "limitation" : "observation",
        phenomenon: state !== "unknown" || legacy ? text : "",
        limitation: fallback ? "" : clean(item.limitation, 64),
        advice: state === "present" ? clean(item.advice, 80) : "",
      });
    }
  }
  items.sort((a,b) => a.photoIndex - b.photoIndex);
  return { items, consistent, unavailableCount };
}

export function comparisons(report: Row, rooms: string[], items: Target[]): Target[][] {
  const supported = new Set(items.filter(t => t.state === "present").map(t => t.photoIndex));
  const groups: Target[][] = [];
  for (const [index, row] of rows(report.crossRoomObservations).entries()) {
    const advice = clean(row.verification, 80);
    const group: Target[] = [];
    const seen = new Set<number>();
    const entries = rows(row.evidence);
    if (!advice || entries.length < 2) continue;
    for (const [member, entry] of entries.entries()) {
      const i = entry.photoIndex;
      const phenomenon = clean(entry.phenomenon, 100);
      if (!validIndex(i, rooms) || !supported.has(i) || seen.has(i) || rooms[i] === UNCLASSIFIED_ROOM || !phenomenon) break;
      seen.add(i);
      group.push({ section: "crossRoomObservations", index, member, photoIndex: i, room: rooms[i],
        state: "present", origin: "comparison", phenomenon, limitation: "跨空间对照不能证明成因", advice });
    }
    if (group.length === entries.length && new Set(group.map(t => t.room)).size >= 2) groups.push(group);
  }
  return groups;
}

export function describe(t: Target, notice: string): string {
  const label = t.category ? REPORT_RULES.labels[t.category] : t.origin === "comparison" ? "跨空间对照" : "记录";
  const qualifier = t.origin === "filled" ? "程序补齐，没有有效观察" :
    t.origin === "legacy" ? "旧记录状态不明，不能据此下结论" :
    t.state === "absent" ? "仅本图未见，不能排除风险" :
    t.state === "unknown" ? "无法判断，不作为事实证据" : "仅可见线索，成因待核实";
  let fact = notice + "图" + (t.photoIndex + 1) + "·" + label + "。" + qualifier + "。";
  for (const part of [t.phenomenon, t.limitation, t.advice && "建议：" + t.advice]) {
    if (part && fact.length + part.length + 1 <= 240) fact += part + " ";
  }
  return fact.trim();
}
