# 空间关联检索：怎么跑、怎么验、坏了怎么退

> 对应 FR-2.3（GCJ-02 500 米半径 + 名称 双模态），完整设计见
> [spatial-association-plan.md](./spatial-association-plan.md)。

## 1. 一句话结构

```
RAG/小区历史问题.md                  ← 权威数据（1057 条，人工维护）
        │  tools/coords/extract.mjs      （复用 src/evidence/parser.ts，不写第二份解析）
        ▼
tools/coords/.work/plan.json         ← 待补清单 + 策略分配（不联网）
        │  tools/coords/backfill.mjs     （高德 Web 服务：地理编码 → 逆地理反向校验）
        ▼
tools/coords/.work/resolved.json     ← 每条记录的锚点 + 置信度（可断点续跑）
        │  tools/coords/build.mjs        （bbox 过滤 + 合并 + 质量报告）
        ▼
data/community-coords.json           ← 运行时产物（GCJ-02）
data/coords-qa.md                    ← 覆盖率/置信度/未解析清单
        │  src/evidence/coords.ts       （严格校验 + 懒加载，失败降级为 null）
        ▼
src/evidence/spatial.ts              （纯函数：haversine + bbox 预筛 + 去重排序）
        ▼
报告页「周边 500 米内关联小区」 / 地图选点面板「周边 500 米内历史记录」
```

## 2. 跑一遍需要什么

| 依赖 | 说明 |
|---|---|
| Node ≥ 22.8 | 需要原生类型剥离（直接 import `.ts`）与 `--test-isolation`；本项目实测 Node 24 |
| `AMAP_WEB_KEY` | **「Web服务」类型的 Key**，不是「Web端(JS API)」。写在 `.env.local`，绝不能加 `VITE_` 前缀 |
| 额度 | 每条记录最多 3–6 次请求；1057 条全量约 3000–6000 次。先 `--limit 20` 试策略 |

```bash
# 0) 先看清要补什么（不联网、不耗额度）
npm run coords:extract

# 1) 抽 20 条试策略，确认命中率再全量
npm run coords:backfill -- --limit 20 --qps 3

# 2) 全量（可随时中断，--resume 默认开启：已有结果会跳过）
npm run coords:backfill -- --qps 3

# 3) 合成产物 + 质量报告，然后自检
npm run coords:build
npm run coords:check -- --strict

# 或者：填好 Key 之后一条命令跑完 backfill → build → check
npm run coords:full
```

单条重跑：`npm run coords:backfill -- --only SH016,SH018 --force`

## 3. 置信度口径

| 判定 | 含义 | 参与 500 米召回 |
|---|---|---|
| `verified` | 逆地理的 AOI / 周边 POI 名命中原名或别名 | ✅ |
| `matched` | 区县一致、AOI 像住宅或周边有住宅 POI，但名称没命中（可能改名） | ✅ |
| `rejected` | 区县不符、坐标落在上海 bbox 外、或 AOI 是政府/商场/学校/工程名 | ❌ |
| `unresolved` | 所有策略都没结果，或命中被 `SUSPECT_AOI` / `CLUSTER_REJECTED` 拦截 | ❌ |

四条硬规矩：

1. **坐标一律 GCJ-02**。`crs` 字段不是 `GCJ-02` 时运行时直接拒绝加载。
2. **反向校验是唯一可信来源**。只信地理编码的返回值等于放任"外地同名小区"混进来。
3. **bbox 双重过滤**（backfill 一次、build 一次、check 再验一次），上海范围 120.85–122.12 / 30.68–31.88。
4. **坐标离散度过滤**：同一坐标被 ≥3 个不同小区名共用、且这些名字没有共同语义片段（如「呼玛三村」）时，判为地标/政府/工程点，整簇剔除；`coords:check --strict` 会拦下漏网的簇。

## 4. 没有 Key / 没有产物时会怎样

运行时会自动降级，**不影响任何既有功能**：

- 报告页的空间区块整块消失（不是报错、不是空白提示）
- 地图选点面板的"周边历史记录"一行不出现
- 小区查询、照片分析、历史记录全部照常

想在本地预览 UI 形态（**坐标是近似值，不要提交**）：

```bash
mkdir -p public/data
cp tools/coords/fixtures/demo-artifact.json public/data/community-coords.json
# 预览完记得删掉，避免把演示坐标当成真实数据发布
rm public/data/community-coords.json
```

## 5. 自检与回归

