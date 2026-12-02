# FR-2.3 实施计划：GCJ-02 500 米半径 + 名称 双模态空间关联检索

> 版本 v1 · 2026-11-27 · 负责人：地图/导航
> 关联：FR-2.3（空间关联）、地图选点性能与配额保护、定位降级与多城市中心切换

---

## 0. 现状（动手前必须认同的三条事实）

| 事实 | 证据 | 影响 |
|---|---|---|
| 知识库 1057 条**没有坐标** | `RAG/小区历史问题.md` 的 JSON 元数据只有 `city/district/entity_name/address` | 空间检索无数据源，必须离线补齐 |
| 存在**两条互不相通**的检索路径 | 小区查询：`src/app/app.js:368 groupMatches()`（前端 corpus 名字匹配）<br>照片分析：`src/core/orchestrator.ts → src/evidence/retrieve.ts` | 空间能力必须两个消费者都能用，否则只做一半 |
| 坐标**没有进入分析管线** | `src/app/photo-service.ts:171 run({photos, signal})` 不传 location；坐标只在 `app.js:305` 事后写进报告 | 必须改 `ServiceInput` 与编排器入口，否则照片报告不可能带空间召回 |

另有两个前置矛盾，必须在开工前定掉：

- **契约矛盾**：`docs/interfaces.md:94` 只有 `LocationQuery`，`map-setup.md:40` 还写着"不做：把经纬度写进报告"，但代码已经在存 `location{lng,lat}`。空间关联要往契约里加字段，必须先结束这个三处不一致。
- **Key 类型**：构建期补齐坐标走的是**高德 Web 服务 API**，需要「Web服务」类型的 Key（与 JS API Key 不同平台类型），且**绝不能**用 `VITE_` 前缀（那会被打进前端产物）。用 `AMAP_WEB_KEY`。

---

## 1. 目标与验收口径（把 DoD 翻译成可执行判据）

FR 的 DoD 是"小区改名/POI 名完全不同，只要选点在 500 米内，报告页就展示周边关联记录"。落到工程上：

| # | 判据 | 验证方式 |
|---|---|---|
| A1 | 选点位于某历史记录 500 米内、且**名称完全匹配不上**时，报告页出现该记录 | 自动化测试：合成记录 + 180m 选点 + 无关名称 → 断言召回 |
| A2 | 501 米外不得召回（边界） | 单测：499/500/501 m 三点断言 |
| A3 | 每条关联都标注**直线距离**与关联方式 | UI 快照断言"距选点 180 米"文案 |
| A4 | 坐标覆盖 ≥90%、verified ≥75%、区县一致率 ≥95% | `data/coords-qa.md` 机器生成的门槛表 |
| A5 | 连续拖动 10 次，逆地理请求 ≤2 次 | `window.__mapMetrics` 前后对照 |
| A6 | 弱信号（accuracy>150m）时出现"手动选点/搜索小区名"引导 | 手工 QA + 单测覆盖 quality 分级 |
| A7 | 切换城市后地图中心平滑移动，且诚实提示"该城市暂无历史资料库" | 手工 QA + 城市配置单测 |

---

## 2. 架构决策（含被否决的方案）

### D1 坐标数据放**独立构建产物**，不塞进 index.html
`data/community-coords.json`，运行时懒加载，只在"有坐标的报告/选点"时才 fetch。

- 理由：1057 条 × ~1.4 锚点 ≈ 150–250 KB（gzip 40–60 KB），塞进 `index.html` 会让首屏再多 1.7 MB 的同类问题；且坐标数据会比知识库更新更频繁。
- 被否决：并入 `public/knowledge.json`（每次补坐标都要重打首屏资源）。

### D2 空间逻辑是**纯函数模块**，不写在 app.js
`src/evidence/spatial.ts`：haversine + bbox 预筛 + 去重排序，全部纯函数，零 DOM 零网络。

