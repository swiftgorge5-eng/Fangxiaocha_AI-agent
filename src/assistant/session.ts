import { createClient, type Client, type Failure, type Result } from "./client.ts";
import { opaqueId, payload, safe, snapshot, type Binding, type Payload, type Snapshot, type Turn } from "./context.ts";

function fresh(binding: Snapshot) {
  return {
    id: opaqueId(), epoch: 0, binding, turns: [] as Turn[],
    error: undefined as Failure | undefined,
    reason: undefined as "not-configured" | "static" | undefined,
  };
}

function key(binding: Snapshot) {
  return binding.kind === "report" ? "report:" + binding.reportId : binding.kind;
}

type Options = { history?: boolean };
type Preview = { body: Payload; retry: boolean };

// One manager per independent view. No module-level session or transport state.
export function createSessions(client: Client = createClient()) {
  const sessions = new Map<string, ReturnType<typeof fresh>>();
  let current = fresh(snapshot({ kind: "general" }));
  sessions.set("general", current);
  let pending: { controller: AbortController; turn: Turn } | undefined;
  let preview: Preview | undefined;

  function view() {
    return structuredClone(current);
  }

  function cancel() {
    preview = undefined;
    if (!pending) return;
    const job = pending;
    pending = undefined;
    current.epoch++;
    job.turn.status = "cancelled";
    current.error = "cancelled";
    current.reason = undefined;
    job.controller.abort();
  }

  function open(input: Binding) {
    let binding: Snapshot;
    try {
      binding = snapshot(input);
    } catch (error) {
      if (input.kind === "report") removeReport(input.reportId);
      throw error;
    }
    const id = key(binding);
    const saved = sessions.get(id);
    const next = saved && JSON.stringify(saved.binding) === JSON.stringify(binding) ? saved : fresh(binding);
    if (current !== next) cancel();
    current = next;
    sessions.set(id, next);
    return view();
  }

  function removeReport(reportId: string) {
    const id = "report:" + reportId;
    if (current === sessions.get(id)) open({ kind: "general" });
    sessions.delete(id);
  }

  function clear() {
    cancel();
    current.epoch++;
    current.turns = [];
    current.reason = undefined;
    current.error = undefined;
  }

  function newConversation() {
    cancel();
    current = fresh(current.binding);
    sessions.set(key(current.binding), current);
    return view();
  }

  function prepare(question: string, options: Options = {}, retry = false): Preview {
    if (pending) throw Error("BUSY");
    if (current.binding.kind === "sample") throw Error("LOCAL_ONLY");
    preview = undefined;
    const last = current.turns.at(-1);
    if (retry && (last?.status !== "failed" || last.question !== question)) throw Error("NOT_RETRYABLE");
    const report = current.binding.kind === "report" ? current.binding.summary : undefined;
    const body = payload(current.id, current.epoch, question, options.history === false ? [] : current.turns, report);
    preview = { body, retry };
    return structuredClone(preview);
  }

  function prepareRetry(options?: Options) {
    return prepare(current.turns.at(-1)?.question ?? "", options, true);
  }

  // Only a reviewed, unchanged preview can be submitted. Consume it synchronously.
  async function submit(approved: Preview) {
    if (pending) return "busy";
    if (!preview || JSON.stringify(approved) !== JSON.stringify(preview)) return "stale";
    const { body, retry } = preview;
    preview = undefined;
    const owner = current;
    const turn: Turn = retry ? owner.turns[owner.turns.length - 1] : { question: body.question, status: "pending" };
    if (!retry) owner.turns.push(turn);
    turn.status = "pending";
    owner.error = undefined;
    owner.reason = undefined;
    const job = { controller: new AbortController(), turn };
    pending = job;
    let result: Result;
    try {
      result = await client(body, job.controller.signal);
    } catch {
      result = { ok: false, error: "network" };
    }
    if (pending !== job || owner !== current || owner.epoch !== body.epoch || owner.id !== body.scope) return "stale";
    pending = undefined;
    if (!result.ok) {
      turn.status = result.error === "cancelled" ? "cancelled" : "failed";
      owner.error = result.error;
      owner.reason = result.reason;
      return result.error;
    }
    turn.answer = result.answer;
    turn.citations = [...result.citations];
    turn.status = "model";
    return "model";
  }

  function preset(question: string, answer: string) {
    if (pending) throw Error("BUSY");
    if (!safe(question, 400) || !safe(answer, 1600)) throw Error("INVALID_TEXT");
    preview = undefined;
    current.error = undefined;
    current.turns.push({ question, answer, status: "preset" });
    current.reason = undefined;
  }

  return { view, open, removeReport, clear, newConversation, prepare, prepareRetry, submit, cancel, preset };
}
