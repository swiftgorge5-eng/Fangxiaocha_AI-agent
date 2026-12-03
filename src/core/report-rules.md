# D2 V0.1 确定性报告规则

2026-11-03。该版本是待 A 评审的原型，不是住房安全鉴定、违法认定或真实风险概率模型。唯一公共字段规范仍为 docs/interfaces.md；未增加公共字段，未修改 A/B/C/E/F 模块。

## 入口

```ts
composeReport(
  photoResult: PhotoObservationResult,
  evidenceResult: EvidenceResult,
  rentalMode?: "whole" | "shared" | "unknown"
): FinalReport
```

同步纯函数；不调用模型、网络、浏览器存储、日志或当前时钟。仅使用参数，生成深度独立的新对象；既不修改输入，也不把额外字段透传到报告。同样数据得到同样报告，观察及条目按稳定顺序展示。

返回且仅返回 status/risk/observations/evidence/limitations/rentalMode；risk 仅含 score/level/calibrated/explanation。status="success" 表示成功完成报告合成，不表示完成真实模型执行或来源核验。无效结构抛出 CoreError(INVALID_REPORT_INPUT)，由 toSafeError 转为固定安全信息，不复制原始输入或校验堆栈。

## 类型和运行时校验

当前 main 尚无 src/contracts/，继续在 types.internal.ts 添加与规范一致的 RiskAssessment、FinalReport，等待 A 公共类型替换。

检查对象必填/未知字段、C schema_version=1、四个观察类别、三种状态、非空规范 ID、字符串 evidence 数组、B 的状态/来源/匹配枚举及日期。拒绝数值冒充文本、NaN/Infinity、稀疏数组、访问器和非普通 JSON 对象。可选 query 字段可省略，不接受显式 undefined；字段文本裁剪首尾空白。

单次最多 200 条观察、100 条来源、每条 20 个理由；通常文本最多 1000 字符，query 字段 120 字符，ID 80 字符。ID 采用字母数字开头，随后仅字母数字、下划线和连字符。Date 接受合法 YYYY-MM-DD 或有时区的 ISO 时间。所有这些为 D 的暂定防御性校验边界，需与 A/B/C 联调。

public URL 必须是绝对 HTTPS URL；缺失、HTTP、含凭据/fragment、本地/数字 IP 目标、敏感查询参数及明显携带密钥/图片/路径的字符串会拒绝。合法普通查询参数允许。不请求 URL、不解析 DNS、不核验发布者或网页内容，合法 URL 不等于真实可信网页。synthetic URL 可以为 null；非 null 时采用相同 URL 校验。

敏感字符串检查拦截常见 Key 标识、data URL/长 Base64、控制/标记字符和常见本地路径。它不能识别任意短字符串是否是秘密；调用方仍不得将 Key 或个人材料放入任何 B/C 文本字段。未知字段直接拒绝，绝不静默复制 apiKey、data、file 等额外属性。

C 的理由必须描述可见事实；含甲醛、产权、承重墙、违法/违规等超出视觉事实范围的受限术语会被拒绝，避免把推断当作视觉结论。该保守词表不是完整语义事实核验；E 必须按来源分层展示 B 的上游摘要，不将其作为 D 的独立证实或自行生成住房风险指控。

## 当前评分与核验规则

2026-12-03 起，所有有效输入均返回 score=null、level=insufficient、calibrated=false。即使四类观察和公开资料均完整，也不生成未经校准的数值、等级或概率。insufficient 表示缺少可发布的评分依据，报告仍可提供有效观察。
保留缺项原因提示、输入结构校验、来源范围、去重和冲突检查。已存在的历史权重参数不再用于 composeReport 输出。
现场核验动作由 src/app/photo-service.ts 提供。跨照片对照仍遵循四类逐图契约，各自陈述可见事实，不能由软装反差推断隐瞒翻新或房屋整体问题。

## 去重与冲突

同一 photoId/category/state 合并并去重理由；同一 photoId/category 有不同 state 则拒绝输入。不同照片有 present/absent 可以并存，present 表示至少一处有迹象，并不否定另一张照片的局部 absent。复制照片或新增重复观察不增加某类分值。

同 evidence.id 的完全一致条目去重；同 ID 内容冲突则拒绝。不同 ID 但相同 URL 不增加分数，因为来源只作为门槛，不按数量计算。无法检测更换 ID 后是否同一原图或同一资料，报告不会声称做了图像/网页内容去重。

## 说明与演示边界

explanation 说明不生成未校准评分；资料不足时给出适用的固定原因。不引用任意输入文本生成诊断或指控。

limitations 始终覆盖甲醛、结构安全、产权/合同、无资料不代表无风险、未校准、来源未独立核验。出现 synthetic 时额外明确标注“合成演示数据”，保留 sourceType，不计作公开门槛。混合来源保留各自类型，所有路径均不生成评分。

测试中使用 example.test 域名、合成小区和 sourceType=public 仅模拟 B 的声明以验证规则分支，绝不表示真实公开记录。测试不联网，也不虚构真实住房标签或准确率。

## 待 A 确认

权重 35/40/25/0、阈值 0.35/0.65、daylight_cue 方向、四类完整覆盖且禁止任何 unknown 的门槛、日期必需性、名称比较、文本长度/ID/URL 约束、C 受限术语和冲突拒绝策略。未来通过兼容扩展和显式版本评审调整，不修改现有公共字段。本次未实现 D3 调度、模型/网络调用或报告导出。