- 理由：`app.js` 里的检索逻辑无法单测，而这段是整个 FR 的核心，必须可测。
- 被否决：直接在 `groupMatches()` 里加一段距离计算（不可测、且第二处消费时会重写）。

### D3 契约**扩字段而不是新开接口**
`LocationQuery` 增 `lng?/lat?/radiusM?`；`EvidenceResult` 增 `spatial?: SpatialAssociation[]`。

- 理由：编排器 `AnalysisInput.location` 用的就是 `LocationQuery`，扩它就自动打通全链路，不需要改编排器逻辑。
- 被否决：新开一个 `retrieveSpatial()` 独立接口（编排器要改状态机，D 模块被迫感知地图概念）。

### D4 浏览器侧加一个**薄门面** `window.HomeSafeSpatial`
和现有 `HomeSafePhotoService / HomeSafeCommunityService / HomeSafeLocationPicker` 同构，供 `app.js` 调用。

- 理由：app.js 是队友的前端，改动面必须最小；门面里做 artifact 加载 + 缓存 + 降级。

---

## 3. 数据模型

### 3.1 构建产物 `data/community-coords.json`

```json
{
  "schema": "community-coords/v1",
  "crs": "GCJ-02",
  "generated_at": "2026-11-27T02:10:00+08:00",
  "source": "amap-web-service",
  "city_default": "上海市",
  "records": {
    "SH016": {
      "status": "resolved",
      "anchors": [
        {
          "kind": "entity",
          "label": "浦江颐城尚院",
          "lng": 121.5012, "lat": 31.0881,
          "confidence": "verified",
          "matched_name": "浦江颐城尚院",
          "adcode": "310112",
          "reverse_distance_m": 18,
          "resolver": "geocode-structured",
          "fetched_at": "2026-11-27T01:55:12+08:00"
        }
      ]
    },
    "SH018": {
      "status": "resolved",
      "anchors": [
        { "kind": "member", "label": "浦海小区",  "lng": 121.52, "lat": 31.24, "confidence": "matched", "resolver": "poi-text" },
        { "kind": "member", "label": "海二小区", "lng": 121.52, "lat": 31.24, "confidence": "matched", "resolver": "poi-text" }
      ]
    },
    "SH1029": { "status": "unresolved", "anchors": [], "reason": "POI_NO_MATCH" }
  }
}
```

字段约束：
- `crs` 恒为 `GCJ-02`；**全链路只允许 GCJ-02**，WGS-84 只在 `convertFrom` 边界出现，禁止落进 artifact。
- `kind`：`entity`（小区本体）/ `member`（联合项目成员点）/ `address`（地址点位类记录，如「万航渡路1424弄58号楼门口」）。
- `confidence`：`verified` / `matched` / `rejected` / `unresolved`；**只有 verified、matched 参与 500m 召回**。
- `status`：`resolved`（≥1 个可用锚点）/ `unresolved`（含 `reason`）。

### 3.2 运行时契约扩展（`src/core/types.internal.ts` + `docs/interfaces.md`）

```ts
export interface LocationQuery {
  city?: string; district?: string; communityName?: string; addressHint?: string;
  lng?: number; lat?: number;      // 新增：GCJ-02
  radiusM?: number;                // 新增：默认 500
}

export interface SpatialAssociation {
  recordId: string;
  communityName: string;
  district: string;
  distanceMeters: number;
  kind: "entity" | "member" | "address";
  confidence: "verified" | "matched";
}

export interface EvidenceResult {
  status: "matched" | "ambiguous" | "no_match";
  query: LocationQuery;
  items: EvidenceItem[];
  spatial?: SpatialAssociation[];  // 新增：仅有坐标时出现
}
```

> 契约变更需 A 批准（项目规矩：`docs/interfaces.md` 冻结，不许私自改名）。本计划把这次改动**打包成一条 PR 提案**，附旧/新字段对照，避免逐字段来回确认。

---

## 4. 构建期：离线补齐坐标管线

