#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
bt="$ANDROID_HOME/build-tools/36.0.0"
platform="$ANDROID_HOME/platforms/android-36/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out"/{classes,dex,assets/www}
npm run build
cp -R dist/. "$out/assets/www/"
node_modules/.bin/esbuild android/bridge.js --bundle --platform=browser --target=chrome105 --format=iife --minify --outfile="$out/assets/www/mobile.js"
python3 - "$out/assets/www" <<'PY'
from pathlib import Path
import sys,re
root=Path(sys.argv[1])
html=root/'index.html'
s=html.read_text()
assert '</body>' in s and 'id="help"' in s
s=re.sub(r'<p>localhost 照片分析.*?</p>', '<p>照片分析和小查问答直连 DeepSeek，使用你自己的密钥，可能产生费用。关闭应用进程后密钥失效。样例和小区检索可离线使用。</p>',s)
s=re.sub(r'<p>「使用当前位置」.*?</p>', '<p>安卓版请直接输入小区名称或地址，暂不提供地图定位。</p>', s)
s=s.replace('这是一个可独立打开的手机端前端','房小查 Android 版 1.1.0').replace('当前浏览器的本机存储','本机应用存储').replace('清理站点数据、隐私模式、换浏览器或更换设备','清除应用数据、卸载应用或更换设备')
s=s.replace('</body>','<style>[data-action="tag-map"],[data-action="tag-locate"],[data-action="location-status"]{display:none!important}</style><script src="./mobile.js"></script></body>')
html.write_text(s)
for js in (root/'assets').glob('*.js'):
    s=js.read_text().replace('由开发者本机配置','使用个人密钥').replace('开发者尚未配置模型服务，请联系开发者完成本机配置后重试。','请在首页右上角的个人中心设置有效的 DeepSeek 密钥，然后重试。').replace('本地照片分析接口不可用，请确认开发者已启动 npm run dev 后重试。','照片分析暂不可用，请检查网络和个人密钥。').replace('已导出 JSON 报告，可用于留存','请选择报告保存位置')
    js.write_text(s)
PY
"$bt/aapt2" compile --dir android/res -o "$out/res.zip"
"$bt/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml -A "$out/assets" -o "$out/base.apk" "$out/res.zip"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$platform" -d "$out/classes" android/MainActivity.java
jar cf "$out/classes.jar" -C "$out/classes" .
"$bt/d8" --lib "$platform" --min-api 28 --output "$out/dex" "$out/classes.jar"
(cd "$out/dex" && zip -q -0 "$out/base.apk" classes.dex)
"$bt/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
: "${FXC_STORE:?Provide a private PKCS12 keystore path}" "${FXC_PASS:?Provide its password}"
apk=Fangxiaocha-1.1.0.apk
"$bt/apksigner" sign --ks "$FXC_STORE" --ks-pass env:FXC_PASS --ks-key-alias fangxiaocha --out "$apk" "$out/aligned.apk"
"$bt/apksigner" verify --verbose --print-certs "$apk"
"$bt/zipalign" -c 4 "$apk"
"$bt/aapt2" dump badging "$apk" | head -n 15 || true
unzip -tq "$apk"
sha256sum "$apk" | tee "$apk.sha256"
