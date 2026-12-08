# 坐标补齐质量报告

生成时间：2026-12-08T06:03:55.895Z
产物：`data\community-coords.json`

## 覆盖与置信度

| 指标 | 数值 | 门槛 |
|---|---|---|
| 知识库记录总数 | 1057 | — |
| 成功定到坐标 | 952 | — |
| **覆盖率** | **90.1%** | ≥90% |
| 锚点总数 | 954 | — |
| **verified 占比** | **85.0%** | ≥75% |

## 命中的策略分布

| 策略 | 记录数 |
|---|---|
| geocode-structured | 871 |
| poi-text | 44 |
| geocode-address | 37 |

## 置信度分布

| 置信度 | 锚点数 |
|---|---|
| verified | 811 |
| matched | 143 |

## 可疑 AOI 拦截（政府/工程/通用名）

被拦截记录：75 条
- SH056 蕃瓜弄小区：中铁二十四局蕃瓜弄小区项目经理部
- SH074 五钢淞冶公寓：上海市宝山区人民政府
- SH122 华馨园 （蕰川路1438号）：上海市宝山区人民政府
- SH127 香山苑：上海市宝山区人民政府
- SH138 逸兴公寓：上海市宝山区人民政府
- SH141 新逸兴公寓：上海市宝山区人民政府
- SH162 馨家园C1（七）：上海市宝山区人民政府
- SH163 馨家园B2（9）：上海市宝山区人民政府
- SH164 馨家园B3（十）：上海市宝山区人民政府
- SH199 好天缘：上海市宝山区人民政府
- SH206 银河家园（银河小区）：上海市宝山区人民政府
- SH275 工农新村（1、3号）：新场镇人民政府消防队
- SH276 育新1、4号：上海市浦东新区人民政府
- SH282 三中教工楼：上海市浦东新区人民政府
- SH283 南粮新村（1-2号）：上海市浦东新区人民政府
- SH293 东门车站大楼：上海市浦东新区人民政府
- SH294 东门教工楼：上海市浦东新区人民政府
- SH296 育新2、3号：上海市浦东新区人民政府
- SH297 农机监理所：上海市浦东新区人民政府
- SH298 镇政府职工大楼：上海市浦东新区人民政府

## 坐标簇拦截（同一坐标被 ≥3 个没有共同语义片段的小区名共用）

被拦截坐标簇：1 个，涉及记录 8 条
- 121.424751,31.220537：8 个名字（华山花园小区 / 宁龙花园 / 天申大厦…）→ 8 条记录

## bbox 过滤（挡住外地同名小区）

被剔除的锚点：0

## 未解析记录

