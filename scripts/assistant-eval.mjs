import fs from "node:fs";
import path from "node:path";

// Single sequential runner. Create the marker before the transport is invoked.
export function reserve(directory, id, limit) {
  if (!/^[A-Za-z0-9_-]+$/.test(id) || !Number.isSafeInteger(limit) || limit < 1) throw Error("BAD_PLAN");
  const count = fs.readdirSync(directory).filter(f => f.endsWith(".sent")).length;
  if (count >= limit) throw Error("LIMIT");
  fs.writeFileSync(path.join(directory, id+".sent"), new Date().toISOString(), {flag:"wx"});
  return count + 1;
}

// Only for consented synthetic evaluation cases. Never persist transport headers.
export function measuredTransport(directory, record, limit, transport) {
  return async (url, init) => {
    const file = path.join(directory, record.id+".upstream.json");
    record.seq = reserve(directory, record.id, limit);
    const sample = {seq:record.seq, started:new Date().toISOString()};
    const start = performance.now();
    try {
      const response = await transport(url,init);
      sample.http = response.status;
      if (response.ok) {
        const value = await response.clone().json();
        const choice = value?.choices?.[0];
        const content = choice?.message?.content;
        sample.finish = choice?.finish_reason;
        sample.keys = [];
        if (typeof content === "string") {
          const auth = new Headers(init.headers).get("authorization")?.replace(/^Bearer /i,"");
          if ((auth && content.includes(auth)) || /Bearer |sk-[\w-]{8,}|data:image|1[3-9]\d{9}/i.test(content)) {
            sample.redacted = true;
          } else {
            sample.content = content;
            try {
              const result = JSON.parse(content);
              if (result && typeof result === "object") sample.keys = Object.keys(result);
            } catch { sample.invalidJSON = true; }
          }
        }
        sample.tokens = ["prompt_tokens","completion_tokens","total_tokens","prompt_cache_hit_tokens","prompt_cache_miss_tokens"]
          .map(k => Number.isSafeInteger(value.usage?.[k]) ? value.usage[k] : null);
      }
      return response;
    } finally {
      sample.ms = Math.round(performance.now()-start);
      fs.writeFileSync(file,JSON.stringify(sample,null,2),{flag:"wx"});
    }
  };
}

export async function bounded(task, ms) {
  let timer;
  try {
    return await Promise.race([task, new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error("DEADLINE")), ms);
    })]);
  } finally { clearTimeout(timer); }
}

// Executed in Chrome. Never let a previous bot message satisfy the new turn.
export function terminal(turn) {
  if (document.querySelector(".xc-wait,#xc-dialog[open]")) return false;
  const users = document.querySelectorAll("#chat-log .message.user");
  if (users.length !== turn) return false;
  const reply = users[turn-1]?.nextElementSibling;
  if (reply?.matches(".xc-muted")) return "cancelled";
  if (reply?.matches(".xc-error")) return reply.nextElementSibling?.matches(".bot") ? "fallback" : "error";
  if (!reply?.matches(".bot")) return false;
  return reply.querySelector(".message-label")?.textContent.includes("AI 回答") ? "model" : "preset";
}

// One already reviewed confirmation per case. The caller owns and closes the page on failure.
export async function capture(page, record, file, { retry=false, cancel=false, ms=32000 }={}) {
  const start = performance.now();
  const save = () => fs.writeFileSync(file+".json", JSON.stringify(record,null,2));
  const controller = new AbortController();
  const url = new URL("/api/assistant",page.url()).href;
  const observe = res => {
    if (res.url() === url && res.request().method() === "POST") {
      record.http = res.status();
      save();
    }
  };
  const click = action => page.locator('[data-x="'+action+'"]').click({timeout:4000});
  const run = async () => {
    const turn = await page.locator("#chat-log .message.user").count() + (retry ? 0 : 1);
    controller.signal.throwIfAborted();
    await click("approve");
    controller.signal.throwIfAborted();
    if (cancel) await click("stop");
    const done = await page.waitForFunction(terminal,turn,{polling:60,timeout:ms});
    controller.signal.throwIfAborted();
    record.state = await done.jsonValue();
    record.ms = Math.round(performance.now()-start);
    save();
  };
  page.on("response",observe);
  try {
    await bounded(run(),ms);
  } catch (error) {
    record.failure = error.message==="DEADLINE" ? "deadline" : "capture";
    throw error;
  } finally {
    controller.abort();
    page.off("response",observe);
    save();
    try {
      await bounded(page.screenshot({path:file+".png",timeout:2500}),3000);
    } catch {
      record.screenshotFailed=true;
      save();
    }
  }
  return record.state;
}
