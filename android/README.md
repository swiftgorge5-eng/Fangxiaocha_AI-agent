# 房小查 Android

Android 9 及以上，请更新 Android System WebView。安装包内含本地前端和上海小区资料，无需电脑或本地服务器。可查小区、体验样板间、查看记录和导出 JSON。需要照片时通过系统文件选择器选图。

在首页右上角打开个人中心，设置个人 DeepSeek API Key。密钥仅保存在应用进程内，不写入安装包、网页或本地存储。在线分析和问答会向 DeepSeek 发送选定的照片或对话上下文，可能按账户计费。安卓版暂未接入高德定位，请手动输入小区信息。

## 从源码构建

在项目根目录使用 Linux、Node 24、JDK 17 或更高版本、Android SDK Platform 36 与 Build Tools 36.0.0。设置 ANDROID_HOME。执行 `npm ci`，再用 `bash android/build.sh` 构建。需通过 FXC_STORE 指定仓库之外的 PKCS12 文件，别名为 fangxiaocha，通过 FXC_PASS 提供密码。升级版本时沿用原签名并提高 versionCode。禁止提交签名文件或真实密钥。

构建脚本只调整安装包中的资源副本。应用仅允许本地页面使用原生接口，模型请求使用固定的 HTTPS 接口。使用公开版本前请核验 SHA-256。
