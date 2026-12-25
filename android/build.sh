#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
bt="$ANDROID_HOME/build-tools/36.0.0"
platform="$ANDROID_HOME/platforms/android-36/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out"/{classes,dex,assets/www}
VITE_AMAP_KEY= VITE_AMAP_SECURITY= npm run build
cp -R dist/. "$out/assets/www/"
if [[ -n "${FXC_MAP_FROM_APK:-}" ]]; then
  # Reuse only the unchanged map bundle from the verified previous release.
  printf '%s  %s\n' 76a00afc9a3cedb22726e86f08d6de593dda4f9dba14826440788cc97e0eb85d "$FXC_MAP_FROM_APK" | sha256sum -c -
  unzip -p "$FXC_MAP_FROM_APK" assets/www/map.js > "$out/assets/www/map.js"
  unzip -p "$FXC_MAP_FROM_APK" assets/www/map.html > "$out/assets/www/map.html"
else
  node android/build-map.mjs "$out/assets/www"
fi
node_modules/.bin/esbuild android/bridge.js --bundle --platform=browser --target=chrome105 --format=iife --minify --outfile="$out/assets/www/mobile.js"
python3 - "$out/assets/www" <<'PY'
from pathlib import Path
import sys,re
root=Path(sys.argv[1])
html=root/'index.html'
s=html.read_text().replace('允许此网站获取你的位置？','允许房小查使用位置，通过高德查询附近小区？')
assert '</body>' in s and 'id="help"' in s
s=re.sub(r'<p>localhost 照片分析.*?</p>', '<p>照片分析和小查问答合计每天 50 次，按本机安卓用户计数，北京时间零点重置。确认后，房小查服务会将所选照片或问题转交 DeepSeek，使用每日变化的设备摘要计数。小区检索与样例可离线使用。</p>',s)
s=re.sub(r'<p>「使用当前位置」.*?</p>', '<p>在地图上选点或定位时，高德地图会处理查询内容和相关位置。允许定位后可查询附近小区，也可拒绝并手动搜索或选点。</p>', s)
s=s.replace('这是一个可独立打开的手机端前端','房小查 Android 版 1.1.4').replace('当前浏览器的本机存储','本机应用存储').replace('清理站点数据、隐私模式、换浏览器或更换设备','清除应用数据、卸载应用或更换设备')
s=s.replace('</body>','<script src="./mobile.js"></script></body>')
html.write_text(s)
mapjs=root/'map.js'
mapjs.write_text(mapjs.read_text().replace('浏览器拒绝了定位权限。请在地址栏的锁形图标里允许定位','未开启定位权限。请在系统设置中允许房小查获取位置'))
for js in (root/'assets').glob('*.js'):
    s=js.read_text().replace('DeepSeek（deepseek-flash，由开发者本机配置）','房小查服务并转交 DeepSeek').replace('发送给 DeepSeek。','通过房小查服务发送给 DeepSeek。').replace('开发者尚未配置模型服务，请联系开发者完成本机配置后重试。','照片分析服务暂不可用，请稍后重试。').replace('本地照片分析接口不可用，请确认开发者已启动 npm run dev 后重试。','照片分析暂不可用，请检查网络。').replace('已导出 JSON 报告，可用于留存','请选择报告保存位置')
    js.write_text(s.replace('均保存在本机浏览器','均保存在本机应用').replace('可在浏览器设置中开启','可在系统设置中为房小查开启定位权限'))
PY
"$bt/aapt2" compile --dir android/res -o "$out/res.zip"
"$bt/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml -A "$out/assets" -o "$out/base.apk" "$out/res.zip"
# Compile current Java sources even when reusing the previous map bundle.
javac -encoding UTF-8 --release 8 -classpath "$platform" -d "$out/classes" android/MainActivity.java android/MapActivity.java android/CaptureProvider.java
jar cf "$out/classes.jar" -C "$out/classes" .
"$bt/d8" --lib "$platform" --min-api 28 --output "$out/dex" "$out/classes.jar"
(cd "$out/dex" && zip -q -0 "$out/base.apk" classes.dex)
"$bt/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
: "${FXC_STORE:?Provide a private PKCS12 keystore path}" "${FXC_PASS:?Provide its password}"
apk=Fangxiaocha-1.1.4.apk
"$bt/apksigner" sign --ks "$FXC_STORE" --ks-pass env:FXC_PASS --ks-key-alias fangxiaocha --out "$apk" "$out/aligned.apk"
"$bt/apksigner" verify --verbose --print-certs "$apk"
"$bt/zipalign" -c 4 "$apk"
"$bt/aapt2" dump badging "$apk" | head -n 15 || true
unzip -tq "$apk"
sha256sum "$apk" | tee "$apk.sha256"