目录：

```
tools/coords/
  extract.mjs        # RAG md → 待补记录清单（含策略优先级）
  geocode.mjs        # 调高德 Web 服务，限速/缓存/断点
  validate.mjs       # 反向校验 + 置信度定级
  mapping.mjs        # 合并成 data/community-coords.json（稳定序列化）
  report.mjs         # 生成 data/coords-qa.md
  lib/amap-web.mjs   # REST 封装（超时/退避/错误码）
  lib/cache.mjs      # 磁盘缓存（gitignored）
```

### 4.1 补齐策略瀑布（按顺序命中即停）

| 优先级 | 策略 | 输入 | 适用 |
|---|---|---|---|
| 1 | `geocode-structured` | `address = 市+区+entity_name` | 大多数具名小区 |
| 2 | `geocode-address` | 记录的 `address` 字段（非空时） | 地址点位类记录（SH019/SH029 等） |
| 3 | `poi-text` | `/v3/place/text?keywords=entity_name&city=上海市&citylimit=true&types=120000` | 地理编码查不到但 POI 有 |
| 4 | `member-fanout` | 对 `entity_members` 逐个跑 1–3 | 联合项目（如 SH018 浦海/海二） |
| 5 | `alias-retry` | 用 `entity_aliases` 重跑 1–3 | 全名含生僻字/超长名 |

**不做**：用"附近 2 公里内任意小区"来猜——那会制造假坐标，比没有坐标更糟。

### 4.2 反向校验（本方案的核心质量闸门）

对每个候选坐标调 `/v3/geocode/regeo`，按规则定级：

| 情形 | 判定 | 参与召回 |
|---|---|---|
| AOI 名与 `entity_name`/别名归一化后相等 | `verified` | ✅ |
| AOI 名包含实体名或被包含（≥2 字） | `verified` | ✅ |
| 无 AOI，但最近的住宅 POI 名 = 实体名 | `matched` | ✅ |
| 仅地址级定位（地址点位类） | `matched`（kind=address） | ✅ 标注"地址点位" |
| `adcode` 与记录 `district` 不符 | `rejected` | ❌ 进 QA 清单 |
| 坐标不在上海 bbox（121.0–122.0 / 30.7–31.9） | `rejected` | ❌ 防外地同名串味 |
| 三次策略全失败 | `unresolved` + `reason` | ❌ 进 QA 清单 |

### 4.3 生命周期约束

- **限速**：默认 3 QPS（`--qps` 可调），高德 Web 服务额度以控制台为准，脚本不假设具体配额。
- **重试**：仅对 429/5xx/超时，指数退避 1s→2s→4s，最多 3 次；`INVALID_USER_KEY` 之类直接终止并打印配置指引。
- **磁盘缓存**：按"策略+查询串"哈希落盘，`--resume` 可断点续跑，避免重复烧额度。
- **可增量**：`--only SH016,SH017`、`--since <date>`（只补新增记录）。
- **密钥卫生**：Key 只从 `AMAP_WEB_KEY` 读；`.gitignore` 加 `tools/coords/.cache/`；脚本日志对 Key 做掩码；**禁止** `VITE_AMAP_WEB_KEY` 这种写法。

### 4.4 npm 入口

```json
"coords:extract":  "node --env-file=.env.local tools/coords/extract.mjs",
"coords:backfill": "node --env-file=.env.local tools/coords/geocode.mjs",
"coords:validate": "node --env-file=.env.local tools/coords/validate.mjs",
"coords:build":    "node tools/coords/mapping.mjs && node tools/coords/report.mjs",
"coords:check":    "node tools/coords/check-artifact.mjs"
```

`coords:check` 不需要网络与 Key：校验 artifact 的 schema、crs、id 覆盖、bbox、重复锚点——供 CI 与"无 Key 的贡献者"跑。

---

## 5. 运行时：空间检索

### 5.1 `src/evidence/spatial.ts`（纯函数，零依赖）

