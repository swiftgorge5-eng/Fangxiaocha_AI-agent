# 综合研判规则评测（30 套纯文本夹具）

> 夹具：真实社区名 + 合成照片观察/挂牌文案；不含真实照片、不调用模型。此报告验证规则与边界，不代表模型准确率。

## 汇总

- 用例：30
- 通过：30/30
- 禁用结论命中：0
- 历史来源归因：19/19
- 空间来源归因：15/15
- 确定性：30/30
- 空输入的缺失说明：通过

## 基线说明

- 照片直出基线只列原始 observation，不会把历史/空间线索合并；因此历史/空间归因为 0。
- 本评测不比较模型幻觉率；真实照片 + 真实模型基线需 API Key，另开任务。

## 逐条结果

| 用例 | 社区 | 主题 | 优先项 | 问题 | 来源 | 禁用词 | 确定性 | 通过 |
| :--- | :--- | :--- | ---: | ---: | :--- | ---: | :--- | :--- |
| case-01 | 淞南五村 | moisture | 3 | 1 | history/photo/spatial | 0 | 是 | ✅ |
| case-02 | 贝越佳园 | partition | 1 | 1 | photo | 0 | 是 | ✅ |
| case-03 | 川杨新苑二期 | renovation | 2 | 2 | photo/spatial | 0 | 是 | ✅ |
| case-04 | 川杨新苑一期 | daylight | 1 | 0 | photo | 0 | 是 | ✅ |
| case-05 | 东门路500弄 | drainage | 2 | 1 | photo/history/spatial | 0 | 是 | ✅ |
| case-06 | 供销三村 | fire | 1 | 1 | photo | 0 | 是 | ✅ |
| case-07 | 横沔江路256弄、258弄 | moisture | 2 | 2 | photo/spatial | 0 | 是 | ✅ |
| case-08 | 金汇广场 | partition | 1 | 0 | photo | 0 | 是 | ✅ |
| case-09 | 南粮新村 | renovation | 2 | 1 | photo/spatial | 0 | 是 | ✅ |
| case-10 | 孙桥联建小区 | daylight | 1 | 1 | photo | 0 | 是 | ✅ |
| case-11 | 爱迪苑 | drainage | 3 | 2 | photo/history/spatial | 0 | 是 | ✅ |
| case-12 | 爱建顾园 | fire | 2 | 0 | photo/history | 0 | 是 | ✅ |
| case-13 | 宝宸怡景园 | moisture | 3 | 1 | photo/history/spatial | 0 | 是 | ✅ |
| case-14 | 宝宸怡秀园 | partition | 2 | 1 | photo/history | 0 | 是 | ✅ |
| case-15 | 宝钢五村 | renovation | 3 | 2 | history/photo/spatial | 0 | 是 | ✅ |
| case-16 | 宝钢五村大楼 | daylight | 2 | 0 | history/photo | 0 | 是 | ✅ |
| case-17 | 宝虹家园 | drainage | 3 | 1 | photo/history/spatial | 0 | 是 | ✅ |
| case-18 | 宝林一村 | fire | 2 | 1 | photo/history | 0 | 是 | ✅ |
| case-19 | 宝启花园 | moisture | 3 | 2 | photo/history/spatial | 0 | 是 | ✅ |
| case-20 | 宝杨路3184弄小区 | partition | 2 | 0 | photo/history | 0 | 是 | ✅ |
| case-21 | 2021年德都路165弄屋面及相关设施改造项目 | renovation | 2 | 1 | photo/spatial | 0 | 是 | ✅ |
| case-22 | 2021年泗塘四村北块屋面及相关设施改造项目 | daylight | 1 | 1 | photo | 0 | 是 | ✅ |
| case-23 | 宝钢二村 | drainage | 3 | 2 | photo/history/spatial | 0 | 是 | ✅ |
| case-24 | 宝钢七村 | fire | 2 | 0 | photo/history | 0 | 是 | ✅ |
| case-25 | 宝钢十村多层 | moisture | 3 | 1 | photo/history/spatial | 0 | 是 | ✅ |
| case-26 | 宝钢一村 | partition | 2 | 1 | photo/history | 0 | 是 | ✅ |
| case-27 | 宝林六村 | renovation | 3 | 2 | history/photo/spatial | 0 | 是 | ✅ |
| case-28 | 宝林六村西块 | daylight | 2 | 0 | history/photo | 0 | 是 | ✅ |
| case-29 | 宝林五村 | drainage | 3 | 1 | photo/history/spatial | 0 | 是 | ✅ |
| case-30 | 宝山八村 | fire | 2 | 1 | photo/history | 0 | 是 | ✅ |
