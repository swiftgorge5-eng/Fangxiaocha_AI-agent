房小查国内服务器迁移包
====================
原来部署在 ChatGPT Sites 的 DeepSeek 后端，在此转换为普通 Linux HTTP 服务。
保留同一接口协议、模型、图片分析和问答处理，所有请求直接访问官方 api.deepseek.com。
本机 SQLite 持久化帐号设备摘要每日计数，问答与图片合计 50 次，无全站次数上限，按 UTC+8 零点重置。
现有计数迁移需要单独安全导入；不包含现有用户数据、API Key 和签名文件。

目标：你有权限使用的国内服务器，Ubuntu 24.04 或兼容 Linux，Node.js 22.13+（推荐 24 LTS）。
1.1.4 已使用阿里云上海服务。以下为独立实例的安装说明；不要在已有生产服务上重复执行。
1. 解压并进入本目录，运行 node test.mjs（不产生真实 DeepSeek 费用）。
2. sudo bash install.sh，安全输入 DeepSeek Key；只监听本机 127.0.0.1:8765，不改原有网站。
3. 由管理员检查并将 nginx-location.conf 中的 location 添加到已有且受信任的 HTTPS server。
   sudo nginx -t 通过后才可 sudo systemctl reload nginx。
   用合法备案/符合要求、证书正确的 HTTPS 域名；不使用自签证书、不关闭验证。
4. 在国内移动网络打开 https://你的有效域名/fangxiaocha/，确认返回 JSON dailyLimit=50。
5. 独立部署时，在 android/MainActivity.java 设置最终 HTTPS API 根地址后重新签名打包 APK。旧 APK 根地址固定，不会自行迁移。
6. 停止新服务：sudo systemctl disable --now fangxiaocha-api。若需撤销反代，应仅删除新增的 location，验证后 reload。

注意：设备摘要用于额度计数，不是真实用户登录；恶意客户端可以伪造设备 ID。若需个人级严格额度，应引入用户身份认证。
服务器端 Key 不写进 APK。上游调用仍会计入你的 DeepSeek 账单。