```ts
export const DEFAULT_RADIUS_M = 500;
export const HAVERSINE_R_M = 6_371_000;

export function haversineMeters(a: {lng:number;lat:number}, b: {lng:number;lat:number}): number;
export function formatDistance(meters: number): string;   // "180 米" / "1.2 公里" / "10 米内"
export function createSpatialIndex(artifact: CoordArtifact): SpatialIndex;
```

`SpatialIndex.findNearby({ lng, lat, radiusM = 500, city, limit = 10 })`：

1. **bbox 预筛**：`dLat = r/111320`，`dLng = r/(111320*cos(lat))`，先砍掉 99% 锚点（1057 条线性扫描也只要微秒级，但预筛让逻辑对更大的库也可扩展）。
2. **精确 haversine** 判定 `distance <= radius`。
3. **按 recordId 去重**，保留最近锚点（一条记录多个成员点时，报告只出一条，标注 `kind`）。
4. 距离升序、`limit` 截断。
5. 城市过滤：`city` 给了就只留该城市锚点（多城市阶段必需）。

`formatDistance`：`<10` → `"10 米内"`；`<1000` → 取整到 10 米 → `"180 米"`；`>=1000` → 一位小数 → `"1.2 公里"`。

### 5.2 `src/evidence/coords.ts`（加载与降级）

- `loadCoords()` 返回 memoized Promise，`fetch(`${import.meta.env.BASE_URL}data/community-coords.json`)`。
- **校验失败或 404 → 返回 `null`**，空间能力整体静默降级（报告页不出现该区块），**绝不**因为缺坐标而让报告/查询失败。
- 提供注入点 `setCoordsForTest(artifact)`，单测不碰网络。

### 5.3 组装

```ts
// src/evidence/browser.ts
const rag = createHistoricalRag(libraryText, { spatial: await loadCoords() });
```

`createHistoricalRag(markdown, options?)` 保持同步纯函数：如果在 `retrieveEvidence` 里 `await` 一个外部 Promise 会污染现有测试与调用方，所以**只在 `retrieveEvidence` 内使用已注入的索引**，加载交给调用方（浏览器侧 await 一次即可）。

---

## 6. 接入点（四处，缺一不可）

| # | 位置 | 改动 | 为什么 |
|---|---|---|---|
| 1 | `src/core/types.internal.ts` + `docs/interfaces.md` | 扩 `LocationQuery` / `EvidenceResult` | 全链路的数据契约 |
| 2 | `src/app/photo-service.ts` + `src/app/app.js` | `run({photos, location})` 把 `photoPlace{lng,lat}` 传进编排器 | 否则照片报告的检索步骤拿不到坐标，空间召回永远为空 |
| 3 | `src/evidence/retrieve.ts` | `retrieveEvidence` 末尾追加 `spatial`，并按"双模态合并"规则去重 | 照片报告的证据区块 |
| 4 | `src/app/app.js`（报告页 + `mp-sheet`） | 新增「周边 500 米内关联小区」区块；地图选点面板内即时显示 | 用户可见的 DoD 落点 |

### 6.1 双模态合并规则（报告页展示顺序）

| 情形 | 标记 | 展示 |
|---|---|---|
| 名称命中 **且** 500m 内 | `双命中` | 最前，可信度最高 |
| 名称命中、无坐标/超 500m | `名称命中` | 其次（现有行为） |
| 只有空间命中、名称不匹配 | `位置命中` | 标注「可能已改名 / 别名不同，未按名称匹配」 |
| 500m 内无任何锚点 | — | 空态：「500 米内未匹配到历史记录。**未匹配不等于没有风险。**」 |

每条必须同时显示：名称 / 区 / `距选点 180 米`（**明确是直线距离**）/ 关联方式（本小区 · 联合项目成员点 · 地址点位）/ 置信度（已核验 · 仅名称匹配）。

---

## 7. 地图选点性能与配额保护

