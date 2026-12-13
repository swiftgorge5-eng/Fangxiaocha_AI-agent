# 线上照片分析：Cloudflare Worker 部署手册

> 目标：让公开 URL 能上传照片做真实分析，同时 DeepSeek Key 只在服务端、每 IP 每天最多 5 次。
> 现状：代码已就绪，**尚未部署**（本地没有 Cloudflare 账号/域名）。

## 1. 前置

- Cloudflare 账号（免费版即可）
- 已申请 DeepSeek API Key（不要提交到仓库）
- 仓库根目录已能运行 `node --test --test-isolation=none "server/**/*.test.mjs" "worker/**/*.test.mjs"`

## 2. 安装 wrangler

```bash
npx wrangler --version
# 或 npm i -D wrangler
```

## 3. 配置

编辑 `wrangler.toml`：

```toml
name = "fangxiaocha-photo-api"
main = "worker/photo-api.mjs"
compatibility_date = "2026-12-01"

[vars]
ALLOWED_ORIGINS = "https://你的站点域名"
PHOTO_RATE_LIMIT = "5"
```

设置服务端 Key（不会进前端）：

```bash
npx wrangler secret put DEEPSEEK_API_KEY
```

可选：把限流计数放进 KV（否则用 isolate 内存，Worker 重启会重置）：

```bash
npx wrangler kv namespace create PHOTO_RATE_KV
# 把输出的 id 填到 wrangler.toml 的 [[kv_namespaces]]
```

## 4. 本地验证

```bash
npx wrangler dev worker/photo-api.mjs --port 8787
curl -s http://127.0.0.1:8787/api/photo-observations \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:5173' \
  -d '{"photos":[{"id":"p1","mimeType":"image/jpeg","data":"AAAA"}]}'
```

- 未配 Key：503 `SERVER_NOT_CONFIGURED`
- 第 6 次同一 IP：429 `RATE_LIMITED`
- 来源不在 `ALLOWED_ORIGINS`：403 `ORIGIN_DENIED`

## 5. 部署

```bash
npx wrangler deploy
```

记下输出的 `https://fangxiaocha-photo-api.<account>.workers.dev`。

## 6. 前端接入

在构建环境（`.env.local` 或 CI secret）设置：

```bash
VITE_PHOTO_API_BASE=https://fangxiaocha-photo-api.<account>.workers.dev
```

重新 `npm run build`。前端会请求：

```text
${VITE_PHOTO_API_BASE}/api/photo-observations
```

未设置时回退本机 `/api/photo-observations`；静态站未配置时提示“线上照片分析服务不可用”，不会假装能分析。

## 7. 验收

1. 公开 URL 上传 1–3 张照片，能出报告；
2. p95 < 15s（Worker + DeepSeek）；
3. 同一 IP 第 6 次返回 429；
4. 构建产物 `dist/` 搜不到 `DEEPSEEK_API_KEY` / `sk-`；
5. 浏览器 Console 无 CORS 错误。

## 8. 成本与回滚

- 免费额度：Workers 10 万请求/天；DeepSeek 按 token 计费。5 次/天/IP 是硬上限。
- 回滚：`npx wrangler rollback`，或把 `VITE_PHOTO_API_BASE` 清空重新构建，前端即回退本机接口。
- 不要把 `DEEPSEEK_API_KEY` 写进 `wrangler.toml`、`.env.example`、README 或前端 `VITE_*`。

## 9. Vercel Function 替代

若不用 Cloudflare，可把 `worker/photo-api.mjs` 的 `createWorkerHandler` 包成：

```js
// api/photo-observations.mjs (Vercel)
import { createWorkerHandler } from "../worker/photo-api.mjs";
const handler = createWorkerHandler({ apiKey: process.env.DEEPSEEK_API_KEY, allowedOrigins: [...] });
export default async function (req, res) { /* 适配 req/res 后调用 handler */ }
```

限流仍需 KV/Redis；不要用进程内存做生产限流。
