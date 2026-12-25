#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
[[ $EUID == 0 ]] || { echo '请使用 sudo bash install.sh'; exit 1; }
NODE="$(command -v node || true)"
[[ -n "$NODE" ]] && "$NODE" --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; if(typeof fetch !== "function") process.exit(1)' >/dev/null 2>&1 || {
  echo '需要 Node.js 22.13+（推荐 24 LTS），并确保 node:sqlite 可用。未改动系统。'; exit 1; }
[[ "$NODE" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Node 路径不适合 systemd'; exit 1; }
[[ ! -e /etc/systemd/system/fangxiaocha-api.service && ! -e /opt/fangxiaocha-api && ! -e /etc/fangxiaocha-api.env ]] ||
  { echo '已存在房小查后端相关文件，停止以避免覆盖。'; exit 1; }
if ss -ltnH 'sport = :8765' | grep -q .; then echo '8765 已被占用，停止以避免影响其他服务。'; exit 1; fi
"$NODE" test.mjs
read -rsp '请输入房小查 DeepSeek API Key（不会显示）: ' API_KEY; echo
[[ "$API_KEY" =~ ^[a-zA-Z0-9_-]{16,256}$ ]] || { echo 'Key 格式错误，未改动系统。'; exit 1; }
install -d -m 0755 /opt/fangxiaocha-api
install -m 0644 worker.mjs server.mjs /opt/fangxiaocha-api/
(umask 077; printf 'DEEPSEEK_API_KEY=%s\nFXC_DATABASE=/var/lib/fangxiaocha-api/quota.sqlite\n' "$API_KEY" >/etc/fangxiaocha-api.env)
unset API_KEY
cat >/etc/systemd/system/fangxiaocha-api.service <<UNIT
[Unit]
Description=Fangxiaocha separate backend
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
DynamicUser=yes
StateDirectory=fangxiaocha-api
StateDirectoryMode=0700
EnvironmentFile=/etc/fangxiaocha-api.env
WorkingDirectory=/opt/fangxiaocha-api
ExecStart=$NODE /opt/fangxiaocha-api/server.mjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now fangxiaocha-api
for i in {1..10}; do
 if curl --silent --fail --max-time 2 http://127.0.0.1:8765/; then
   echo; echo '本机后端已启动；尚未配置公网 HTTPS，不改变现有 Nginx。'; exit 0
 fi
 sleep 1
done
echo '本机启动验证失败：请运行 sudo systemctl status fangxiaocha-api'
exit 1