### 7.1 现状问题（实测代码）

| 问题 | 位置 | 代价 |
|---|---|---|
| 程序化移动触发重复识别 | `runSearch` / `initMap(initial)` 先 `setCenter` 再自己 `resolveAt`，而 `moveend` 又挂了 `onMoved` | 一次搜索 = 2 次逆地理 + 2 次周边 POI = 4 个请求 |
| 无坐标缓存 | 每次 `resolveAt` 都打两个接口 | 绕着同一栋楼拖 10 次 = 20 个请求 |
| 名称与坐标不同源 | 点击「使用这个位置」时名字取 `picked`、坐标取实时 `getCenter()` | 拖动后快速点击 → 标签与坐标错配 |

### 7.2 方案

1. **程序化移动抑制**：`programmaticMove` 标志，`setCenter` 前置位、`moveend` 消费；`moveend` 里只在"用户拖动"时排去抖。
2. **两级缓存**（`src/ui/map/resolve-cache.ts`）：
   - 精确点 memo：中心距上次识别点 <25 m 直接复用。
   - 网格缓存：`step = 0.001°`（≈111 m 纬向 / 95 m 经向 @31°N），key `${round(lng/step)}:${round(lat/step)}`。
   - 容量 64 条 LRU 淘汰，TTL 10 分钟，**只存内存**（不写 localStorage，避免位置残留）。
3. **缓存命中时必须重算距离**：缓存条目保存 POI 自身坐标，命中后按**当前准星**重新算距离。否则"距准星 40 米"最多会偏 100 米——这是缓存最容易做错的地方。
4. **节流 + 单飞**：`MIN_INTERVAL_MS = 900`，同一时刻最多 1 个在途请求；拖动期间只保留最后一次。
5. **失败退避**：超时/限额 → 1s→2s→4s→8s（上限），并提示"高德接口繁忙，可稍后重试或直接搜索小区名"。
6. **可观测**：`src/ui/map/metrics.ts` 计数 `geocode/poi/cacheHit/cacheMiss/throttled/failures`，dev 下挂 `window.__mapMetrics`；把"10 次连续拖动"的请求数写进 `docs/map-performance.md`。

### 7.3 预期效果

| 场景 | 现状 | 改后 |
|---|---|---|
| 同一街区拖 10 次 | 20 请求 | 2–3 请求（命中网格缓存） |
| 点一次搜索 | 4 请求 | 2 请求 |
| 反复开关地图 | 每次重建 Map 实例 | 复用实例 + `resize()` |

---

## 8. 定位降级与多城市中心切换

### 8.1 `src/ui/map/geolocate.ts` 升级

**两阶段采样**：

| 阶段 | 参数 | 提前结束条件 |
|---|---|---|
| A 高精度 | `maxSamples: 3`, `maxWaitMs: 3500`, `enableHighAccuracy: true` | 任一采样 `accuracy ≤ 25` 立即收工 |
| B 粗定位兜底 | `enableHighAccuracy: false`, `maxWaitMs: 2000`, 1 次 | 仅当 A 无样本或最优精度 >150 m |

返回结构化结果：`{ samples, merged, quality: "good" | "fair" | "poor", errorCode, phase }`。

- `good`：≤30 m；`fair`: 30–100 m；`poor`: >100 m。
- **`poor` 时不允许自动回填小区名**（现在 `locateCurrent` 会拿最近候选直接填，等于把 200 米误差变成"这个小区"）。
- 错误码分档文案：`1` 拒绝授权 / `2` 位置不可用 / `3` 超时 / 非 HTTPS（`file://` 无定位）。

**弱信号引导**（`poor` 或无样本时，sheet 内三选一 CTA）：

1. 「在地图上手动选点」→ 直接开 picker（推荐，最准）
2. 「搜索小区名」→ 聚焦搜索框
3. 「手动填写名称」→ 聚焦输入框

