import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { createAssistantApiHandler } from "../../server/assistant-api.mjs";
import { validateRequest } from "../../server/assistant-validate.mjs";
import { createClient } from "./client.ts";
import { createSessions } from "./session.ts";

test("local HTTP: A x 8, B x 1, restored A x 1; no external network", { timeout: 10000 }, async t => {
  const browser = [];
  const upstream = [];
  const middleware = createAssistantApiHandler({
    apiKey: "offline-only-test-value",
    fetchImpl: async (_endpoint, init) => {
      const { messages } = JSON.parse(init.body);
      upstream.push(messages);
      const { question } = JSON.parse(messages.at(-1).content);
      const content = JSON.stringify({ answer: "回答" + question, citations: ["E1"] });
      return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] });
    },
  });
  const server = http.createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const s = createSessions(createClient((path, init) => {
    assert.equal(path, "/api/assistant");
    browser.push(JSON.parse(init.body));
    return fetch(base + path, init);
  }));
  const room = (reportId, fact) => ({
    kind: "report", reportId, revision: "rev1",
    summary: { kind: "photo", evidence: [{ id: "E1", room: "客厅", source: "photo", state: "present", fact }] },
  });
  const A = room("private-A", "窗边水印");
  const B = room("private-B", "墙角起皮");
  const first = s.open(A);
  const questions = ["哪里有水印？", "它能证明漏水吗？", "那下一步问谁？", "第四问", "第五问", "第六问", "第七问", "第八问"];
  async function send(q) {
    const count = upstream.length;
    assert.equal(await s.submit(s.prepare(q)), "model");
    assert.equal(upstream.length, count + 1);
    const body = browser.at(-1);
    assert.ok(validateRequest(body, ""));
    const messages = upstream.at(-1);
    assert.deepEqual(messages.map(m => m.role), ["system", "user"]);
    const parsed = JSON.parse(messages[1].content);
    assert.deepEqual(parsed, body.history.length
      ? { report: body.report, history: body.history, question: q }
      : { report: body.report, question: q });
    assert.doesNotMatch(JSON.stringify(body), /private-|rev1/);
    assert.deepEqual(s.view().turns.at(-1).citations, ["E1"]);
    return body;
  }
  for (const [i, q] of questions.entries()) {
    const body = await send(q);
    assert.equal(body.scope, first.id);
    assert.deepEqual(body.history.map(m => m.text),
      questions.slice(Math.max(0, i - 6), i).flatMap(old => [old, "回答"+old]));
  }
  assert.equal(s.view().turns.length, 8);
  s.open(B);
  const other = await send("墙角呢？");
  assert.notEqual(other.scope, first.id);
  assert.deepEqual(other.history, []);
  assert.doesNotMatch(JSON.stringify(upstream.at(-1).slice(1)), /水印/);
  s.open(A);
  const restored = await send("第九问");
  assert.equal(restored.scope, first.id);
  assert.equal(restored.history.length, 12);
  assert.equal(restored.history[0].text, questions[2]);
  assert.doesNotMatch(JSON.stringify(restored), /墙角/);
  s.open({ kind: "sample" });
  assert.throws(() => s.prepare("样板间"), /LOCAL_ONLY/);
  assert.equal(browser.length, 10);
  assert.equal(new Set(browser.map(b => b.requestId)).size, 10);
  assert.equal(upstream.length, 10);
  t.diagnostic("history message counts: " + browser.map(b => b.history.length).join(",") + " / upstream: " + upstream.length);
});
