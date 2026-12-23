/**
 * 新版前端的启动入口。
 *
 * 界面来自队友 2026-11-08 的单文件前端，这里按「界面与逻辑分离」拆成 app/app.js
 * 与 app/app.css；仓库里的 C（照片观察）与定位/地图能力通过两个适配器接进去：
 *   window.HomeSafePhotoService     -> src/app/photo-service.ts
 *   window.HomeSafeCommunityService -> src/app/community-service.ts
 *   window.HomeSafeLocationPicker   -> src/app/location-picker.ts
 *   window.HomeSafeSpatial          -> src/app/spatial-service.ts（坐标库空间关联）
 *   window.HomeSafeFuzzySearch      -> src/app/fuzzy-search-service.ts（小区名称模糊搜索）
 */
import "./app/app.css";
import "./app/location-picker.css";
import "./app/redesign.css";
import { installCommunityService } from "./app/community-service.ts";
import { installFuzzySearchService } from "./app/fuzzy-search-service.ts";
import { installLocationPicker } from "./app/location-picker.ts";
import { installPhotoService } from "./app/photo-service.ts";
import { installSpatialService } from "./app/spatial-service.ts";

installPhotoService();
installCommunityService();
if ("fxcMapPicker" in window && window.fxcMapPicker) {
  Object.assign(window, { HomeSafeLocationPicker: window.fxcMapPicker });
} else {
  installLocationPicker();
}
installFuzzySearchService();
// 空间索引注册服务门面，实际坐标产物在首次进入带位置报告或打开地图时按需懒加载（首屏 0 额外请求）。
installSpatialService();

// 先装好服务，再执行界面脚本：app.js 只在启动时读取一次 window.HomeSafePhotoService。
// 用动态 import 而不是静态 import —— 静态 import 会提升到文件顶部，抢在安装之前执行。
void import("./app/app.js");