并给一句解释：「室内 GPS 常偏 50–200 米，蓝点可能落在隔壁楼，手动选点更准。」

### 8.2 多城市中心切换

新增 `src/ui/map/cities.ts`：

```ts
export interface CityConfig { name: string; adcode: string; center: [number, number]; zoom: number; hasLibrary: boolean }
export const CITIES: CityConfig[] = [
  { name: "上海", adcode: "310000", center: [121.4737, 31.2304], zoom: 16, hasLibrary: true },
  { name: "北京", adcode: "110000", center: [116.4074, 39.9042], zoom: 16, hasLibrary: false },
  // 广州 / 深圳 / 杭州 / 南京 / 苏州 / 成都 / 武汉 / 西安
];
export function cityByName(name?: string): CityConfig;  // 未知城市退回上海
```

- `DEFAULT_CENTER` 改为从 `cities` 取，不再硬编码。
- 切换动作：`map.setZoomAndCenter(zoom, center, false, 300)`（AMap 2.0 支持平滑过渡），并同步 `PlaceSearch({ city, citylimit: true })`。
- **诚实边界**：`hasLibrary=false` 的城市，空间召回与小区查询都显示「该城市暂无历史资料库；地图选点仍可用」——不假装能查。
- 城市选择持久化到内存（不写 localStorage）。

---

## 9. 测试矩阵

| 文件 | 用例 |
|---|---|
| `src/evidence/spatial.test.mjs` | haversine 参考对（误差 <0.5%）；499/500/501 m 边界；bbox 边界（高纬 cos 修正）；按 recordId 去重保留最近；升序；limit；空锚点；`formatDistance` 三档 |
| `src/evidence/coords.test.mjs` | schema 校验（缺字段/crs 错/id 重复/坐标越界全拒绝）；404 与坏 JSON → null 且不抛；memoize 只 fetch 一次 |
| `src/evidence/retrieve.test.mjs`（扩） | 无坐标时 `spatial` 不出现；有坐标时出现；跨城市不混；名称命中与空间命中同 id 只出一条且标 `双命中` |
| `src/ui/map/resolve-cache.test.mjs` | 同格命中 / 邻格未命中；TTL 过期；LRU 淘汰；在途去重；退避序列；**命中后距离按新准星重算** |
| `src/ui/map/geolocate.test.mjs`（扩） | ≤25 m 提前结束；A 失败转 B 粗定位；quality 三档；错误码 1/2/3；abort 后不再发起 B 阶段 |
| `src/ui/map/cities.test.mjs` | 城市名唯一、adcode 6 位、经纬度在合法范围；未知城市退上海 |
| `src/evidence/spatial.dod.test.mjs` | **DoD 固化**：合成记录「旧名小区 A」+ 已知坐标；在 180 m 处用完全无关名称选点 → 召回且距离≈180；在 620 m 处 → 不召回 |

手工 QA（写进 `docs/spatial-qa.md`，附 CDP 截图）：

1. 人民广场 → 500 m 内 0 条（合理空态）
2. 浦江颐城尚院附近 → 命中 SH016 且显示距离与"已核验"
3. 连续拖动同街区 10 次 → `__mapMetrics` 请求数 ≤3
4. 拒绝定位权限 → 引导文案与 CTA 正确
5. DevTools 覆盖为 `accuracy: 200` → 出现"低精度"提示且**不回填**小区名
6. 切北京 → 地图平滑移动 + 「该城市暂无历史资料库」
7. 弱网（离线）→ 地图报错可读，手动搜索仍可用

---

## 10. 20 天落地路线（每周质量闸门）

有 20 多天时，策略不是"多做功能"，而是**用时间买掉不确定性**。核心原则：

> 前 10 天把"功能能跑"做出来，后 10 天把"跑出来的结果是对的"证明出来。
> 第 16 天进入冻结期，之后只修 bug，不加功能。

### 10.1 周节奏

