/**
 * 第一步：把知识库拆成「待补坐标清单」，并打印策略分布。
 * 不需要 Key，也不发任何请求——先看清楚要补什么，再决定跑多少。
 *
 *   node tools/coords/extract.mjs
 *   node tools/coords/extract.mjs --limit 20
 */
import path from "node:path";
import { WORK_DIR, loadRecords, queryCandidates, writeJson } from "./lib/kb.mjs";

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      out[key] = next;
      index += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const records = loadRecords();
const limit = args.limit ? Number(args.limit) : records.length;
const selected = records.slice(0, limit);

const plan = selected.map((record) => ({
  id: record.metadata.id,
  name: record.metadata.entity_name,
  city: record.metadata.city,
  district: record.metadata.district,
  address: record.metadata.address,
  members: record.metadata.entity_members ?? [],
  candidates: queryCandidates(record.metadata),
}));

writeJson(path.join(WORK_DIR, "plan.json"), {
  generated_at: new Date().toISOString(),
  total: plan.length,
  plan,
});

const strategyCount = new Map();
let withAddress = 0;
let withMembers = 0;
let withAliases = 0;
for (const record of records) {
  const meta = record.metadata;
  if (meta.address) withAddress += 1;
  if ((meta.entity_members ?? []).length) withMembers += 1;
  if ((meta.entity_aliases ?? []).length) withAliases += 1;
  for (const candidate of queryCandidates(meta)) {
    strategyCount.set(candidate.strategy, (strategyCount.get(candidate.strategy) ?? 0) + 1);
  }
}

console.log(`知识库记录      : ${records.length}`);
console.log(`本次计划        : ${plan.length}${args.limit ? `（--limit ${args.limit}）` : ""}`);
console.log(`带地址字段      : ${withAddress}`);
console.log(`带联合项目成员  : ${withMembers}`);
console.log(`带别名          : ${withAliases}`);
console.log("候选策略分布    :");
for (const [strategy, count] of [...strategyCount].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${strategy.padEnd(20)} ${count}`);
}
console.log(`清单已写入      : ${path.join(WORK_DIR, "plan.json")}`);
console.log("下一步          : node --env-file=.env.local tools/coords/backfill.mjs --limit 20");
