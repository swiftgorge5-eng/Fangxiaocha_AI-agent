# 坐标补齐质量报告

生成时间：2026-12-08T06:42:01.290Z
产物：`data\community-coords.json`

## 覆盖与置信度

| 指标 | 数值 | 门槛 |
|---|---|---|
| 知识库记录总数 | 1057 | — |
| 成功定到坐标 | 967 | — |
| **覆盖率** | **91.5%** | ≥90% |
| 锚点总数 | 969 | — |
| **verified 占比** | **83.5%** | ≥75% |

## 命中的策略分布

| 策略 | 记录数 |
|---|---|
| geocode-structured | 849 |
| poi-text | 64 |
| geocode-address | 54 |

## 置信度分布

| 置信度 | 锚点数 |
|---|---|
| verified | 809 |
| matched | 160 |

## 可疑 AOI 拦截（政府/工程/通用名）

被拦截记录：14 条
- SH212 通河一村1-4、69-70、72号：上海存志学校集团同洲模范学校通河六村校区
- SH275 工农新村（1、3号）：新场镇人民政府消防队
- SH278 工业新村：浦东商场(南汇店
- SH299 靖海桥大楼：浦东商场(南汇店
- SH319 勤丰教师楼：上海市浦东新区建平城东小学(靖海校区
- SH322 城南路154弄：浦东新区社区学院(川沙校区
- SH389 工农新村4-5：新场镇人民政府消防队
- SH398 城东大楼：上海聚明宾馆
- SH455 浦东新区兰庭苑：上海市浦东新区人民政府
- SH531 福泉路398弄：福乐酒店(上海虹桥机场淞虹路地铁站店
- SH774 城厢散区：上海国际旅游度假区新川路轻居酒店
- SH784 城厢社区散居点：上海国际旅游度假区新川路轻居酒店
- SH816 浦东新区万馨佳园小区：上海市浦东新区人民政府
- SH903 莱阳路218号：拟家宾馆

## 坐标簇拦截（同一坐标被 ≥2 个没有共同语义片段的小区名共用）

被拦截坐标簇：3 个，涉及记录 12 条
- 121.424751,31.220537：8 个名字（华山花园小区 / 宁龙花园 / 天申大厦…）→ 8 条记录
- 121.539383,31.298166：2 个名字（远东一村 / 杨浦区2022年佳木斯路小区（西块）屋面及相关设施改造工程…）→ 2 条记录
- 121.552686,31.178476：2 个名字（北蔡镇莲溪三村、莲业新村、莲安西路 125 弄 32 支弄综合整新项目 / 加东花园…）→ 2 条记录

## bbox 过滤（挡住外地同名小区）

被剔除的锚点：0

## 未解析记录

| 记录 | 名称 | 原因 |
|---|---|---|
| SH040 | 赤三第一小区 | NO_MATCH |
| SH042 | 东五小区 | NO_MATCH |
| SH069 | 春阳里四期 | NO_MATCH |
| SH073 | 华山花园小区 | CLUSTER_REJECTED |
| SH127 | 香山苑 | NO_MATCH |
| SH150 | 长江路小区（直管房） | NO_MATCH |
| SH206 | 银河家园（银河小区） | NO_MATCH |
| SH212 | 通河一村1-4、69-70、72号 | SUSPECT_AOI |
| SH269 | 宁龙花园 | CLUSTER_REJECTED |
| SH274 | 水产大楼 | NO_MATCH |
| SH275 | 工农新村（1、3号） | SUSPECT_AOI |
| SH278 | 工业新村 | SUSPECT_AOI |
| SH282 | 三中教工楼 | NO_MATCH |
| SH287 | 新华路一号 | NO_MATCH |
| SH292 | 卫星东路20号 | NO_MATCH |
| SH293 | 东门车站大楼 | NO_MATCH |
| SH294 | 东门教工楼 | NO_MATCH |
| SH296 | 育新2、3号 | NO_MATCH |
| SH298 | 镇政府职工大楼 | NO_MATCH |
| SH299 | 靖海桥大楼 | SUSPECT_AOI |
| SH308 | 海燕商厦 | NO_MATCH |
| SH309 | 建生楼 | NO_MATCH |
| SH312 | 惠东楼 | NO_MATCH |
| SH319 | 勤丰教师楼 | SUSPECT_AOI |
| SH322 | 城南路154弄 | SUSPECT_AOI |
| SH324 | 邮电大楼 | NO_MATCH |
| SH325 | 文教大楼 | NO_MATCH |
| SH326 | 供销社大楼 | NO_MATCH |
| SH327 | 振欣大楼 | NO_MATCH |
| SH328 | 丝网厂、八厂大楼 | NO_MATCH |
| SH348 | 卫星东路18弄 | NO_MATCH |
| SH363 | 申汇小区 | NO_MATCH |
| SH380 | 东门粮店 | NO_MATCH |
| SH389 | 工农新村4-5 | SUSPECT_AOI |
| SH398 | 城东大楼 | SUSPECT_AOI |
| SH455 | 浦东新区兰庭苑 | SUSPECT_AOI |
| SH473 | 锦众小区 | NO_MATCH |
| SH489 | 天申大厦 | CLUSTER_REJECTED |
| SH490 | 威宁花园 | CLUSTER_REJECTED |
| SH516 | 马赛花苑 | CLUSTER_REJECTED |
| SH531 | 福泉路398弄 | SUSPECT_AOI |
| SH546 | 佳木斯154弄 | NO_MATCH |
| SH561 | 远东一村 | CLUSTER_REJECTED |
| SH582 | 兆丰一期及二期 | CLUSTER_REJECTED |
| SH583 | 长宁88 | CLUSTER_REJECTED |
| SH587 | 圣约翰名邸 | CLUSTER_REJECTED |
| SH608 | 潍坊新村街道潍坊一村小区屋面及相关设施改造项目 | NO_MATCH |
| SH617 | 化工一四村（青春河以北）屋面及相关设施改造项目 | NO_MATCH |
| SH621 | 洋泾街道凌多小区屋面及相关设施改造项目 | NO_MATCH |
| SH624 | 虹口区2023年丰镇路55弄小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH634 | 堡镇向阳一村美丽家园建设工程 | NO_MATCH |
| SH636 | 延安中路1000号优秀历史建筑屋面修缮工程 | NO_MATCH |
| SH645 | 川沙新镇新源小区屋面及相关设施改造项目 | NO_MATCH |
| SH654 | 虹口区2024年逸仙路810弄小区美丽家园(屋面及相关设施改造)工程 | NO_MATCH |
| SH655 | 城桥镇城中社区美丽家园改造项目 | NO_MATCH |
| SH669 | 华漕镇祥宾一、二村“美丽家园”综合修缮项目 | NO_MATCH |
| SH678 | 黄浦区立新小区屋面及相关设施改造工程 | REQUEST_FAILED |
| SH682 | 2022年非成套里弄房屋江愚小区等居住条件改善工程（整体改造） | REQUEST_FAILED |
| SH686 | 杨浦区2022年佳木斯路小区（西块）屋面及相关设施改造工程 | CLUSTER_REJECTED |
| SH694 | 虹口区2022年黄浦北郊等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH700 | 报春三四村“美丽家园”综合修缮项目 | NO_MATCH |
| SH703 | 虹口区2021年海湾新苑等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH704 | 虹口区2021年丰镇路2弄等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH709 | 南码头路街道临沂七村小区屋面及相关设施改造项目 | NO_MATCH |
| SH715 | 虹口区2022年商建大楼等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH720 | 北蔡镇莲溪二村等小区屋面及相关设施改造项目 | NO_MATCH |
| SH721 | 黄浦区36号地块（北块）住宅综合修缮工程 | REQUEST_FAILED |
| SH723 | 虹口区2022年锦苑小区（标段二）美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH730 | 2022年精品小区（铁路公房等）住宅修缮工程 | NO_MATCH |
| SH731 | 徐行镇老公房小区旧住房修缮改造项目 | NO_MATCH |
| SH733 | 同济沪西屋面及相关设施改造工程 | REQUEST_FAILED |
| SH736 | 周浦镇南八创欣等小区屋面及相关设施改造项目 | NO_MATCH |
| SH746 | 虹口区2021年大一小区等美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH749 | 永丰街道办事处沈氏三宅等五处房屋修缮工程 | NO_MATCH |
| SH750 | 中山街道蓝天二村、中山东路32弄修缮 | NO_MATCH |
| SH763 | 北蔡镇莲溪三村、莲业新村、莲安西路 125 弄 32 支弄综合整新项目 | CLUSTER_REJECTED |
| SH774 | 城厢散区 | SUSPECT_AOI |
| SH776 | 富良楼 | NO_MATCH |
| SH784 | 城厢社区散居点 | SUSPECT_AOI |
| SH805 | 妙境路338弄1-6号、328-348号 | NO_MATCH |
| SH813 | 裕华小区 | NO_MATCH |
| SH816 | 浦东新区万馨佳园小区 | SUSPECT_AOI |
| SH838 | 新源小区 | NO_MATCH |
| SH841 | 宏伟老四幢 | NO_MATCH |
| SH854 | 谐趣鑫庭 | NO_MATCH |
| SH867 | 农科路21弄 | NO_MATCH |
| SH902 | 东篱春韵 | NO_MATCH |
| SH903 | 莱阳路218号 | SUSPECT_AOI |
| SH905 | 东四小区 | NO_MATCH |
| SH1055 | 加东花园 | CLUSTER_REJECTED |

## 口径说明

- 坐标一律为 **GCJ-02**（高德底图坐标系）。WGS-84 由浏览器本地 `wgs84ToGcj02` 换算；`AMap.convertFrom` 仅在显式开启时作为网络兜底。
- `verified`：逆地理命中原名/别名；`matched`：住宅 AOI 或周边住宅点一致、但名称未命中（可能改名）。
- 政府/商场/学校/工程名等非住宅 AOI 不再作为小区锚点；`rejected`、`unresolved`、`SUSPECT_AOI`、`CLUSTER_REJECTED` 均不参与 500 米召回。
- 直线距离不是步行距离；历史记录不代表当前状态。
