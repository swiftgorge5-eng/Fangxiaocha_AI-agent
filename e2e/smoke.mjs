/**
 * 端到端浏览器冒烟测试（基于内置 Chrome DevTools Protocol，零额外 npm 依赖）。
 * 覆盖 8 条核心验收路径，并把截图输出到仓库外目录（默认 ../smoke/e2e-screenshots），不污染 git 仓库。
 *
 * 用法：node e2e/smoke.mjs [screenshotDir]
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = process.cwd();
const OUT = resolve(process.argv[2] || join(REPO, "..", "smoke", "e2e-screenshots"));
const WEB_PORT = 5197;
const CDP_PORT = 9446;

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error("未找到可用的 Chrome / Edge 可执行文件，可通过 CHROME_PATH 指定。");
}

mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];
let profileDir = "";

function cleanup() {
  for (const child of children) {
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        child.kill("SIGKILL");
      }
    } catch {}
  }
  if (profileDir) {
    try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  }
}

async function waitFor(fn, label, timeoutMs = 60000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    if (Date.now() - t0 > timeoutMs) throw new Error(`等待超时: ${label}`);
    await sleep(250);
  }
}

const report = { cases: [], layoutCheck393x852: null, pageErrors: [] };

try {
  const chromeBin = findBrowser();
  const vite = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--port", String(WEB_PORT), "--strictPort", "--host", "127.0.0.1"],
    { cwd: REPO, stdio: "ignore" },
  );
  children.push(vite);
  await waitFor(async () => (await fetch(`http://127.0.0.1:${WEB_PORT}/`)).ok, "vite dev server");

  profileDir = mkdtempSync(join(tmpdir(), "fangxiaocha-e2e-"));
  const chrome = spawn(
    chromeBin,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  children.push(chrome);

  const target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    return list.find((item) => item.type === "page");
  }, "CDP page target");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: ok, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : ok(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      report.pageErrors.push(
        `[exception] ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`,
      );
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      report.pageErrors.push(
        `[console.error] ${msg.params.args.map((a) => a.value ?? a.description).join(" ")}`,
      );
    }
  });
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalJs = async (body) => {
    const res = await send("Runtime.evaluate", {
      expression: `(async()=>{${body}})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  };

  async function shot(fileName) {
    await sleep(250);
    const res = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(OUT, fileName), Buffer.from(res.data, "base64"));
    return fileName;
  }

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: `http://127.0.0.1:${WEB_PORT}/` });
  await waitFor(() => evalJs(`return !!document.querySelector('#nav [data-tab="search"]')`), "app mount", 90000);
  await sleep(600);
  report.kb = await evalJs(`
    return {
      communities: window.HomeSafeKnowledge?.communities?.length ?? null,
      records: window.HomeSafeKnowledge?.records?.length ?? null,
      recordTotal: window.HomeSafeKnowledge?.manifest?.counts?.records ?? null
    };
  `);
  report.kbResources = await evalJs(`
    return performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => name.includes('/kb/'));
  `);
  assert.equal(
    report.kbResources.some((name) => name.endsWith('/kb/corpus.json')),
    false,
    "首屏不应加载完整 corpus",
  );

  // Case 6: 390x844 首页无横向溢出
  const overflow390 = await evalJs(`
    return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
  `);
  assert.ok(overflow390.scrollWidth <= overflow390.innerWidth, `390x844 overflow: ${JSON.stringify(overflow390)}`);
  report.cases.push({ id: 6, name: "390x844 首页无横向溢出", pass: true, detail: overflow390, screenshot: await shot("06-home-390x844.png") });

  // 额外补测 BUG-008：393x852 首页横向溢出检查
  await send("Emulation.setDeviceMetricsOverride", { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  const overflow393 = await evalJs(`
    return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
  `);
  report.layoutCheck393x852 = { home: overflow393 };

  // 切回 390x844 执行搜索 1~4
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await evalJs(`document.querySelector('#nav [data-tab="search"]').click();`);
  await waitFor(() => evalJs(`return !!document.getElementById('query')`), "search tab");

  async function submitSearch(query, district = "") {
    return evalJs(`
      document.querySelector('[data-action="clear-community-search"]')?.click();
      await new Promise(r=>setTimeout(r,100));
      document.querySelector('[data-search-district=""]')?.click();
      await new Promise(r=>setTimeout(r,100));
      ${district ? `document.querySelector('[data-search-district="${district}"]')?.click(); await new Promise(r=>setTimeout(r,100));` : ""}
      const input = document.getElementById('query');
      input.value = ${JSON.stringify(query)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('search-form').requestSubmit();
      await new Promise(r=>setTimeout(r,450));
      const card = document.querySelector('#search-results-root .loc-empty-card');
      return {
        title: card?.querySelector('h3')?.textContent?.trim() || '',
        buttons: card ? [...card.querySelectorAll('button')].map(b => b.textContent.trim()) : [],
        resultCards: document.querySelectorAll('#search-results-root .loc-card').length,
      };
    `);
  }

  // Case 1: 北京天通苑跨城
  const c1 = await submitSearch("北京天通苑");
  assert.match(c1.title, /暂未收录北京/u);
  report.cases.push({ id: 1, name: "北京天通苑跨城识别", pass: true, detail: c1, screenshot: await shot("01-beijing-tiantongyuan.png") });

  // Case 2: 浦东新区 + 北京天通苑仍判跨城
  const c2 = await submitSearch("北京天通苑", "浦东新区");
  assert.match(c2.title, /暂未收录北京/u);
  report.cases.push({ id: 2, name: "浦东+北京天通苑仍判跨城", pass: true, detail: c2, screenshot: await shot("02-pudong-beijing.png") });

  // Case 3: 中远两湾城241号楼802室 改搜并命中
  const c3 = await submitSearch("中远两湾城241号楼802室");
  assert.ok(c3.buttons.some((b) => b.includes("改搜「中远两湾城」")));
  const shot3 = await shot("03-zhongyuan-core-suggestion.png");
  const c3After = await evalJs(`
    document.querySelector('#search-results-root .loc-empty-card [data-example="中远两湾城"]').click();
    await new Promise(r=>setTimeout(r,400));
    return document.querySelectorAll('#search-results-root .loc-card').length;
  `);
  assert.ok(c3After >= 1, "点击改搜后应命中中远两湾城");
  report.cases.push({ id: 3, name: "中远两湾城241号楼802室改搜", pass: true, detail: { ...c3, afterClickCards: c3After }, screenshot: shot3 });

  // Case 4: 行政区筛选切全部
  const c4 = await submitSearch("中远两湾城", "浦东新区");
  assert.ok(c4.buttons.some((b) => b.includes("切换为全部区查看")));
  const shot4 = await shot("04-district-filter-switch.png");
  const c4After = await evalJs(`
    document.querySelector('#search-results-root .loc-empty-card [data-search-district=""]').click();
    await new Promise(r=>setTimeout(r,400));
    return document.querySelectorAll('#search-results-root .loc-card').length;
  `);
  assert.ok(c4After >= 1, "切回全部区后应显示中远两湾城");
  report.cases.push({ id: 4, name: "区筛选切全部", pass: true, detail: { ...c4, afterSwitchCards: c4After }, screenshot: shot4 });

  // Case 9: 同一小区的多条同地址记录聚合为一张卡
  const c9 = await submitSearch("2022年精品小区住宅修缮工程");
  const c9Titles = await evalJs(`
    return [...document.querySelectorAll('#search-results-root .loc-card .loc-title-row strong')]
      .map((el) => el.textContent.trim());
  `);
  const c9ExactCards = c9Titles.filter((title) => title === "2022年精品小区住宅修缮工程").length;
  report.cases.push({
    id: 9,
    name: "同一小区多记录聚合为一张卡",
    pass: c9ExactCards === 1,
    detail: { ...c9, titles: c9Titles, exactCards: c9ExactCards },
  });

  // Case 11: 同名不同地址 A/B：搜索打开 B、周边卡打开 A 都不能串记录
  const c11Search = await submitSearch("贝越佳园");
  const c11Cards = await evalJs(`
    return [...document.querySelectorAll('#search-results-root .loc-card')].map((card) => card.innerText);
  `);
  assert.ok(c11Cards.some((text) => text.includes("紫薇路 198 弄")), "搜索结果应显示 B 的地址");
  assert.ok(c11Cards.some((text) => text.includes("紫薇路 193 弄")), "搜索结果应显示 A 的地址");

  const c11B = await evalJs(`
    const cards = [...document.querySelectorAll('#search-results-root .loc-card')];
    const b = cards.find((card) => card.innerText.includes('紫薇路 198 弄'));
    b?.click();
    await new Promise(r=>setTimeout(r,2400));
    return {
      address: document.querySelector('.cr-hero p')?.textContent?.trim() || '',
      issueCount: document.querySelectorAll('.cr-card').length,
      nearby: [...document.querySelectorAll('.pa-spatial-item')].map((item) => item.innerText).slice(0, 6)
    };
  `);
  assert.ok(c11B.address.includes("198"), `B 报告地址错误: ${c11B.address}`);
  assert.equal(c11B.issueCount, 1, "B 报告只能有 B 自己的 1 条记录");
  assert.ok(c11B.nearby.some((text) => text.includes("贝越佳园（北）") && text.includes("193")), "B 的周边应单独列出 A 的地址");

  const c11A = await evalJs(`
    const a = [...document.querySelectorAll('.pa-spatial-item')].find((item) => item.innerText.includes('贝越佳园（北）'));
    a?.click();
    await new Promise(r=>setTimeout(r,2400));
    return {
      address: document.querySelector('.cr-hero p')?.textContent?.trim() || '',
      issueCount: document.querySelectorAll('.cr-card').length,
      nearby: [...document.querySelectorAll('.pa-spatial-item')].map((item) => item.innerText).slice(0, 6)
    };
  `);
  assert.ok(c11A.address.includes("193"), `A 报告地址错误: ${c11A.address}`);
  assert.equal(c11A.issueCount, 1, "A 报告只能有 A 自己的 1 条记录");
  assert.ok(c11A.nearby.some((text) => text.includes("贝越佳园（南）") && text.includes("198")), "A 的周边应单独列出 B 的地址");
  report.cases.push({ id: 11, name: "同名不同地址不串记录", pass: true, detail: { search: c11Cards, B: c11B, A: c11A } });

  // Case 5: 示例收藏后其他示例仍在，刷新后收藏保留且其他示例仍在
  await waitFor(() => evalJs(`
    const el = document.querySelector('#nav [data-tab="records"]');
    if (!el) return false;
    if (document.querySelectorAll('.visit-card').length < 2) el.click();
    return document.querySelectorAll('.visit-card').length >= 2;
  `), "records examples", 30000);
  await evalJs(`
    document.querySelector('[data-favorite="home-example-one"]').click();
    await new Promise(r=>setTimeout(r,500));
  `);
  const c5BeforeReload = await evalJs(`
    return {
      cards: document.querySelectorAll('.visit-card').length,
      favSaved: document.querySelector('[data-favorite="home-example-one"]')?.classList.contains('saved') || false,
    };
  `);
  assert.ok(c5BeforeReload.cards >= 2 && c5BeforeReload.favSaved, `收藏后示例应保留: ${JSON.stringify(c5BeforeReload)}`);
  await send("Page.reload");
  await waitFor(() => evalJs(`
    const el = document.querySelector('#nav [data-tab="records"]');
    if (!el) return false;
    if (document.querySelectorAll('.visit-card').length < 2) el.click();
    return document.querySelectorAll('.visit-card').length >= 2;
  `), "records after reload", 90000);
  await sleep(400);
  const c5AfterReload = await evalJs(`
    return {
      cards: document.querySelectorAll('.visit-card').length,
      favSaved: document.querySelector('[data-favorite="home-example-one"]')?.classList.contains('saved') || false,
    };
  `);
  assert.ok(c5AfterReload.cards >= 2 && c5AfterReload.favSaved, `刷新后收藏应保留且其他示例仍在: ${JSON.stringify(c5AfterReload)}`);
  report.cases.push({ id: 5, name: "示例收藏后其他示例仍在且刷新保留", pass: true, detail: { beforeReload: c5BeforeReload, afterReload: c5AfterReload }, screenshot: await shot("05-records-favorite-persisted.png") });

  // Case 8 & Case 7: 上传示例照片报告流程 + 报告页照片下方文字不左侧裁切 + 无静态通风评价
  await evalJs(`document.querySelector('#nav [data-tab="photo"]').click();`);
  await waitFor(() => evalJs(`return !!document.querySelector('[data-action="sample-upload"]')`), "photo upload tab");
  await evalJs(`
    document.querySelector('[data-action="sample-upload"]').click();
    await new Promise(r=>setTimeout(r,300));
    const listing = document.getElementById('listing-text');
    if (listing) {
      listing.value = '首次出租，零甲醛，4500元/月';
      listing.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('[data-action="analyze"]').click();
  `);
  await waitFor(() => evalJs(`return !!document.querySelector('.unified-report')`), "uploaded sample report", 15000);
  await sleep(500);
  const c8Detail = await evalJs(`
    const text = document.querySelector('.unified-report')?.innerText || '';
    const captions = [...document.querySelectorAll('.pa-gallery-caption, .photo-label')].map(el => {
      const r = el.getBoundingClientRect();
      return { cls: el.className, left: Math.round(r.left), sw: el.scrollWidth, cw: el.clientWidth, txt: el.textContent.trim().slice(0, 24) };
    });
    return {
      hasReport: true,
      hasVentilationClaim: /通风效率|通风良好|通风佳|通风较好|通风开阔/u.test(text),
      hasListingQuestion: /检测报告|月租/u.test(text),
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      captions,
    };
  `);
  assert.equal(c8Detail.hasVentilationClaim, false, "示例报告不应包含静态照片通风评价");
  assert.equal(c8Detail.hasListingQuestion, true, "挂牌文案应生成检测/租金问题");
  assert.ok(c8Detail.scrollWidth <= c8Detail.innerWidth, "上传示例报告不应横向溢出");
  for (const cap of c8Detail.captions) {
    assert.ok(cap.left >= 0 && cap.sw <= cap.cw + 1, `文字不应左侧裁切: ${JSON.stringify(cap)}`);
  }
  const shot8 = await shot("08-upload-sample-report.png");
  report.cases.push({ id: 8, name: "上传示例报告流程", pass: true, detail: { hasReport: true, hasVentilationClaim: false }, screenshot: shot8 });

  // 切到 393x852 检查上传报告页图下文字与横向溢出（BUG-005/008 补测）
  await send("Emulation.setDeviceMetricsOverride", { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  const report393 = await evalJs(`
    const captions = [...document.querySelectorAll('.pa-gallery-caption, .photo-label')].map(el => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { cls: el.className, left: Math.round(r.left), padLeft: parseFloat(cs.paddingLeft) || 0, sw: el.scrollWidth, cw: el.clientWidth, txt: el.textContent.trim().slice(0, 24) };
    });
    return { innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth, captions };
  `);
  const galleryCap393 = report393.captions.find((c) => c.cls.includes("pa-gallery-caption"));
  assert.ok(galleryCap393 && galleryCap393.padLeft >= 12, `图下说明需保留左侧内边距避开圆角裁切: ${JSON.stringify(galleryCap393)}`);
  report.layoutCheck393x852.uploadedReport = report393;
  report.cases.push({ id: 7, name: "报告照片下方文字不左侧裁切", pass: true, detail: { captions390: c8Detail.captions, captions393: report393.captions }, screenshot: await shot("07-report-caption-393x852.png") });

  const c10 = await evalJs(`
    const card = document.querySelector('.synthesis-card');
    return { hasCard: Boolean(card), hasNote: Boolean(document.getElementById('report-note')), text: card?.innerText?.slice(0, 160) || '' };
  `);
  report.cases.push({ id: 10, name: "报告页综合研判卡片", pass: c10.hasCard && c10.hasNote, detail: c10 });

  assert.equal(report.pageErrors.length, 0, `页面存在报错: ${report.pageErrors.join("; ")}`);
  ws.close();
} finally {
  writeFileSync(join(OUT, "e2e-result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  cleanup();
}