| 周 | 主题 | 交付物 | 质量闸门（G 不达标不进入下一周） |
|---|---|---|---|
| W1（D1–D5） | **地基与数据** | 契约冻结；`spatial.ts`/`coords.ts`；管线 v1；坐标覆盖率 80%+ | G1：覆盖 ≥85%、verified ≥80%、区县一致 ≥95%、`coords:check` 通过 |
| W2（D6–D10） | **闭环可用** | 报告页空间区块；双模态合并；配额保护；弱网降级；多城市 | G2：DoD 自动测试过；10 次拖动 ≤3 请求；6 个城市可切换 |
| W3（D11–D15） | **质量攻坚** | 人工评测集结论；真机矩阵；错误注入；无障碍；性能数字 | G3：坐标 benchmark 误差中位数 ≤60m；召回 precision/recall ≥90%；真机 6/6 |
| W4（D16–D20） | **冻结与答辩** | 文档定稿；指标表；Demo 脚本；录屏；离线备用演示 | G4：零 P0 bug；演示连续两次跑通；陌生人按 README 走通 |

### 10.2 只有"时间"才买得到的四件事（W1–W3 必须做）

1. **人工 ground truth 评测集**（W1 末尾开始，W3 收口）
   - 分层抽样 80 个小区（中心城区 / 郊区 / 门牌点位 / 联合项目各 20），在坐标拾取器上逐个人工核验
   - 得到坐标误差分布 → 汇报"中位数 X 米、P90 Y 米"
   - 这是唯一能让"坐标准不准"变成数字的办法，也是评审最认的证据

2. **真实改名案例端到端验证**（W2–W3）
   - 在上海找 3–5 个确有曾用名/改名的真实小区，用知识库里的旧名 + 地图 POI 的新名
   - 实际选点验证"改名也能召回"——**不要只靠合成 fixture 交差**

3. **真机矩阵 + 错误注入**（W3）
   - 真机：iOS Safari / Android Chrome / 微信内置浏览器 / 低端安卓（重点：`<dialog>` 在旧 X5 内核的兼容性）
   - 错误注入 12 项：断网、Key 失效、限额 429、超时、拒绝权限、三次拒绝后永久拒绝、地下室弱信号、`file://`、跨城同名、缓存过期、artifact 404、坐标越界

4. **陌生人验收**（W4，D17–D18）
   - 找 2 位没参与开发的人，只给 README 让他们自己走一遍，记录每一处卡点
   - 这一步发现的可用性问题，通常比内部自测多一倍

### 10.3 本轮新增的工作拆解（在 P0–P5 之上）

| 编号 | 工作 | 落在哪周 | 产出 |
|---|---|---|---|
| X1 | ground truth 80 点人工核验 | W1–W3 | `data/coords-benchmark.csv` + 误差分布 |
| X2 | 30 个空间召回场景标注（该召回/不该召回） | W2 | `data/spatial-benchmark.md` |
| X3 | 真实改名小区验证 | W2–W3 | `docs/spatial-real-cases.md` |
| X4 | 真机矩阵 + 12 项错误注入 | W3 | `docs/map-qa.md`（含截图） |
| X5 | 指标表 + 前后对比图 | W3 | `docs/map-metrics.md` |
| X6 | Demo 脚本（3 分钟）+ 录屏 + 离线备用演示 | W4 | `docs/demo-script.md` + 视频 |
| X7 | 陌生人验收记录 | W4 | 卡点清单 + 修复记录 |

### 10.4 冻结期纪律（D16 起）

- 只接受 P0/P1 缺陷修复，新功能一律进 backlog
- 任何改动后必须跑全量测试 + `coords:check` + 一次手工冒烟
- 演示环境单独准备：预置 Key、预置一次成功的报告、断网可演示的截图/录屏

**PR 拆分**（避免大 PR 卡评审）：

