# 房小查 Android 1.1.2

在 Android 9 或更新版本上安装发行页的 APK，建议使用最新版 Android System WebView。原签名的旧版可直接升级。首页、小区检索、样板间和本机记录无需联网。

## 在线功能

- 打开「查小区」里的「定位找小区」即可搜索或选点。地图使用独立的 WebView，不开放照片、报告或模型接口。拒绝定位权限后仍可搜索和手动选点。
- 「拍照查房」支持系统相机和相册。照片分析和小查问答会先请求确认，再由房小查服务转交 DeepSeek。上传前请遮挡个人信息。模型输出仅供参考，请现场核实。
- 无需填写 API Key。每台设备上的安卓用户每天共享 20 次照片分析与问答请求，北京时间零点重置。提交的有效请求会占用次数。设备更换或切换安卓用户会分开计数。计数使用按日变化的设备摘要，服务端计数表不保存照片、对话或原始设备编号。
- 在报告中可导出 JSON 或调用系统打印。导出文件可能含照片、房源标签和坐标，请妥善保管。

## 源码构建

需要 Linux、Node 24、JDK 21、Android SDK Platform 36 和 Build Tools 36.0.0。设置 ANDROID_HOME。在项目根目录执行 npm ci，通过环境变量或本机 .env.local 提供高德 Web 端 JS API 的 VITE_AMAP_KEY 和 VITE_AMAP_SECURITY。地图源为 https://map.appassets.androidplatform.net 。客户端地图配置可被提取，请在高德平台限制来源和用量。禁止提交密钥、签名文件或真实环境配置。

使用 FXC_STORE 指定仓库外的 PKCS12 文件，别名为 fangxiaocha，通过 FXC_PASS 提供密码。运行 bash android/build.sh 后检查 APK 签名和校验文件。升级时保持签名一致并提升 versionCode。

模型密钥只配置在服务端。独立部署请先将 MainActivity.java 中的 SERVICE 改成自己的 HTTPS 地址，保留 /api/ 路径与末尾斜杠。服务只接收 assistant 和 photo-observations 两个 POST 请求，契约见项目 server 目录。模型密钥无需提供给构建机。
