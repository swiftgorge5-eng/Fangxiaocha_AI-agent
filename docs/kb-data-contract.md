# 知识库社区身份与历史证据数据契约

本文档给后续“小查助手多轮对话/模型接入”使用，说明：

- `communityId` 怎么生成、是否稳定；
- 怎么按 `communityId` 取当前小区记录；
- 周边记录怎么和当前小区记录区分；
- 记录来源与证据字段保留哪些。

## 1. communityId

生成方式：

```text
c_ + sha256(city | district | normalizeName(entity_name) | addressKey).slice(0, 12)
```

- `normalizeName`：去空白、去括号内容、去间隔点；
- `addressKey`：只保留街道/弄级别地址指纹；
- 同一个小区、同一地址稳定；
- 同名不同地址会得到不同 `communityId`；
- 如果地址归一化规则或源数据变化，`communityId` 可能变化。

因此**不要只存 `communityId` 作为唯一外键**。保存历史报告/对话时，建议同时保存：

```json
{
  "communityId": "c_19f05cfcdf3d",
  "recordIds": ["SH1011"],
  "communityName": "贝越佳园",
  "address": "紫薇路 198 弄"
}
```

如果重建后 `communityId` 变了，可以用 `recordIds` 回查并迁移。

## 2. search-index 字段

首屏 `search-index.json` 每个社区保留：

```json
{
  "id": "c_19f05cfcdf3d",
  "name": "贝越佳园",
  "district": "浦东新区",
  "aliases": ["贝越佳园（南）"],
  "address": "紫薇路 198 弄",
  "recordCount": 1,
  "members": [],
  "joint": false
}
```

- `address` 只在同名多社区时提供；
- 不再提供 `city / addresses / recordIds / chunk`；
- 不要用 `name` 反查记录，必须用 `id`。

## 3. 按 communityId 取当前小区记录

```js
const corpus = await loadKbCorpus({ baseUrl: "./kb" });
const currentRecords = corpus.records.filter(
  (record) => record.communityId === communityId,
);
```

每条记录至少保留：

```json
{
  "id": "SH1011",
  "communityId": "c_19f05cfcdf3d",
  "entity_name": "贝越佳园（南）",
  "address": "紫薇路 198 弄",
  "issue_summary": "公开材料将该点位列入住宅小区雨污混接改造范围。",
  "record_date": null,
  "source_name": "张江镇",
  "source_url": "https://...",
  "source_title": "关于上报张江镇小区雨污混接改造工程技术方案的请示",
  "quotes": ["..."],
  "tags": ["排水整治", "雨污混接"],
  "limitations": "仅反映材料发布时的项目范围及阶段。"
}
```

## 4. 当前小区 vs 周边小区

**不要把周边记录拼进当前小区 records。**

当前小区：

```js
const current = {
  relation: "current",
  communityId,
  records: corpus.records.filter((r) => r.communityId === communityId),
};
```

周边：

```js
const nearby = spatial
  .nearby({ lng, lat, radiusM: 500, city })
  .map((match) => {
    const record = corpus.records.find((r) => r.id === match.recordId);
    return {
      relation: "nearby",
      distanceM: match.distanceMeters,
      recordId: match.recordId,
      communityId: record?.communityId ?? null,
      communityName: match.communityName,
      issueSummary: record?.issue_summary ?? "",
      sourceName: record?.source_name ?? "",
      sourceUrl: record?.source_url ?? "",
    };
  })
  .filter((item) => item.communityId !== communityId);
```

模型输入示例：

```json
{
  "currentCommunity": {
    "communityId": "c_19f05cfcdf3d",
    "name": "贝越佳园",
    "address": "紫薇路 198 弄",
    "records": [
      { "recordId": "SH1011", "sourceName": "张江镇", "sourceUrl": "https://..." }
    ]
  },
  "nearby": [
    {
      "relation": "nearby",
      "communityId": "c_fd8f872548cb",
      "communityName": "贝越佳园（北）",
      "address": "紫薇路 193 弄",
      "distanceM": 10,
      "recordId": "SH1012",
      "sourceName": "张江镇",
      "sourceUrl": "https://..."
    }
  ]
}
```

## 5. 模型回答约束

- 当前小区结论只能引用 `currentCommunity.records` 的 `recordId/sourceUrl`；
- `nearby` 只能表述为“周边 500 米内的关联记录”，不能表述为当前小区历史；
- 没有 `recordId/sourceUrl` 的记录不得作为事实引用；
- 相似名称不能合并；以 `communityId` 为准；
- 若 `communityId` 不一致，即使名称相同也不能混用。

## 6. 实际示例（贝越佳园）

| 名称 | 地址 | communityId | recordId |
|---|---|---|---|
| 贝越佳园（南） | 紫薇路 198 弄 | `c_19f05cfcdf3d` | `SH1011` |
| 贝越佳园（北） | 紫薇路 193 弄 | `c_fd8f872548cb` | `SH1012` |

打开 198 弄：

- 当前记录：`SH1011`；
- 周边：`SH1012`，`relation: "nearby"`，距离约 10 米。

打开 193 弄则反过来。
