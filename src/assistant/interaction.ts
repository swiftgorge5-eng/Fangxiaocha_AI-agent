import type { Failure } from "./client.ts";
import type { Target } from "./evidence.ts";
import { REPORT_RULES } from "../core/report-rules.ts";

const notices: Record<Failure | "static" | "not-configured", string> = {
  "not-configured": "AI 服务尚未配置。",
  static: "当前站点没有助手接口。",
  unavailable: "AI 服务暂不可用。",
  network: "网络连接失败，请检查网络后重试。",
  timeout: "等待回答超时，请稍后重试。",
  "rate-limited": "请求过于频繁，请稍后再试。",
  cancelled: "已停止回答。",
  "invalid-request": "问题或摘要不符合要求，请修改后再试。",
  forbidden: "当前页面无法使用 AI 服务。",
  mismatch: "回答与本次请求不匹配，已丢弃。",
  "invalid-response": "回答格式异常，未能显示。",
  completion: "AI 回答未通过校验，已丢弃。请重新尝试。",
  connection: "手机未能连接房小查服务，请检查网络后重试。",
  gateway: "房小查服务没有返回预期的数据，请稍后再试。",
  upstream: "在线问答服务暂时无法返回回答，请稍后重试。",
};
export function errorNotice(error?: Failure, reason?: "not-configured" | "static") {
  return notices[reason ?? error ?? "upstream"];
}
export function sendsOnEnter(event: KeyboardEvent, composing: boolean) {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing && !composing && event.keyCode !== 229;
}
export function citationTitle(t: Target) {
  const category = t.category ? REPORT_RULES.labels[t.category] :
    t.section === "crossRoomObservations" ? "空间对照" : "照片记录";
  return "第 " + (t.photoIndex + 1) + " 张 · " + t.room + " · " + category;
}
export function anchor(t: Pick<Target, "section" | "index" | "member">) {
  return ["xc",t.section,t.index,t.member].filter(v => v !== undefined).join("-");
}

type Item = Record<string, unknown>;
// Only pair identical flat records across lists. Preserve both source positions
// even when a JSON round trip has broken shared object identity.
export function limitationRows(report: { observations?: Item[]; limitations?: Item[] }) {
  const result: { item: Item; keys: string[] }[] = [];
  const base = Array.isArray(report.limitations) ? report.limitations : [];
  const old = Array.isArray(report.observations) ? report.observations : [];
  base.forEach((item,index) => {
    if (item && typeof item === "object") result.push({ item, keys:[anchor({section:"limitations",index})] });
  });
  const originals = result.slice();
  old.forEach((item,index) => {
    if (item?.type !== "unassessable") return;
    const key = anchor({section:"observations",index});
    const fields = Object.keys(item);
    const match = originals.find(row => row.keys.length === 1 &&
      fields.length === Object.keys(row.item).length &&
      fields.every(k => (item[k] === null || typeof item[k] !== "object") &&
        Object.hasOwn(row.item,k) && row.item[k] === item[k]));
    if (match) match.keys.push(key);
    else result.push({item, keys:[key]});
  });
  return result;
}

export function uniqueTarget<T>(matches: ArrayLike<T>) {
  return matches.length === 1 ? matches[0] : null;
}

// Only a standalone greeting is local. Questions and follow-ups still use the model.
export function localGreeting(question: string) {
  if (/^(?:你好呀?|您好|嗨|哈喽|hello|hi)[！!。？?～~\s]*$/iu.test(question.trim())) {
    return "你好，我是小查。你可以问我看房时要检查什么，也可以打开一份看房报告，和我一起核对照片里的细节。";
  }
}

export function localGuidance(insufficient: boolean, question: string, preset: (q: string) => string) {
  if (!insufficient) return;
  const topic = /甲醛|空气|味道|气味|装修|潮湿|渗水|漏水|霉|水渍/.test(question) ? question : "看房";
  return "当前报告没有可供判断的照片观察，不能确认存在具体问题，也不能据此排除风险。你描述的情况需另行核实。\n\n一般看房建议（不代表本房情况）\n" + preset(topic);
}
export function statusText(status: string, insufficient: boolean, missing?: number) {
  const text = status === "partial" ? (missing ? "有 " + missing + " 项内容未能完成分析" : "部分内容未能完成分析") :
    status === "complete" ? "各项照片观察均已记录" :
    status === "legacy" ? "缺少分析统计，部分信息无法确认" : "分析记录是否完整暂时无法确认";
  return text + (insufficient ? " · 现有照片信息不足，暂时无法判断" : " · 仍需现场核实");
}

export function consentText(rounds: number, title?: string) {
  const report = title ? "及「" + title + "」的脱敏报告摘要" : "";
  return "为理解连续提问，小查会将你的问题、必要的近期对话" + report + "发送给 DeepSeek。" +
    (title ? "不会重新发送原始房源照片。" : "") +
    (rounds ? "本次包含最近 " + rounds + " 轮对话。" : "本次不含历史对话。");
}

// Viewport coordinates relative to the scroll container, measured after rendering.
export function replyScroll(current: number, height: number, userTop: number, replyTop: number, bottom: number) {
  if (bottom - userTop <= height - 12) return Math.max(0,current + bottom - height + 6);
  return Math.max(0,current + replyTop - 6);
}
