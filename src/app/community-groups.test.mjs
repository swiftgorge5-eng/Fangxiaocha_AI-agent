import assert from "node:assert/strict";
import test from "node:test";
import { groupsFromCommunities, groupsFromCorpus, recordsForGroup, recordsForSeed } from "./community-groups.ts";

test("社区索引转卡片：地址回退、城市默认、记录数", () => {
  const groups = groupsFromCommunities([{
    id: "c1",
    name: "测试小区",
    district: "浦东新区",
    addresses: ["浦东新区测试路 1 弄"],
    aliases: ["测试花园"],
    recordCount: 3,
  }]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].city, "上海市");
  assert.equal(groups[0].address, "浦东新区测试路 1 弄");
  assert.equal(groups[0].recordCount, 3);
  assert.deepEqual(groups[0].aliases, ["测试花园"]);
  assert.deepEqual(groups[0].records, []);
});

test("旧点位聚合成小区卡：别名/成员/记录数", () => {
  const groups = groupsFromCorpus([
    { id: "r1", city: "上海市", district: "浦东新区", entity_name: "测试小区", address: "A", entity_aliases: ["测试花园"], entity_members: ["成员A"] },
    { id: "r2", city: "上海市", district: "浦东新区", entity_name: "测试小区", address: "A" },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].records.length, 2);
  assert.equal(groups[0].recordCount, 2);
  assert.deepEqual(groups[0].aliases, ["测试花园"]);
  assert.deepEqual(groups[0].members, ["成员A"]);
  assert.equal(groups[0].joint, true);
});

test("按 recordIds 或 communityId 取记录", () => {
  const corpus = [
    { id: "r1", communityId: "c1" },
    { id: "r2", communityId: "c1" },
    { id: "r3", communityId: "c2" },
  ];
  const withIds = { key: "c1", community: { id: "c1", name: "A", recordIds: ["r2"] } };
  assert.deepEqual(recordsForGroup(withIds, corpus).map((item) => item.id), ["r2"]);
  const withoutIds = { key: "c1", community: { id: "c1", name: "A" } };
  assert.deepEqual(recordsForGroup(withoutIds, corpus).map((item) => item.id), ["r1", "r2"]);
});

test("周边卡点开 B：只取 B 的 communityId，绝不按同名合并 A", () => {
  const corpus = [
    { id: "A1", entity_name: "同名小区", address: "测试路1弄", communityId: "cA" },
    { id: "B1", entity_name: "同名小区", address: "测试路2弄", communityId: "cB" },
  ];
  assert.deepEqual(recordsForSeed(corpus[1], corpus).map((item) => item.id), ["B1"]);
  assert.deepEqual(recordsForSeed({ id: "A1", entity_name: "同名小区" }, corpus).map((item) => item.id), ["A1"]);
});