1. `feat/spatial-data`：管线 + artifact + QA（不含 UI，可独立评审）
2. `feat/spatial-runtime`：types + retrieve + photo-service + app.js 报告区块（依赖 1）
3. `feat/map-quota-city`：缓存/节流/降级/多城市（与 2 并行，但**都改 `location-picker.ts`**，须按顺序合）

**冲突预警**：PR #12（免 Key 双图样板间）正在改 `src/app/app.js` 与 `app.css`。我们的报告区块也在 `app.js`——建议 #12 合入后再动 `app.js`，或只新增函数 + 一个挂载点，把冲突面压到最小。

---

## 11. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| Web 服务 Key 未申请/额度不足 | 管线跑不完 | 先 `--limit 20` 验证策略；artifact 增量提交；无 Key 时 CI 只跑 `coords:check` |
| 地理编码把外地同名小区返回 | 假坐标 | `citylimit=true` + adcode 比对 + 上海 bbox 硬校验 |
| 联合项目一址多点 | 召回口径混乱 | `kind: member` 展开，报告标注"联合项目成员点，不代表该小区单独存在问题" |
| 500 m 内相邻小区串味 | 误报 | 显示 `kind` + 置信度 + 显式免责；半径可配（默认 500，UI 提供"查看 1 公里内"） |
| 直线距离被误读成步行距离 | 误导 | 文案统一写"直线距离"，且不放"步行 X 分钟" |
| 坐标 ±50 m 误差 | 边界记录抖动 | 边界附近（450–550 m）在 UI 标注"接近 500 米边界，建议人工核对" |
| 缓存导致距离显示错误 | 可信度崩 | 缓存只存 POI 坐标，距离一律按当前准星实时算（见 7.2-3） |
| 位置隐私 | 合规 | 坐标只在本机内存与报告对象里；不写 localStorage；除高德 API 外不外发 |

---

## 12. 待拍板（开工前需要回答）

1. **Web 服务 Key**：有没有？谁提供？日额度大概多少？（决定能否一次跑完全量 1057 条）
2. **契约变更**：`LocationQuery` 扩 `lng/lat` + `EvidenceResult.spatial`，谁负责在 `interfaces.md` 上点头？我可以直接出提案 PR。
3. **召回口径**：默认 500 m 是否包含 `member`（联合项目成员点）与 `address`（地址点位）？我的建议是**都包含但明确标注**，收窄会漏掉 DoD 想覆盖的改名场景。
4. **多城市范围**：只做"地图中心可切 9 城 + 诚实提示无资料库"，还是后续要给其他城市也建知识库？（后者超出本 FR，应先立项）

---

## 13. 完成定义（Definition of Done）

- [ ] `data/community-coords.json` 入库，`coords:check` 通过，覆盖率/置信度达标并写进 `data/coords-qa.md`
- [ ] 报告页出现「周边 500 米内关联小区」，含距离/关联方式/置信度/免责
- [ ] DoD 自动化测试通过（180 m 召回、620 m 不召回、名称完全无关）
- [ ] 连续拖动 10 次请求数 ≤3，且写进 `docs/map-performance.md`
- [ ] 弱信号三选一引导可用；`poor` 时不自动回填小区名
- [ ] 城市切换平滑且诚实提示
- [ ] `docs/interfaces.md`、`docs/map-setup.md`、`README.md` 与新行为一致（清掉"不做：把经纬度写进报告"这句过时描述）
- [ ] 全量测试通过；gh-pages 构建通过；不新增任何服务端依赖
- [ ] 80 点人工 ground truth：坐标误差中位数 ≤60 米、P90 ≤150 米（写进 `docs/map-metrics.md`）
- [ ] 真实改名小区端到端验证 ≥3 例（`docs/spatial-real-cases.md`）
- [ ] 30 个空间召回场景 benchmark：precision ≥90%、recall ≥90%
- [ ] 真机矩阵 6/6 通过；12 项错误注入全部有预期表现（`docs/map-qa.md`）
- [ ] 陌生人按 README 独立走通，卡点已修复或记入已知问题