| 记录 | 名称 | 原因 |
|---|---|---|
| SH040 | 赤三第一小区 | NO_MATCH |
| SH042 | 东五小区 | NO_MATCH |
| SH056 | 蕃瓜弄小区 | SUSPECT_AOI |
| SH069 | 春阳里四期 | NO_MATCH |
| SH073 | 华山花园小区 | CLUSTER_REJECTED |
| SH074 | 五钢淞冶公寓 | SUSPECT_AOI |
| SH122 | 华馨园 （蕰川路1438号） | SUSPECT_AOI |
| SH127 | 香山苑 | SUSPECT_AOI |
| SH138 | 逸兴公寓 | SUSPECT_AOI |
| SH141 | 新逸兴公寓 | SUSPECT_AOI |
| SH162 | 馨家园C1（七） | SUSPECT_AOI |
| SH163 | 馨家园B2（9） | SUSPECT_AOI |
| SH164 | 馨家园B3（十） | SUSPECT_AOI |
| SH199 | 好天缘 | SUSPECT_AOI |
| SH206 | 银河家园（银河小区） | SUSPECT_AOI |
| SH269 | 宁龙花园 | CLUSTER_REJECTED |
| SH275 | 工农新村（1、3号） | SUSPECT_AOI |
| SH276 | 育新1、4号 | SUSPECT_AOI |
| SH282 | 三中教工楼 | SUSPECT_AOI |
| SH283 | 南粮新村（1-2号） | SUSPECT_AOI |
| SH287 | 新华路一号 | NO_MATCH |
| SH293 | 东门车站大楼 | SUSPECT_AOI |
| SH294 | 东门教工楼 | SUSPECT_AOI |
| SH296 | 育新2、3号 | SUSPECT_AOI |
| SH297 | 农机监理所 | SUSPECT_AOI |
| SH298 | 镇政府职工大楼 | SUSPECT_AOI |
| SH306 | 华观小区 | SUSPECT_AOI |
| SH308 | 海燕商厦 | SUSPECT_AOI |
| SH309 | 建生楼 | SUSPECT_AOI |
| SH312 | 惠东楼 | SUSPECT_AOI |
| SH316 | 南雅苑 | SUSPECT_AOI |
| SH323 | 黄汇新村 | SUSPECT_AOI |
| SH324 | 邮电大楼 | SUSPECT_AOI |
| SH325 | 文教大楼 | SUSPECT_AOI |
| SH326 | 供销社大楼 | SUSPECT_AOI |
| SH327 | 振欣大楼 | SUSPECT_AOI |
| SH328 | 丝网厂、八厂大楼 | SUSPECT_AOI |
| SH331 | 人保住宅楼 | SUSPECT_AOI |
| SH335 | 用电大楼 | SUSPECT_AOI |
| SH337 | 福照公寓 | SUSPECT_AOI |
| SH362 | 佳华楼 | SUSPECT_AOI |
| SH363 | 申汇小区 | SUSPECT_AOI |
| SH380 | 东门粮店 | SUSPECT_AOI |
| SH389 | 工农新村4-5 | SUSPECT_AOI |
| SH414 | 惠丰园小区 | SUSPECT_AOI |
| SH455 | 浦东新区兰庭苑 | SUSPECT_AOI |
| SH461 | 爱法小天地 | SUSPECT_AOI |
| SH473 | 锦众小区 | SUSPECT_AOI |
| SH474 | 爵士大厦 | SUSPECT_AOI |
| SH479 | 集成小区 | SUSPECT_AOI |
| SH489 | 天申大厦 | CLUSTER_REJECTED |
| SH490 | 威宁花园 | CLUSTER_REJECTED |
| SH516 | 马赛花苑 | CLUSTER_REJECTED |
| SH546 | 佳木斯154弄 | SUSPECT_AOI |
| SH582 | 兆丰一期及二期 | CLUSTER_REJECTED |
| SH583 | 长宁88 | CLUSTER_REJECTED |
| SH587 | 圣约翰名邸 | CLUSTER_REJECTED |
| SH608 | 潍坊新村街道潍坊一村小区屋面及相关设施改造项目 | SUSPECT_AOI |
| SH624 | 虹口区2023年丰镇路55弄小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH626 | 梅陇镇高兴花园二-四街坊“美丽家园“综合修缮项目 | SUSPECT_AOI |
| SH634 | 堡镇向阳一村美丽家园建设工程 | NO_MATCH |
| SH645 | 川沙新镇新源小区屋面及相关设施改造项目 | SUSPECT_AOI |
| SH654 | 虹口区2024年逸仙路810弄小区美丽家园(屋面及相关设施改造)工程 | NO_MATCH |
| SH662 | 古美路街道华梅花苑“美丽家园”综合修缮项目 | SUSPECT_AOI |
| SH669 | 华漕镇祥宾一、二村“美丽家园”综合修缮项目 | SUSPECT_AOI |
| SH674 | 七宝镇红明一、二村”美丽家园“综合修缮项目 | SUSPECT_AOI |
| SH678 | 黄浦区立新小区屋面及相关设施改造工程 | REQUEST_FAILED |
| SH682 | 2022年非成套里弄房屋江愚小区等居住条件改善工程（整体改造） | REQUEST_FAILED |
| SH694 | 虹口区2022年黄浦北郊等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH700 | 报春三四村“美丽家园”综合修缮项目 | SUSPECT_AOI |
| SH703 | 虹口区2021年海湾新苑等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH704 | 虹口区2021年丰镇路2弄等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH709 | 南码头路街道临沂七村小区屋面及相关设施改造项目 | SUSPECT_AOI |
| SH715 | 虹口区2022年商建大楼等小区美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH720 | 北蔡镇莲溪二村等小区屋面及相关设施改造项目 | SUSPECT_AOI |
| SH721 | 黄浦区36号地块（北块）住宅综合修缮工程 | REQUEST_FAILED |
| SH723 | 虹口区2022年锦苑小区（标段二）美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH730 | 2022年精品小区（铁路公房等）住宅修缮工程 | NO_MATCH |
| SH731 | 徐行镇老公房小区旧住房修缮改造项目 | SUSPECT_AOI |
| SH733 | 同济沪西屋面及相关设施改造工程 | REQUEST_FAILED |
| SH736 | 周浦镇南八创欣等小区屋面及相关设施改造项目 | SUSPECT_AOI |
| SH746 | 虹口区2021年大一小区等美丽家园（屋面及相关设施改造）工程 | REQUEST_FAILED |
| SH749 | 永丰街道办事处沈氏三宅等五处房屋修缮工程 | SUSPECT_AOI |
| SH774 | 城厢散区 | SUSPECT_AOI |
| SH776 | 富良楼 | SUSPECT_AOI |
| SH786 | 东方城市绿苑 | SUSPECT_AOI |
| SH805 | 妙境路338弄1-6号、328-348号 | SUSPECT_AOI |
| SH813 | 裕华小区 | SUSPECT_AOI |
| SH816 | 浦东新区万馨佳园小区 | SUSPECT_AOI |
| SH832 | 鑫龙花苑 | SUSPECT_AOI |
| SH836 | 御景家园 | SUSPECT_AOI |
| SH838 | 新源小区 | NO_MATCH |
| SH841 | 宏伟老四幢 | NO_MATCH |
| SH854 | 谐趣鑫庭 | SUSPECT_AOI |
| SH865 | 泰兴公寓 | SUSPECT_AOI |
| SH866 | 川化新村 | SUSPECT_AOI |
| SH867 | 农科路21弄 | NO_MATCH |
| SH893 | 莱金家园 | SUSPECT_AOI |
| SH902 | 东篱春韵 | SUSPECT_AOI |
| SH905 | 东四小区 | NO_MATCH |
| SH929 | 盛逸小区 | SUSPECT_AOI |
| SH1005 | 古桐散居地块 | SUSPECT_AOI |
| SH1022 | 伟丰路小区 | SUSPECT_AOI |
| SH1037 | 虹御小区 | SUSPECT_AOI |
| SH1064 | 教师公房 | SUSPECT_AOI |

## 口径说明

- 坐标一律为 **GCJ-02**（高德底图坐标系）。WGS-84 由浏览器本地 `wgs84ToGcj02` 换算；`AMap.convertFrom` 仅在显式开启时作为网络兜底。
- `verified`：逆地理命中原名/别名；`matched`：住宅 AOI 或周边住宅点一致、但名称未命中（可能改名）。
- 政府/商场/学校/工程名等非住宅 AOI 不再作为小区锚点；`rejected`、`unresolved`、`SUSPECT_AOI`、`CLUSTER_REJECTED` 均不参与 500 米召回。
- 直线距离不是步行距离；历史记录不代表当前状态。
