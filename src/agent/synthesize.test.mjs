import assert from "node:assert/strict";
import test from "node:test";
import { synthesize } from "./synthesize.ts";

test("照片 + 历史同类问题：升级为 high，并合并来源", () => {
  const input = {
    photoObservations: [{
      title: "卧室 · 潮湿、水渍或霉斑",
      phenomenon: "窗台下沿有浅褐色水渍",
      advice: "现场摸墙面是否返潮，并询问近一年是否漏水",
    }],
    history: {
      communityName: "测试小区",
      records: [{
        title: "测试小区外墙渗漏",
        issue_summary: "公开材料记载该小区曾出现外墙渗水",
        record_date: "2024-01-01",
        tags: ["渗漏", "外墙"],
      }],
    },
  };
  const result = synthesize(input);
  assert.equal(result.priorities.length, 2);
  const photoItem = result.priorities.find((item) => item.sources.includes("photo"));
  assert.ok(photoItem);
  assert.equal(photoItem.severity, "high");
  assert.deepEqual(photoItem.sources, ["photo", "history"]);
  assert.match(photoItem.reason, /历史记录/);
  assert.ok(result.summary.includes("优先核实"));
});

test("空间记录只采纳 500 米内", () => {
  const result = synthesize({
    spatial: {
      communityName: "测试小区",
      records: [
        { title: "300 米内记录", distanceM: 300 },
        { title: "620 米外记录", distanceM: 620 },
      ],
    },
  });
  assert.equal(result.priorities.length, 1);
  assert.match(result.priorities[0].title, /300 米/);
});

test("挂牌文案只生成问题，不生成结论", () => {
  const result = synthesize({
    listingText: "首次出租，全新精装，零甲醛，4500元/月，60平米",
  });
  assert.ok(result.questions.length >= 3);
  const text = JSON.stringify(result);
  assert.ok(!/甲醛超标|承重墙|产权归属|违法/u.test(text));
  assert.ok(result.questions.some((item) => item.includes("检测报告")));
});

test("空输入明确说明缺什么，不编造优先项", () => {
  const result = synthesize({});
  assert.equal(result.priorities.length, 0);
  assert.ok(result.missingEvidence.some((item) => item.includes("照片")));
  assert.ok(result.missingEvidence.some((item) => item.includes("历史")));
  assert.ok(result.summary.includes("没有足够"));
});

test("纯函数：不修改入参，重复调用结果一致", () => {
  const input = {
    photoObservations: [{ title: "厨房 · 潮湿", phenomenon: "水槽下方有水渍", advice: "打开柜门检查" }],
    history: { communityName: "测试小区", records: [{ title: "漏水", issue_summary: "曾漏水", tags: ["渗漏"] }] },
  };
  const before = JSON.stringify(input);
  const first = synthesize(input);
  const second = synthesize(input);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(first, second);
});
