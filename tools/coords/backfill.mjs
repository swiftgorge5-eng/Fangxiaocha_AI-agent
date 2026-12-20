/**
 * 第二步：按策略瀑布补坐标，并用「逆地理编码反向校验」定置信度。
 *
 *   node --env-file=.env.local tools/coords/backfill.mjs --limit 20 --qps 3
 *   node --env-file=.env.local tools/coords/backfill.mjs --only SH016,SH018 --resume
 *
 * 每处理完一条就落盘（tools/coords/.work/resolved.json），中断后可直接续跑。
 */
import path from "node:path";
import { CACHE_DIR, WORK_DIR, loadRecords, normalizeDistrict, normalizeName, queryCandidates, readJson, writeJson } from "./lib/kb.mjs";
import { AmapError, createAmapClient } from "./lib/amap-web.mjs";
import { isAdministrativeOrGenericName, isResidentialPoi, looksResidential, sameCommunity } from "../../src/ui/map/reverse.ts";

/** 上海行政范围（含崇明）：坐标落在外面的，一律判定为"串到外地同名小区"。 */
const SHANGHAI_BBOX = { minLng: 120.85, maxLng: 122.12, minLat: 30.68, maxLat: 31.88 };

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

function insideShanghai(point) {
  return point.lng >= SHANGHAI_BBOX.minLng && point.lng <= SHANGHAI_BBOX.maxLng
    && point.lat >= SHANGHAI_BBOX.minLat && point.lat <= SHANGHAI_BBOX.maxLat;
}

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}

/** 用一条候选策略拿到若干坐标点。 */
async function locate(client, request) {
  if (request.type === "geocode") {
    const hit = await client.geocode({ address: request.address, city: request.city });
    return hit ? [hit] : [];
  }
  const pois = await client.placeText({ keywords: request.keywords, city: request.city });
  return pois
    .filter((poi) => isResidentialPoi({ name: poi.name, distance: Number.POSITIVE_INFINITY, type: poi.type }))
    .map((poi) => ({ ...poi, formatted: poi.name, level: "poi" }));
}

/**
 * 反向校验：用坐标再查一次逆地理，看 AOI 名字对不对得上。
 * 这一层是"假坐标"的唯一拦截点，宁可少补，不可错补。
 */
async function validate(client, meta, candidate, point) {
  const regeo = await client.regeo({ lng: point.lng, lat: point.lat });
  const expectedDistrict = normalizeDistrict(meta.district);
  const actualDistrict = normalizeDistrict(regeo.district);
  const districtMatch = Boolean(expectedDistrict && actualDistrict)
    && (actualDistrict === expectedDistrict || actualDistrict.includes(expectedDistrict));

  if (!districtMatch) {
    return { confidence: "rejected", reason: `区县不符：${regeo.district || "未知"} ≠ ${meta.district}` };
  }

  const names = [meta.entity_name, ...(meta.entity_aliases ?? []), candidate.label].map(normalizeName).filter(Boolean);
  const aoi = normalizeName(regeo.aoiName);
  const poiNames = (regeo.pois ?? []).map((poi) => normalizeName(poi.name));

  const nameMatched = names.some((name) => sameCommunity(name, aoi))
    || names.some((name) => poiNames.some((poi) => sameCommunity(name, poi)));
  if (nameMatched) {
    return { confidence: "verified", reason: `逆地理命中：${regeo.aoiName || "周边 POI"}` };
  }

  // 区县一致还不够：政府楼、商场、学校、"美丽家园"工程名都不能作为小区归属证据。
  const residentialPois = (regeo.pois ?? []).filter((poi) =>
    isResidentialPoi({ name: poi.name, distance: Number.POSITIVE_INFINITY, type: poi.type }));
  const aoiResidential = Boolean(regeo.aoiName) && looksResidential(regeo.aoiName);
  const aoiAdministrative = Boolean(regeo.aoiName) && isAdministrativeOrGenericName(regeo.aoiName);
  if (aoiAdministrative) {
    return { confidence: "rejected", reason: `非住宅/通用 AOI：${regeo.aoiName}` };
  }
  if (!aoiResidential && residentialPois.length === 0) {
    return { confidence: "rejected", reason: `区县一致但无住宅 AOI/周边住宅点（AOI：${regeo.aoiName || "无"}）` };
  }

  // 名字对不上但 AOI 像住宅、或附近确有住宅点：降级为 matched，并在报告里如实标注。
  return { confidence: "matched", reason: `区县一致但名称未命中原名（AOI：${regeo.aoiName || "无"}）` };
}

