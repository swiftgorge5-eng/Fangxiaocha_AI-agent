import { createReportSessions, buildReportContext } from "./report-context.ts";
import { citationTitle, errorNotice, sendsOnEnter, statusText, consentText, replyScroll, localGuidance } from "./interaction.ts";
import "./page.css";

const general = ["看房时要注意些什么？","照片能看出甲醛吗？","怎么核实装修时间？","如何检查渗水？"];
const property = ["这套房子最需要注意什么？","哪些问题需要现场核实？","我应该问房东什么？","帮我整理一份看房检查清单。"];
const el = id => document.getElementById(id);

export function assistantUI({ icon, escapeHtml: e, preset, toast, refresh, active, lookup, returnToReport }) {
  const sessions = createReportSessions();
  let context, card, preview, composing = false, draft = "", position = 0;
  let generation = 0;
  const expanded = new Set();
  let restoreCitation;
  const view = sessions.view;
  const pending = () => view().turns.at(-1)?.status === "pending";

  function leave() {
    generation++;
    composing = false;
    preview = undefined;
    position = el("xc-scroll")?.scrollTop ?? position;
    sessions.cancel();
  }
  function resetUI() {
    expanded.clear();
    restoreCitation = undefined;
    generation++;
    draft = "";
    position = 0;
    preview = undefined;
  }
  function ordinary() {
    if (card) resetUI();
    sessions.general();
    card = context = undefined;
  }
  function bind(report) {
    const previous = view().id;
    const data = sessions.openReport(report);
    if (view().id !== previous) resetUI();
    context = data.ready ? data : undefined;
    if (!data.ready && data.reason !== "sample") {
      ordinary();
      toast("该报告没有可用的照片观察，请使用普通咨询。");
      return false;
    }
    card = data.ready ? {
      title: report.title || "当前房源", photos: report.photos.length,
      rooms: [...new Set(Object.values(data.targets).map(t => t.room))].join("、"),
      status: statusText(data.status, data.insufficient, data.binding.analysisIntegrity?.fallbackCount),
    } : { title: "样板间演示" };
    return true;
  }
  function remove(id) {
    if (context?.binding.reportId === id) ordinary();
    sessions.removeReport(id);
  }
  function redraw(bottom = false) {
    if (!active()) return;
    const scroll = el("xc-scroll");
    if (scroll) position = scroll.scrollTop;
    refresh();
    const next = el("xc-scroll");
    if (bottom) next.scrollTop = next.scrollHeight;
  }

  async function checkedReport() {
    if (!context) return true;
    const ticket = generation, binding = context.binding;
    let report;
    try { report = await lookup(binding.reportId); }
    catch {
      if (ticket === generation && active()) {
        remove(binding.reportId);
        redraw();
        toast("无法确认报告，请重新打开看房记录。");
      }
      return false;
    }
    if (ticket !== generation || !active()) return false;
    const latest = buildReportContext(report);
    if (!latest.ready || latest.binding.reportId !== binding.reportId || latest.binding.revision !== binding.revision) {
      remove(binding.reportId);
      redraw();
      toast("报告已更新或删除，原引用已失效。请重新打开报告。");
      return false;
    }
    return report;
  }
  function resolve(ids) {
    if (!context) return null;
    const { id: scope, epoch } = view();
    return sessions.resolve({ scope, epoch, revision: context.binding.revision, ids });
  }
  function contextCard() {
    if (!card) return "";
    return `<section class="xc-context">
      <div><strong>${e(card.title)}</strong><button data-x="unlink">${context?"解除关联":"普通咨询"}</button></div>
      ${context?`<p>${card.photos} 张照片 · 摘要涉及${e(card.rooms)}</p><small>${e(card.status)}</small>`:"<p>仅使用本地预设回答，不发送任何模型请求。</p>"}
      ${context?.insufficient?"<p>仅在本地提供一般建议，不发送问题或报告。</p>":""}
      <div class="xc-links"><button data-x="report">${icon("eye")} 查看报告</button>
      ${context&&!context.insufficient?'<button data-x="summary">查看将发送的信息</button>':""}</div></section>`;
  }
  function referenceIds(turn) {
    // Local links explain the report's limits. Never record them as model citations.
    if (context?.insufficient && turn?.status==="preset") return Object.keys(context.targets);
    return turn?.citations;
  }
  function references(turn, index) {
    const ids = referenceIds(turn);
    if (!ids?.length) return "";
    const targets = resolve(ids);
    if (!targets) return "";
    const open = expanded.has(index);
    const rows = targets.map((t,i)=>`<button data-x="cite" data-turn="${index}" data-item="${i}">
        <b>${e(citationTitle(t))}</b><span>${e(t.state==="unknown"?"此项无法判断，不能作为事实依据":t.phenomenon || t.limitation || "此项无法判断")}</span>${icon("arrow")}</button>`);
    return `<div class="xc-references"><small>${context.insufficient?"报告限制":"参考依据"} · ${rows.length} 条 · 仅供核实</small>
      ${rows[0]}${rows.length > 1 ? `<button data-x="toggle" data-turn="${index}" aria-controls="xc-more-${index}" aria-expanded="${open}">${open?"收起其余依据":"查看其余 "+(rows.length-1)+" 条依据"}</button>
      <div id="xc-more-${index}" ${open?"":"hidden"}>${rows.slice(1).join("")}</div>` : ""}</div>`;
  }
  function thread(v) {
    return v.turns.map((turn,i) => {
      const { question, status, answer } = turn;
      const last = i === v.turns.length-1;
      let reply;
      if (status === "pending") reply = '<div class="xc-wait" role="status"><span class="spinner"></span>正在等待回答…</div>';
      else if (status === "failed") reply = `<div class="xc-error" role="alert">${last?errorNotice(v.error,v.reason):"上次请求未成功。"}
        ${last?'<button data-x="retry">重新尝试</button>':""}</div>
        <div class="message bot"><span class="message-label">本地预设回答 · 未使用报告</span>${e(preset(question))}</div>`;
      else if (status === "cancelled") reply = '<p class="xc-muted">已停止回答</p>';
      else reply = `<div class="message bot"><span class="message-label">${status==="model"?"小查 · AI 回答":v.binding.kind==="sample"?"样板间演示 · 本地预设回答":"本地预设回答"}</span>${e(answer)}${references(turn,i)}</div>`;
      return `<div class="message user">${e(question)}</div>${reply}`;
    }).join("");
  }
  function page() {
    const v = view(), busy = pending(), empty = !v.turns.length;
    const prompts = context ? [...property] : [...general];
    const room = context && Object.values(context.targets).find(t => t.state==="present" && t.room!=="未分类")?.room;
    if (room) prompts.splice(1,0,room+"的照片里有哪些线索？");
    return `<div class="xc-toolbar"><span>${card ? (context?"房源咨询":"本地演示"):"普通咨询"}</span>
      <button data-x="new">${icon("plus")}新对话</button><button data-x="clear" ${empty&&!draft?"disabled":""}>清空</button></div>
      ${contextCard()}
      <div id="xc-scroll" tabindex="0" aria-label="对话内容">
      ${empty&&!card?`<div class="xc-intro"><div class="assistant-mark">${icon("spark")}</div>
        <div class="page-intro"><h1 lang="en">Ask <em>Xiaocha.</em></h1><p>我可以帮你解读房源报告、分析照片线索，也能为你整理看房清单。</p></div></div>`:""}
      <details class="xc-prompts" ${empty?"open":""}><summary>${empty?"试试这样问":"快捷提问"}</summary>
        ${prompts.map(q=>`<button data-x="prompt" ${busy?"disabled":""}><span>${e(q)}</span>${icon("arrow")}</button>`).join("")}</details>
      <div id="chat-log" aria-live="polite">${thread(v)}</div></div>
      <form id="chat-form" class="xc-compose">
        <div><textarea id="chat-input" rows="1" maxlength="400" placeholder="输入你的看房问题" aria-label="输入你的看房问题" ${busy?"readonly":""}></textarea>
        <output id="xc-count"></output></div>
        ${busy?'<button type="button" data-x="stop">停止</button>':`<button id="xc-send" type="submit" aria-label="发送" disabled>${icon("arrow")}</button>`}</form>
      <small class="xc-foot">${v.binding.kind==="sample"?"样板间仅作演示":"刷新页面后，对话将清空 · AI 回答仅供参考"}</small>
      <dialog id="xc-dialog" class="dialog" aria-labelledby="xc-title"></dialog>`;
  }
  function modal(title, content, buttons) {
    const dialog = el("xc-dialog");
    dialog.innerHTML = `<h2 id="xc-title">${title}</h2>${content}<div class="xc-actions">${buttons}</div>`;
    dialog.oncancel = () => { preview = undefined; };
    dialog.showModal();
  }
  const cancelButton = '<button class="btn secondary" data-x="dismiss">取消</button>';
  function request(q, retry = false) {
    if (pending() || !q.trim() || preview) return;
    draft = q;
    el("chat-input").value = q;
    resize();
    try {
      const guidance = localGuidance(!!context?.insufficient,q,preset);
      if (guidance || view().binding.kind === "sample") {
        sessions.preset(q,guidance ?? preset(q));
        draft = "";
        redraw(true);
        return;
      }
      preview = retry ? sessions.prepareRetry() : sessions.prepare(q);
    } catch {
      toast("请检查字数，并移除联系方式、地址或图片等敏感内容。");
      return;
    }
    const body = preview.body;
    modal("确认发送给 AI",`<p>${e(consentText(body.history.length/2,context ? card.title : undefined))}</p>
      <div class="xc-question">${e(body.question)}</div>
      ${body.history.length?`<details><summary>查看近期对话</summary>${body.history.map(m=>`<p>${m.role==="user"?"你":"小查"} · ${e(m.text)}</p>`).join("")}</details>`:""}
      ${context?`<details><summary>查看将发送的报告摘要</summary>${summaryMarkup()}</details>`:""}
      <p>请勿输入个人敏感信息。AI 回答仅供参考，重要情况请现场核实。</p>`,
      cancelButton+'<button class="btn" data-x="approve">确认发送</button>');
  }
  async function approve() {
    if (!preview) return;
    const approved = preview;
    const button = el("xc-dialog").querySelector('[data-x="approve"]');
    if (button.disabled) return;
    button.disabled = true;
    if (!(await checkedReport()) || preview !== approved) { button.disabled = false; return; }
    preview = undefined;
    el("xc-dialog").close();
    const job = sessions.submit(approved);
    const ticket = generation;
    redraw(true);
    const stop = document.querySelector('[data-x="stop"]');
    if (stop) stop.focus({preventScroll:true});
    const result = await job;
    if (ticket !== generation || result==="stale" || !active()) return;
    if (context && !(await checkedReport())) return;
    if (ticket !== generation || !active()) return;
    if (result==="model") draft = "";
    const scroller = el("xc-scroll");
    const follow = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 2;
    const restoreInput = document.activeElement === stop || document.activeElement === el("chat-input");
    redraw();
    const log = el("xc-scroll");
    if (follow) {
      const users = log.querySelectorAll(".message.user");
      const user = users[users.length - 1];
      const top = log.getBoundingClientRect().top;
      log.scrollTop = replyScroll(log.scrollTop,log.clientHeight,user.getBoundingClientRect().top-top,
        user.nextElementSibling.getBoundingClientRect().top-top,el("chat-log").lastElementChild.getBoundingClientRect().bottom-top);
    }
    (follow && restoreInput ? el("chat-input") : log).focus({preventScroll:true});
  }
  function resize() {
    const input = el("chat-input");
    input.style.height = "auto";
    input.style.height = Math.min(120,input.scrollHeight)+"px";
    el("xc-count").textContent = input.value.length+"/400";
    if (el("xc-send")) el("xc-send").disabled = !input.value.trim();
    el("main").querySelector('[data-x="clear"]').disabled = !draft && !view().turns.length;
  }
  function summaryMarkup() {
    const notice = context.preview.split("\n")[0];
    const items = context.binding.summary.evidence.map(({room,fact}) =>
      `<li><b>${e(room)}</b> · ${e(fact.startsWith(notice) ? fact.slice(notice.length).replace("程序补齐，没有有效观察","此项没有有效的照片观察") : fact)}</li>`).join("");
    const explanation = card.status + (notice.includes("无法逐项区分") ? "。部分项目无法区分是缺少分析，还是照片本身无法判断" : "");
    return `<p>${e(explanation)}。${context.omitted ? "另有 "+context.omitted+" 条未选入。" : ""}</p>
      <ol class="xc-summary">${items}</ol>`;
  }
  async function handle(button) {
    const x = button.dataset.x;
    if (x==="prompt") request(button.textContent.trim());
    if (x==="approve") await approve();
    if (x==="dismiss") { preview=undefined; el("xc-dialog").close(); el("chat-input").focus(); }
    if (x==="retry") request(view().turns.at(-1).question,true);
    if (x==="stop") { leave(); redraw(); el("chat-input").focus({preventScroll:true}); }
    if (x==="toggle") {
      const index = Number(button.dataset.turn);
      const list = el(button.getAttribute("aria-controls"));
      if (list.hidden) expanded.add(index); else expanded.delete(index);
      list.hidden = !expanded.has(index);
      button.setAttribute("aria-expanded",String(!list.hidden));
      button.textContent = list.hidden ? "查看其余 "+list.childElementCount+" 条依据" : "收起其余依据";
    }
    if (x==="summary") modal("将发送的报告摘要",summaryMarkup(),'<button class="btn" data-x="dismiss">知道了</button>');
    if (x==="unlink") { leave(); ordinary(); redraw(); el("xc-scroll").scrollTop=0; }
    if (x==="clear" || x==="new") {
      modal(x==="clear"?"清空当前对话？":"新建对话？",`<p>${x==="clear"?"删除本次消息和草稿，留在当前对话。":"结束当前对话并删除消息和草稿，重新开始。"}${card?"仍关联「"+e(card.title)+"」。":""}其他对话不受影响。</p>`,
        cancelButton+`<button class="btn" data-x="reset" data-kind="${x}">确定</button>`);
    }
    if (x==="reset") {
      resetUI();
      if (button.dataset.kind==="clear") sessions.clear(); else sessions.newConversation();
      refresh();
      el("chat-input").focus({preventScroll:true});
    }
    if (x==="report" || x==="cite") {
      const report = await checkedReport();
      if (!report || !button.isConnected) return;
      let target;
      if (x==="cite") {
        const ids = referenceIds(view().turns[Number(button.dataset.turn)]);
        target = ids && resolve(ids)?.[Number(button.dataset.item)];
        if (!target) return toast("引用已失效，请重新打开报告。");
      }
      restoreCitation = target && `[data-x="cite"][data-turn="${button.dataset.turn}"][data-item="${button.dataset.item}"]`;
      leave();
      returnToReport(report,target);
    }
  }
  function mount() {
    const input = el("chat-input");
    input.value = draft;
    resize();
    input.oninput = () => {
      const log = el("xc-scroll");
      const atEnd = log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
      draft = input.value;
      resize();
      if (atEnd) log.scrollTop = log.scrollHeight;
    };
    input.addEventListener("compositionstart", () => { composing = true; });
    input.addEventListener("compositionend", () => { composing = false; });
    input.onkeydown = event => {
      if (sendsOnEnter(event,composing)) { event.preventDefault(); request(input.value); }
    };
    el("chat-form").onsubmit = event => { event.preventDefault(); if (!composing) request(input.value); };
    el("main").querySelectorAll("[data-x],#xc-dialog").forEach(node => {
      node.onclick = event => {
        const button = event.target.closest("[data-x]");
        if (button && !button.disabled) void handle(button);
      };
    });
    el("xc-scroll").scrollTop = position;
    if (restoreCitation) {
      // navigate() focuses main immediately after mount.
      const button = document.querySelector(restoreCitation);
      queueMicrotask(() => button?.focus({preventScroll:true}));
    }
    restoreCitation = undefined;
  }
  return { page, mount, leave, bind, ordinary, remove };
}