```bash
npm test                                   # 全量单测（含 180m 召回 / 620m 不召回 的 DoD 用例）
npm run coords:check                       # 产物 schema / crs / bbox
npm run coords:check -- --strict           # 额外要求覆盖率 ≥90%、verified ≥75%、可疑坐标簇 = 0
```

`npm run coords:check` 不需要 Key，也不发请求，适合放进 CI 当闸门。strict 额外检查"同一坐标被 ≥3 个没有共同语义片段的小区名共用"的坐标簇，防止政府楼/商场/工程点冒充小区锚点。

## 6. 运行时性能与配额（双通道状态机）

地图选点拆为两条互不阻塞的通道：**通道 1（周边 500m 历史）**纯本地内存实时计算，**通道 2（当前小区命名）**非阻塞请求高德逆地理并带条件回退与缓存保护。

| 机制 | 值 | 作用 |
|---|---|---|
| 通道 1：实时空间召回 | `mapmove` rAF 合批，0 请求 | 1057 条本地内存微秒级召回，拖动过程 ≤1 帧实时刷新 500m 列表 |
| 通道 2：松手命名去抖 | 220 ms | `movestart` 立即作废旧点并禁用确认按钮，松手后才发起命名 |
| 条件化 `PlaceSearch` | `regeocode.pois` 优先（半径 300m） | 逆地理已带合格带坐标住宅点时省掉第 2 次请求；商场/底商街区自动回退 |
| 地图搜索本地优先 | 本地模糊索引 + 锚点飞点 | 已收录小区 0 网络秒飞点；库外小区自动回退高德 `PlaceSearch` |
| 降级安全边界 | 本地锚点 ≤200 m（100–200m 标“附近小区”） | 逆地理受限时 >200m 绝不自动套用隔壁问题小区名，并提供手填名称兜底 |
| 请求节流与缓存 | 900 ms 节流 + 0.001° 网格缓存（TTL 10 分钟，LRU 64，仅内存） | 绕同一栋楼拖动只打一次接口，不写 localStorage / sessionStorage，不静默预取 |
| 定位转换与门控 | 本地 `wgs84ToGcj02`（0 请求）+ `accuracy` 门控 | >300m 暂停自动 500m 匹配，>100m 不自动回填小区名 |
| 小区报告自动关联 | 本地锚点直查，0 请求 | 打开任意已定位上海小区历史报告即自动展示周边 500m 其他关联小区 |

缓存命中后**距离一律按当前准星重算**（缓存里存的是 POI 自身坐标），否则最多会偏 100 米。

## 7. 多城市

`src/ui/map/cities.ts` 里 9 个城市中心，地图面板右上角可切换。上海以外诚实提示
「该城市暂无历史资料库，地图选点仍可用」——不假装能查。

## 8. 已知边界

- 直线距离不是步行距离，UI 上一律写"（直线）"。
- 坐标误差中位数未知之前，500 米边界附近（450–550 米）的记录可能抖动，属于已知限制。
- 历史记录不代表当前状态；未命中不等于没有风险——空态文案必须保留这句。

## 9. 契约提案（待 A 批准，当前**未**实施）

现在的实现刻意**不碰**冻结契约：空间关联只在 UI 层算，`FinalReport` / `EvidenceResult` 一个字段都没加。
理由是三个严格校验器会同时受影响，改错就会让整个分析流程报 `INVALID_ANALYSIS_INPUT`：

| 位置 | 现状 | 若加字段要同步改 |
|---|---|---|
| `src/core/report-validation.ts:94` | `object(root.query, ["city","district","communityName","addressHint"])` | 白名单里加 `lng`/`lat`/`radiusM` 并逐字段校验 |
| `src/core/report-validation.ts:93` | `object(root, ["status","query","items"])` | 根白名单加 `spatial` |
| `src/core/analysis-validation.ts:24` | `plain(input, [... "location" ...])` | 无需改（location 已放行），但依赖上一条 |

建议的字段（要进契约时再动）：

```ts
export interface LocationQuery {
  city?: string; district?: string; communityName?: string; addressHint?: string;
  lng?: number; lat?: number; // GCJ-02
  radiusM?: number;           // 默认 500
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
  spatial?: SpatialAssociation[];
}
```

收益：空间关联能进导出 JSON 与编排器日志，可被端到端测试断言。
代价：改 3 处安全校验器 + `docs/interfaces.md` 版本号，且必须补"注入非法 spatial 应被拒绝"的负例测试。