async function resolveRecord(client, record) {
  const meta = record.metadata;
  const tried = [];
  const anchors = [];
  let lastError = null;
  let lastStrategy = "";

  const seenMembers = new Set();
  const startCalls = client.stats().calls;
  const maxCalls = Number.isFinite(record.maxCalls) && record.maxCalls > 0 ? record.maxCalls : 6;

  for (const candidate of queryCandidates(meta)) {
    // 联合项目每个成员最多取一个锚点，避免同一成员反复命中浪费额度。
    if (candidate.kind === "member" && seenMembers.has(candidate.label)) continue;
    // 若已有 matched 锚点且本条记录请求预算已用尽，不再无限追试后续低优先级候选。
    if (anchors.length > 0 && candidate.kind !== "member" && client.stats().calls - startCalls >= maxCalls) {
      break;
    }
    try {
      const points = await locate(client, candidate.request);
      // 每条候选只取上海范围内排名第 1 的点做逆地理校验（省去后 2 个点的重复逆地理消耗）；
      // verified 立即短路返回，matched 则在预算内继续尝试下一条候选争取升级为 verified。
      const firstInside = points.find(insideShanghai);
      if (!firstInside && points.length > 0) {
        const out = points[0];
        tried.push({ strategy: candidate.strategy, label: candidate.label, lng: round6(out.lng), lat: round6(out.lat), confidence: "rejected", reason: "坐标在上海范围外" });
        continue;
      }
      for (const point of firstInside ? [firstInside] : []) {
        const verdict = await validate(client, meta, candidate, point);
        tried.push({
          strategy: candidate.strategy,
          label: candidate.label,
          lng: round6(point.lng),
          lat: round6(point.lat),
          confidence: verdict.confidence,
          reason: verdict.reason,
        });
        if (verdict.confidence === "rejected") continue;

        const anchor = {
          kind: candidate.kind,
          confidence: verdict.confidence,
          lng: round6(point.lng),
          lat: round6(point.lat),
        };
        if (candidate.kind === "member" && candidate.label !== meta.entity_name) anchor.label = candidate.label;
        const duplicated = anchors.some((item) => item.kind === anchor.kind && item.lng === anchor.lng && item.lat === anchor.lat);
        if (!duplicated) anchors.push(anchor);
        lastStrategy = lastStrategy || candidate.strategy;

        if (candidate.kind === "member") {
          seenMembers.add(candidate.label);
          break;
        }
        // 本体策略命中 verified 就算完成，立即短路不再花额度试后面的策略。
        if (verdict.confidence === "verified") {
          return { status: "resolved", anchors, tried, strategy: candidate.strategy };
        }
      }
    } catch (error) {
      lastError = error;
      if (error instanceof AmapError && /INVALID_USER_KEY|USERKEY|NO_KEY|DAILY_QUERY_OVER_LIMIT/i.test(error.info ?? "")) throw error;
      tried.push({ strategy: candidate.strategy, label: candidate.label, error: String(error?.message ?? error) });
    }
  }

  return {
    status: anchors.length > 0 ? "resolved" : "unresolved",
    anchors,
    tried,
    ...(lastStrategy ? { strategy: lastStrategy } : {}),
    reason: anchors.length > 0 ? "" : (lastError ? "REQUEST_FAILED" : "NO_MATCH"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const records = loadRecords();
  if (args["dry-run"]) {
    let totalCandidates = 0;
    for (const record of records) totalCandidates += queryCandidates(record.metadata).length;
    console.log(`dry-run 预估：记录 ${records.length} 条，候选策略 ${totalCandidates} 个`);
    console.log(`预计高德 Web 服务请求：约 ${Math.round(records.length * 2.2)} ~ ${Math.round(records.length * 3.4)} 次（Top-1 校验 + verified 短路）`);
    return;
  }
  const key = (process.env.AMAP_WEB_KEY ?? "").trim();
  if (!key) {
    console.error("缺少 AMAP_WEB_KEY（必须是「Web服务」类型的 Key，不要用 VITE_ 前缀）。");
    console.error("写法：在 .env.local 里加一行 AMAP_WEB_KEY=你的Key，然后用 node --env-file=.env.local 运行。");
    process.exit(2);
  }

  const qps = Number(args.qps ?? 3);
  const client = createAmapClient({ key, qps, cacheDir: CACHE_DIR, log: args.verbose ? console.log : () => {} });
  const statePath = path.join(WORK_DIR, "resolved.json");
  const state = readJson(statePath, { started_at: new Date().toISOString(), records: {} });

  const only = args.only ? new Set(String(args.only).split(",").map((value) => value.trim()).filter(Boolean)) : null;
  const limit = args.limit ? Number(args.limit) : Number.POSITIVE_INFINITY;

  let processed = 0;
  let resolved = 0;
  let unresolved = 0;

  for (const record of records) {
    const id = record.metadata.id;
    if (only && !only.has(id)) continue;
    if (state.records[id] && !args.force) continue;
    if (processed >= limit) break;

    processed += 1;
    const result = await resolveRecord(client, record);
    state.records[id] = result;
    state.updated_at = new Date().toISOString();
    writeJson(statePath, state);

    if (result.status === "resolved") {
      resolved += 1;
      const confidences = result.anchors.map((anchor) => anchor.confidence).join("/");
      console.log(`${id}  ✓ ${record.metadata.entity_name}  [${confidences}] via ${result.strategy}`);
    } else {
      unresolved += 1;
      console.log(`${id}  ✗ ${record.metadata.entity_name}  ${result.reason}`);
    }
  }

  console.log("");
  console.log(`本次处理 ${processed} 条：成功 ${resolved}，未解析 ${unresolved}`);
  console.log(`请求次数 ${client.stats().calls}（命中缓存的请求不计入）`);
  console.log(`结果已写入 ${statePath}`);
  console.log("下一步：node tools/coords/build.mjs");
}

main().catch((error) => {
  console.error(error?.message ?? error);
  process.exit(1);
});
