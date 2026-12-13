# 高德地图选点：Key 申请与配置

## 1. 去哪里申请

1. 注册/登录高德开放平台：https://console.amap.com/dev/id/choose
2. 完成**实名认证**（个人或企业）：https://console.amap.com/dev/user/permission
   - 未认证无法创建 Key。
3. 进入「应用管理 → 我的应用」：https://console.amap.com/dev/key/app
   - 点「创建新应用」，填应用名（例如 `antochuanchuan`）、类型选「出行」或「生活服务」。
4. 在该应用下点「添加 Key」：
   - **Key 名称**：随便填，例如 `web-jsapi`
   - **服务平台**：必须选 **Web端(JS API)**，不要选 Web服务 / Android / iOS
   - 勾选需要的服务，提交后得到 **Key**。
5. 在 Key 详情里复制**安全密钥（securityJsCode）**。
   - 2021-12-02 之后申请的 Key 必须配合安全密钥使用，否则地图会报 `INVALID_USER_KEY` / `USERKEY_PLAT_NOMATCH`。
6. （推荐）在该 Key 下配置**域名白名单**：开发期加 `localhost` 和 `127.0.0.1`；上线后加真实域名。
   - 白名单留空时高德默认不做域名限制，但 Key 容易被盗用。

## 2. 填到哪里

在**项目根目录**（与 `package.json` 同级）新建 `.env.local`：

```
VITE_AMAP_KEY=你复制的Key
VITE_AMAP_SECURITY=你复制的安全密钥
```

- `.env.local` 已被 `.gitignore` 里的 `*.local` 忽略，**不会进版本库**。
- 仓库里的 `.env.example` 是模板，不要直接改它填真 Key。
- 改完必须**重启 `npm run dev`**：Vite 只在启动时读取环境变量。
- 只允许 `VITE_` 前缀的变量暴露给前端。**这是公开变量**，任何人打开页面都能看到 Key，这是高德 JS API 的正常设计，靠域名白名单限制滥用，不要试图在纯前端「隐藏」它。

## 3. 没有 Key 会怎样

页面照常工作：小区查询、照片示例报告、历史记录都不受影响。点「定位找小区」或「在地图上选点」会弹出地图面板并在底部提示去配置 Key；「使用当前位置」会提示拿不到位置，可以直接手动填写小区名。

## 4. 这个功能做什么、不做什么

- **做**：拖动地图 → 准星对准的小区被识别出来（高德逆地理编码，优先返回小区面 `aois`，并用周边住宅 POI 交叉验证）；点「定位」用浏览器定位并在图上打一个蓝点，画面回到本人位置；搜索小区名直接把地图移过去；选好后把小区名带回「小区标签」或小区查询。
- **现状**：选点得到的经纬度会随报告保存在本地（`report.location`），并用于报告页「周边 500 米内关联小区」的空间召回。它**不进入** `FinalReport` 的冻结契约，也不参与风险评分；若要让契约带上坐标，需按 `docs/interfaces.md` 的流程由 A 批准。
- **不做**：把坐标当成风险证据。地理匹配只用于确认地点，历史资料不代表当前状态。
- **边界**：地理匹配不是风险证据；同名小区仍需人工核对；识别结果可能落在「只命中兴趣点」甚至「只有门牌号」，界面会明确标注是哪一档。
- **隐私**：只有用户主动打开地图或点定位时才请求高德；不会把照片、Key、地址线索发给高德。

## 5. 常见报错

| 现象 | 原因 |
|---|---|
| `INVALID_USER_KEY` | Key 填错，或服务平台不是「Web端(JS API)」 |
| 地图灰屏 + 控制台 `USERKEY_PLAT_NOMATCH` | Key 用了 Web 服务类型 |
| `INVALID_USER_DOMAIN` | 域名白名单里没有当前地址 |
| 地图能出来但没有小区名 | 该点只有门牌地址，换个位置或放大再拖 |
| 点「定位」没反应 | 非 https/localhost，或浏览器拒绝了定位权限 |

## 6. 白名单与本地开发的坑

白名单一旦填了，**就只认白名单里的域名**：`localhost`、`127.0.0.1`、`file://` 都会报 `INVALID_USER_DOMAIN`（地图面板会显示“高德地图脚本加载失败”）。

两种做法，选一种：

| 做法 | 做法细节 | 适合 |
|---|---|---|
| **双 Key**（推荐） | Key A 给线上，白名单只填 `swiftgorge5-eng.github.io`；Key B 给本地，白名单留空 | 本地和线上都要用 |
| 单 Key 加白名单 | 白名单里同时填 `swiftgorge5-eng.github.io` 和 `localhost`（部分版本不接受端口和 IP） | 只在一台机器上开发 |

验证白名单是否生效：让另一台没登录过你账号的电脑打开页面，地图应当报 `INVALID_USER_DOMAIN`；报错说明白名单确实在拦。改完白名单通常几秒到几分钟生效，验证前先强刷（Ctrl+F5）。

## 7. 构建期坐标管线需要另一个 Key

给知识库的 1057 条记录补坐标（`tools/coords/`）用的是**高德 Web 服务 API**，Key 类型与服务端限制都和 JS API 不同：

| 项 | JS API Key（页面用） | Web 服务 Key（管线用） |
|---|---|---|
| 平台类型 | Web端(JS API) | **Web服务** |
| 变量名 | `VITE_AMAP_KEY` + `VITE_AMAP_SECURITY` | **`AMAP_WEB_KEY`** |
| 是否进前端产物 | 会（公开变量，靠白名单限制） | **不会**，只在构建机环境里 |
| 用量 | 用户打开地图时 | 一次性批处理，约 3000–6000 次 |

千万不要写成 `VITE_AMAP_WEB_KEY`——`VITE_` 前缀会被 Vite 打包进前端，等于把服务端 Key 公开。

```bash
# .env.local 里加一行后：
npm run coords:extract                       # 只列清单，不联网
npm run coords:backfill -- --limit 20        # 先抽样
npm run coords:build && npm run coords:check
```

完整流程与口径见 [spatial-association.md](./spatial-association.md)。

## 8. 多城市

地图面板右上角可以切换城市（`src/ui/map/cities.ts`，9 个城市中心）。历史资料库目前只有上海，
切到其它城市时会明确提示「该城市暂无历史资料库，地图选点仍可用」——不假装能查。

## 9. 生产部署：安全密钥服务端代理（`/_AMapService`）

高德 JS API 2.0 在纯静态托管（如 `gh-pages`）下只能通过 `VITE_AMAP_SECURITY` 注入 `securityJsCode` 并依靠域名白名单防护。若用于自有域名生产部署，建议改用服务端代理模式，使安全密钥不进入前端产物：

| 模式 | 环境变量（二选一） | 前端产物含安全密钥 |
|---|---|---|
| **服务端代理（生产推荐）** | `VITE_AMAP_KEY` + `VITE_AMAP_SERVICE_HOST=https://你的域名/_AMapService`（**必须留空** `VITE_AMAP_SECURITY`，否则 `build:deploy` 失败） | 否（由网关在服务端附加 `jscode`） |
| **纯静态白名单** | `VITE_AMAP_KEY` + `VITE_AMAP_SECURITY` | 是（依赖高德控制台域名白名单） |

Nginx 反向代理参考配置（先拦截客户端自带的 `jscode` 参数，防止覆盖或重复注入服务端密钥）：

```nginx
location /_AMapService/ {
    if ($arg_jscode != "") {
        return 400;
    }
    set $args "$args&jscode=你的高德安全密钥";
    proxy_ssl_server_name on;
    proxy_pass https://restapi.amap.com/;
}
```
