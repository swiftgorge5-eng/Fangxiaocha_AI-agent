import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import http from "node:http";
import { once } from "node:events";
import { createPhotoApiHandler } from "../server/photo-api.mjs";
import { installPhotoService } from "../src/app/photo-service.ts";
import { createClient } from "../src/assistant/client.ts";
import { createReportSessions } from "../src/assistant/report-context.ts";

const source = readFileSync(new URL("./bridge.js", import.meta.url), "utf8");
function bridge(prompt) {
  const location = new URL("https://appassets.androidplatform.net/index.html");
  const context = vm.createContext({
    location, prompt, window: { fetch: () => assert.fail("unexpected external fetch") },
    URL, Response, DOMException, HTMLAnchorElement: class {},
    Request: class extends Request {
      constructor(input, options) {
        super(new URL(input, location), options);
        Object.defineProperty(this.signal, "throwIfAborted", { value: undefined });
      }
    }
  });
  vm.runInContext(source, context);
  return context;
}

test("Android bridge routes photos and chat independently on older WebViews", async t => {
  const previous = {window:globalThis.window, fetch:globalThis.fetch};
  t.after(() => {
    globalThis.fetch = previous.fetch;
    if (previous.window === undefined) delete globalThis.window;
    else globalThis.window = previous.window;
  });
  const queued = [];
  const context = bridge((msg, body) => {
    const [,, route, id] = msg.split(":");
    queued.push({route, id:Number(id), data:JSON.parse(body)});
    return "ok";
  });
  globalThis.window = context.window;
  globalThis.fetch = window.fetch;
  const service = installPhotoService();
  const photo = service.run({photos:[{id:"p1", name:"room", dataUrl:"data:image/jpeg;base64,AAAA"}]});
  const session = createReportSessions(createClient());
  const chat = session.submit(session.prepare("怎么检查窗框？"));
  await new Promise(resolve => setImmediate(resolve));
  const a = queued.find(x => x.route === "assistant");
  const p = queued.find(x => x.route === "photo-observations");
  assert.equal(p.data.photos[0].id, "p1");
  const {requestId, scope, epoch} = a.data;
  window.fxcReply(a.id, 200, JSON.stringify({requestId,scope,epoch,mode:"model",answer:"请查看窗框。",citations:[]}));
  window.fxcReply(p.id, 502, JSON.stringify({code:"ANDROID_CONNECTION_FAILED"}));
  await assert.rejects(photo, /检查网络/);
  assert.equal(await chat, "model");
  assert.equal(vm.runInContext("pending.size",context),0);
});

test("Android bridge releases failed and cancelled requests and ignores late replies", async () => {
  let calls = 0;
  const context = bridge(() => { if (++calls !== 2) throw Error("bridge failed"); return "ok"; });
  const send = signal => context.window.fetch("/api/assistant",{method:"POST",body:"{}",signal});
  await assert.rejects(send(),/bridge failed/);
  const controller = new AbortController();
  const pending = send(controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, {name:"AbortError"});
  context.window.fxcReply(2,200,"{}");
  assert.equal(vm.runInContext("pending.size",context),0);
});

test("Android photo retry through local HTTP middleware produces a report", async t => {
  let calls = 0;
  const server = http.createServer(createPhotoApiHandler({
    apiKey: "offline-test-only",
    fetchImpl: async () => {
      if (++calls === 1) return new Response("", {status:500});
      const content = JSON.stringify({
        observations:[{photoId:"p1",category:"moisture_trace",state:"present",evidence:["窗框下沿有水印"]}],
        photoRooms:[{photoId:"p1",room:"living_room"}]
      });
      return Response.json({choices:[{message:{content}}]});
    }
  }));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const originalFetch = globalThis.fetch, originalWindow = globalThis.window;
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const url = "http://127.0.0.1:" + server.address().port + "/api/photo-observations";
  const context = bridge((msg, body) => {
    const [,id] = /^fxc:post:photo-observations:(\d+)$/.exec(msg);
    originalFetch(url,{method:"POST",body,headers:{"Content-Type":"application/json"}})
      .then(async res => context.window.fxcReply(Number(id),res.status,await res.text()))
      .catch(() => context.window.fxcReply(Number(id),502,"{}"));
    return "ok";
  });
  globalThis.window = context.window;
  globalThis.fetch = window.fetch;
  const service = installPhotoService();
  const photos = [{id:"p1",name:"room.jpg",dataUrl:"data:image/jpeg;base64,AAAA"}];
  await assert.rejects(service.run({photos}),/暂时无法完成分析/);
  const report = await service.run({photos});
  assert.match(report.observations[0].phenomenon,/窗框下沿有水印/);
  assert.equal(report.observations[0].photoIndex,0);
  assert.equal(calls,2);
});
