import test from "node:test";
import assert from "node:assert/strict";
import { createSessions } from "./session.ts";
import { createClient } from "./client.ts";
import { payload } from "./context.ts";
import { validateRequest } from "../../server/assistant-validate.mjs";

const general = { kind: "general" };
const sample = { kind: "sample" };
const report = (reportId = "A", revision = "v1", fact = "水印") => ({
  kind: "report", reportId, revision, community: "同名小区",
  summary: { kind: "photo", evidence: [{ id: "E1", source: "photo", room: "客厅", state: "present", fact }] },
});
const answer = (body, extra) => Response.json({
  mode: "model", requestId: body.requestId, scope: body.scope, epoch: body.epoch,
  answer: "核实", citations: [], ...extra,
});
function setup(fn = body => answer(body)) {
  const calls = [];
  const s = createSessions(createClient(async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return fn(body, init.signal);
  }));
  return { s, calls };
}
const send = (s, q = "窗边？") => s.submit(s.prepare(q));
const pair = i => ({ question: "问题"+i, status: "model", answer: "回答"+i });
const history = turns => payload("s", 0, "当前", turns).history;

test("01 ordinary memory session", () => {
  const { s } = setup();
  assert.deepEqual(s.view().binding, general);
  assert.notEqual(s.view().id, setup().s.view().id);
});
test("02 bound report receives independent opaque scope", async () => {
  const { s, calls } = setup();
  const scope = s.open(report("private-local-id")).id;
  await send(s);
  assert.equal(calls[0].scope, scope);
  assert.ok(!JSON.stringify(calls).includes("private-local-id"));
  assert.ok(validateRequest(calls[0], ""));
});
test("03 order", async () => {
  const { s, calls } = setup();
  for (const q of ["第一","第二","第三"]) await send(s, q);
  assert.deepEqual(calls[2].history.map(m => [m.role, m.text]),
    [["user","第一"],["assistant","核实"],["user","第二"],["assistant","核实"]]);
});
test("04 current appears once", async () => {
  const { s, calls } = setup();
  await send(s);
  await send(s, "当前");
  assert.equal(JSON.stringify(calls[1]).split("当前").length, 2);
});
test("05 newest six pairs and complete local display", async () => {
  const { s } = setup();
  for (let i=1; i<=9; i++) await send(s, "问题"+i);
  const { body } = s.prepare("最后");
  assert.equal(body.history.length, 12);
  assert.equal(body.history[0].text, "问题4");
  assert.equal(s.view().turns.length, 9);
});
test("06 budget drops whole older pairs", () => {
  const turns = [1,2,3].map(i => ({ ...pair(i), answer: "长".repeat(1500) }));
  const kept = history(turns);
  assert.equal(kept.length, 4);
  assert.equal(kept[0].text, "问题2");
  assert.equal(kept[1].text.length, 1500);
});
test("07 incomplete / cancelled turns excluded", () => {
  assert.deepEqual(history([{ ...pair(1), answer: undefined }, { ...pair(2), status: "cancelled" }]), []);
});
test("08 switching isolates", async () => {
  const { s } = setup();
  s.open(report());
  await send(s);
  assert.deepEqual(s.open(report("B")).turns, []);
});
test("09 return restores A", async () => {
  const { s } = setup();
  const a = s.open(report());
  await send(s);
  s.open(report("B"));
  assert.equal(s.open(report()).id, a.id);
  assert.equal(s.view().turns[0].answer, "核实");
});
test("10 identical names do not identify properties", () => {
  const { s } = setup();
  assert.notEqual(s.open(report()).id, s.open(report("B")).id);
});
test("11 deletion also forgets inactive reports", () => {
  const { s } = setup();
  const a = s.open(report());
  s.open(report("B"));
  s.removeReport("A");
  assert.notEqual(s.open(report()).id, a.id);
});
test("12 changed version or evidence resets session", () => {
  const { s } = setup();
  const a = s.open(report());
  const b = s.open(report("A", "v2"));
  assert.notEqual(a.id, b.id);
  assert.notEqual(b.id, s.open(report("A", "v2", "起皮")).id);
});
test("13 clear keeps scope but changes epoch", async () => {
  const { s } = setup();
  await send(s);
  const old = s.view();
  s.clear();
  assert.equal(s.view().id, old.id);
  assert.ok(s.view().epoch > old.epoch);
  assert.deepEqual(s.view().turns, []);
});
test("14 new conversation replaces current scope", () => {
  const { s } = setup();
  const a = s.open(report());
  const b = s.newConversation();
  assert.notEqual(a.id, b.id);
  assert.deepEqual(a.binding, b.binding);
});
test("15 demo is local only", () => {
  const { s, calls } = setup();
  s.open(sample);
  s.preset("样板间", "演示");
  assert.throws(() => s.prepare("在线"), /LOCAL_ONLY/);
  assert.deepEqual(s.open(report("sample")).turns, []);
  assert.equal(calls.length, 0);
});
test("16 general isolated and restored", async () => {
  const { s } = setup();
  await send(s);
  assert.equal(s.open(report()).turns.length, 0);
  assert.equal(s.open(general).turns.length, 1);
});
test("17 valid citation", async () => {
  const { s } = setup(body => answer(body, { citations: ["E1"] }));
  s.open(report());
  assert.equal(await send(s), "model");
  assert.deepEqual(s.view().turns[0].citations, ["E1"]);
});
test("18 duplicate preview is consumed once", async () => {
  const { s, calls } = setup();
  const p = s.prepare("重复");
  const pending = s.submit(p);
  assert.equal(await s.submit(p), "busy");
  assert.throws(() => s.prepare("重复"), /BUSY/);
  await pending;
  assert.equal(await s.submit(p), "stale");
  assert.equal(calls.length, 1);
});
test("19 explicit cancellation aborts fetch without waiting for it", async () => {
  let signal;
  const { s } = setup((_body, sig) => { signal = sig; return new Promise(() => {}); });
  const pending = send(s);
  s.cancel();
  assert.equal(await pending, "stale");
  assert.ok(signal.aborted);
  assert.equal(s.view().turns[0].status, "cancelled");
});
test("20 deterministic deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  const { s, calls } = setup((_body, sig) => { signal = sig; return new Promise(() => {}); });
  const pending = send(s);
  t.mock.timers.tick(25000);
  assert.equal(await pending, "timeout");
  assert.ok(signal.aborted);
  assert.equal(calls.length, 1);
});
for (const [name, change] of [
  ["21 A -> B", s => s.open(report("B"))],
  ["23 clear", s => s.clear()],
  ["24 delete", s => s.removeReport("A")],
  ["cancel", s => s.cancel()],
  ["revision", s => s.open(report("A","v2"))],
  ["replace", s => s.newConversation()],
  ["A -> B -> A", s => { s.open(report("B")); s.open(report()); }],
]) {
  test(name+" ignores noncooperative late success even during next job", async () => {
    const jobs = [Promise.withResolvers(), Promise.withResolvers()];
    let i = 0;
    const s = createSessions(() => jobs[i++].promise);
    s.open(report());
    const old = send(s);
    change(s);
    const next = send(s, "新的问题");
    jobs[0].resolve({ ok: true, answer: "旧答案", citations: [] });
    assert.equal(await old, "stale");
    assert.equal(s.view().turns.at(-1).status, "pending");
    jobs[1].resolve({ ok: true, answer: "新答案", citations: [] });
    assert.equal(await next, "model");
    assert.ok(!JSON.stringify(s.view()).includes("旧答案"));
    if (name === "24 delete") assert.equal(s.open(report()).turns.length, 0);
  });
}
for (const field of ["requestId","scope","epoch"]) {
  test("22 reject wrong "+field, async () => {
    const { s } = setup(body => answer(body, { [field]: "other" }));
    assert.equal(await send(s), "mismatch");
    assert.equal(s.view().turns[0].answer, undefined);
  });
}
for (const [name, fn, expected] of [
  ["25 shape", () => Response.json({}), "invalid-response"],
  ["wrong citation", body => answer(body, { citations: ["E9"] }), "invalid-response"],
  ["unexpected field", body => answer(body, { photos: [] }), "invalid-response"],
  ["26 no key", () => Response.json({ code: "SERVER_NOT_CONFIGURED" }, { status: 503 }), "unavailable"],
  ["27 network", () => { throw Error("内部错误"); }, "network"],
  ["static hosting", () => new Response("<html>"), "unavailable"],
  ["rate limit", () => new Response(null, { status: 429 }), "rate-limited"],
]) {
  test(name, async () => {
    const { s, calls } = setup(fn);
    assert.equal(await send(s), expected);
    assert.equal(calls.length, 1);
    assert.equal(s.view().error, expected);
    assert.deepEqual(s.prepare("再问").body.history, []);
  });
}
test("28 retry uses fresh request id and same turn", async () => {
  let first = true;
  const { s, calls } = setup(body => {
    if (first) { first = false; throw Error(); }
    return answer(body);
  });
  await send(s);
  assert.equal(await s.submit(s.prepareRetry()), "model");
  assert.equal(s.view().turns.length, 1);
  assert.notEqual(calls[0].requestId, calls[1].requestId);
  assert.deepEqual(calls[1].history, []);
});
test("29 presets never enter history", () => {
  const { s } = setup();
  s.preset("问题", "本地");
  assert.deepEqual(s.prepare("再问").body.history, []);
});
test("30 discard photos and reject sensitive text", () => {
  const { s } = setup();
  const input = report();
  input.photos = ["data:image/jpeg;base64,ABC"];
  input.summary.evidence[0].photo = input.photos[0];
  s.open(input);
  assert.doesNotMatch(JSON.stringify(s.view()), /base64/);
  for (const q of [...input.photos, "sk-exampleexample", "  ", "字".repeat(401)]) assert.throws(() => s.prepare(q));
  assert.deepEqual(history([{ ...pair(1), answer: input.photos[0] }]), []);
});
test("31 JSON escaping, evidence priority and actual service limits", () => {
  const turns = [1,2,3,4,5,6].map(i => ({ ...pair(i), answer: '"'.repeat(450) }));
  const summary = report().summary;
  const body = payload("s", 0, "字".repeat(400), turns, summary);
  assert.ok(validateRequest(body, ""));
  assert.deepEqual(body.report, summary);
  assert.equal(body.question.length, 400);
  assert.ok(body.history.length < 12);
  const large = { kind: "photo", evidence: turns.map((_,i) => ({
    ...summary.evidence[0], id: "E"+(i+1), fact: "\u0001".repeat(240),
  })) };
  assert.throws(() => payload("s", 0, "问", [], large), /CONTEXT_TOO_LARGE/);
});
test("32 legacy: missing integrity and state stay unknown", () => {
  const { s } = setup();
  const input = report();
  delete input.summary.evidence[0].state;
  assert.equal(s.open(input).binding.integrity, "unknown");
  assert.equal(s.prepare("看什么").body.report.evidence[0].state, "unknown");
});
test("33 P2-C4 complete / partial / inconsistent stay local", () => {
  const { s } = setup();
  const analysisIntegrity = { status: "partial", expectedCount: 3, validCount: 2, fallbackCount: 1, modelUnknownCount: 1 };
  const input = { ...report(), analysisIntegrity };
  assert.equal(s.open(input).binding.integrity, "partial");
  assert.doesNotMatch(JSON.stringify(s.prepare("问")), /integrity|fallbackCount/i);
  analysisIntegrity.status = "complete";
  assert.equal(s.open(input).binding.integrity, "unknown");
  analysisIntegrity.validCount = 3;
  analysisIntegrity.fallbackCount = 0;
  assert.equal(s.open(input).binding.integrity, "complete");
});
test("34 concurrent independent managers resolve in reverse order", async () => {
  const gates = [Promise.withResolvers(),Promise.withResolvers()];
  const sessions = gates.map(g => setup(async body => { await g.promise; return answer(body, { answer: body.question }); }).s);
  const jobs = sessions.map((s,i) => { s.open(report("房"+i)); return send(s, "问题"+i); });
  for (const i of [1,0]) {
    gates[i].resolve();
    await jobs[i];
    assert.equal(sessions[i].view().turns[0].answer, "问题"+i);
  }
});
test("35 failed attempt is display only", async () => {
  const { s, calls } = setup(body => body.question === "失败" ? Response.error() : answer(body));
  await send(s, "失败");
  await send(s, "成功");
  await send(s, "继续");
  assert.deepEqual(calls[2].history.map(m => m.text), ["成功","核实"]);
});
test("stale, edited and history-excluding previews", async () => {
  const { s, calls } = setup();
  const old = s.prepare("未确认");
  s.open(report());
  assert.equal(await s.submit(old), "stale");
  const edited = s.prepare("保护");
  edited.body.question = "替换";
  assert.equal(await s.submit(edited), "stale");
  assert.equal(calls.length, 0);
  await send(s);
  assert.deepEqual(s.prepare("只带报告", { history: false }).body.consent.parts, ["question","report"]);
});
test("integrity count changes invalidate the previous report even within partial status", () => {
  const { s } = setup();
  const input = { ...report(), analysisIntegrity: {
    status: "partial", expectedCount: 4, validCount: 2, fallbackCount: 2, modelUnknownCount: 1,
  } };
  const old = s.open(input);
  input.analysisIntegrity.modelUnknownCount = 2;
  assert.notEqual(s.open(input).id, old.id);
});
test("invalid replacement removes stale binding; a filename cannot identify a report", () => {
  const { s } = setup();
  const old = s.open(report());
  assert.throws(() => s.open(report("A", "v2", "")));
  assert.deepEqual(s.view().binding, general);
  assert.notEqual(s.open(report()).id, old.id);
  assert.throws(() => s.open(report("living.jpg")));
});
test("caller cannot mutate session through input, view or preview", () => {
  const { s } = setup();
  const input = report();
  const state = s.open(input);
  input.summary.evidence[0].fact = "改动";
  state.binding.summary.evidence[0].fact = "改动";
  s.prepare("问题").body.report.evidence[0].fact = "改动";
  assert.equal(s.view().binding.summary.evidence[0].fact, "水印");
});
