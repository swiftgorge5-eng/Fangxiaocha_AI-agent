/**
 * 高德 Web 服务 API 客户端（构建期专用）。
 *
 * 三条纪律：
 *   1. Key 只从环境变量 `AMAP_WEB_KEY` 读，**绝不用 VITE_ 前缀**（那会被打进前端产物）；
 *   2. 所有请求限速 + 指数退避 + 磁盘缓存，支持断点续跑，不重复烧额度；
 *   3. 错误信息里不出现 Key（URL 永远不会被打印或写盘）。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export class AmapError extends Error {
  constructor(message, info) {
    super(message);
    this.name = "AmapError";
    this.info = info;
  }
}

const ENDPOINT = "https://restapi.amap.com/v3";
const RETRYABLE = /LIMIT|QPS|TOO_FREQUENT|BUSY|UNKNOWN_ERROR|SERVICE_NOT_AVAILABLE/i;

export function createAmapClient({ key, qps = 3, cacheDir = null, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  if (!key) {
    throw new AmapError(
      "缺少 AMAP_WEB_KEY。请在高德控制台新建「Web服务」类型的 Key，写入 .env.local 的 AMAP_WEB_KEY，再执行：node --env-file=.env.local tools/coords/backfill.mjs",
      "NO_KEY",
    );
  }
  if (typeof fetchImpl !== "function") throw new AmapError("当前 Node 没有 fetch，请升级到 18+", "NO_FETCH");

  const gapMs = Math.ceil(1000 / Math.max(0.2, qps));
  let lastCallAt = 0;
  let callCount = 0;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function request(pathname, params) {
    const url = new URL(`${ENDPOINT}/${pathname}`);
    for (const [name, value] of Object.entries({ ...params, key })) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, String(value));
    }
    const cacheFile = cacheDir
      ? path.join(cacheDir, `${crypto.createHash("sha1").update(url.toString()).digest("hex")}.json`)
      : null;
    if (cacheFile && fs.existsSync(cacheFile)) {
      try {
        return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      } catch {
        /* 缓存坏了就当没有，重新请求 */
      }
    }

    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const wait = Math.max(0, gapMs - (Date.now() - lastCallAt));
      if (wait > 0) await sleep(wait);
      lastCallAt = Date.now();
      callCount += 1;

      let response;
      try {
        response = await fetchImpl(url);
      } catch (error) {
        lastError = new AmapError(`网络请求失败：${error?.message ?? error}`, "NETWORK");
        await sleep(500 * (attempt + 1));
        continue;
      }

      if (response.status === 429 || response.status >= 500) {
        lastError = new AmapError(`高德返回 HTTP ${response.status}`, "HTTP");
        await sleep(800 * (attempt + 1));
        continue;
      }

      let json;
      try {
        json = await response.json();
      } catch {
        lastError = new AmapError("高德返回了非 JSON 内容", "BAD_JSON");
        await sleep(500 * (attempt + 1));
        continue;
      }

      if (json.status !== "1") {
        const info = String(json.info ?? "UNKNOWN");
        lastError = new AmapError(`${info}${json.infocode ? `（${json.infocode}）` : ""}`, info);
        if (RETRYABLE.test(info)) {
          await sleep(800 * (attempt + 1));
          continue;
        }
        throw lastError;
      }

      if (cacheFile) {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify(json), "utf8");
      }
      log(`  · ${pathname} ok (第 ${callCount} 次请求)`);
      return json;
    }
    throw lastError ?? new AmapError("重试耗尽", "RETRY");
  }

  function parseLocation(value) {
    if (typeof value !== "string") return null;
    const [lng, lat] = value.split(",").map(Number);
    return Number.isFinite(lng) && Number.isFinite(lat) ? { lng, lat } : null;
  }

  return {
    stats: () => ({ calls: callCount }),

    /** 地理编码：地址 → 坐标 */
    async geocode({ address, city }) {
      const json = await request("geocode/geo", { address, city, output: "JSON" });
      const first = Array.isArray(json.geocodes) ? json.geocodes[0] : null;
      const location = parseLocation(first?.location);
      if (!location) return null;
      return {
        lng: location.lng,
        lat: location.lat,
        formatted: first.formatted_address ?? "",
        adcode: first.adcode ?? "",
        level: first.level ?? "",
      };
    },

    /** 关键字搜索（POI）：返回带坐标的候选列表 */
    async placeText({ keywords, city }) {
      const json = await request("place/text", {
        keywords,
        city,
        citylimit: "true",
        types: "120000", // 商务住宅 → 住宅区
        offset: 10,
        page: 1,
        extensions: "base",
      });
      const pois = Array.isArray(json.pois) ? json.pois : [];
      return pois
        .map((poi) => {
          const location = parseLocation(poi.location);
          if (!location) return null;
          return {
            name: poi.name ?? "",
            lng: location.lng,
            lat: location.lat,
            adcode: poi.adcode ?? "",
            type: poi.type ?? "",
          };
        })
        .filter(Boolean);
    },

    /** 逆地理编码：坐标 → AOI 名称/区县/周边 POI（用于反向校验） */
    async regeo({ lng, lat }) {
      const json = await request("geocode/regeo", {
        location: `${lng},${lat}`,
        extensions: "all",
        radius: 200,
        output: "JSON",
      });
      const regeocode = json.regeocode ?? {};
      const component = regeocode.addressComponent ?? {};
      const aois = Array.isArray(regeocode.aois) ? regeocode.aois : [];
      const pois = Array.isArray(regeocode.pois) ? regeocode.pois : [];
      return {
        aoiName: aois.map((aoi) => aoi?.name).find((name) => typeof name === "string" && name) ?? "",
        district: component.district ?? "",
        city: component.city || component.province || "",
        adcode: component.adcode ?? "",
        formatted: regeocode.formatted_address ?? "",
        pois: pois
          .map((poi) => {
            const location = parseLocation(poi.location);
            return location ? { name: poi.name ?? "", lng: location.lng, lat: location.lat, type: poi.type ?? "" } : null;
          })
          .filter(Boolean)
          .slice(0, 10),
      };
    },
  };
}
