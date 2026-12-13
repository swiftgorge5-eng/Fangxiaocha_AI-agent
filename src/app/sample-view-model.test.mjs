import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSampleRooms,
  filterRecords,
  countPending,
  pendingVisitItems,
  partitionRecordsWithExamples,
} from './sample-view-model.mjs';

const rooms = [{name:'客厅',asset:'living',highlights:[['sun','采光','可见窗户']]}, {name:'卧室',asset:'bed'}];
test('legacy examples can render missing optional arrays without mutating input', () => {
  const result=normalizeSampleRooms(rooms);
  assert.equal(result.find(room=>room.limits.length),undefined);
  assert.deepEqual(result[1].highlights,[]);
  assert.equal(rooms[0].limits,undefined);
  assert.equal(result[0].asset,'living');
  assert.deepEqual(result[0].highlights,rooms[0].highlights);
});
test('report type filtering preserves the favorites selection', () => {
  const records=[{id:'a',type:'photo',favorite:true},{id:'b',type:'photo'},{id:'c',type:'community',favorite:true}];
  assert.deepEqual(filterRecords(records,true,'photo').map(r=>r.id),['a']);
  assert.deepEqual(filterRecords(records,true).map(r=>r.id),['a','c']);
  assert.equal(filterRecords(records,false).length,3);
});
test('each example selects only its own rooms, while legacy full examples keep all rooms', () => {
  assert.deepEqual(normalizeSampleRooms(rooms,['客厅']).map(r=>r.name),['客厅']);
  assert.deepEqual(normalizeSampleRooms(rooms,['卧室']).map(r=>r.name),['卧室']);
  assert.equal(normalizeSampleRooms(rooms).length,2);
  assert.deepEqual(normalizeSampleRooms(rooms,[]),[]);
});

test('BUG-003 countPending 与 pendingVisitItems 统一按有 advice 的待核实项统计', () => {
  const demoRooms = [
    { name: '客厅', risks: [['drop', '渗水', '窗台有痕', '检查窗框'], ['wind', '无建议', '仅说明', '']] },
    { name: '卧室', risks: [['drop', '窗框', '待查', '查看水印']] },
  ];
  const demoReport = { id: 'demo-1', demo: true, type: 'photo' };
  assert.equal(countPending(demoReport, demoRooms), 2);
  assert.equal(pendingVisitItems(demoReport, demoRooms).length, 2);

  const realReport = {
    id: 'real-1',
    type: 'photo',
    photos: [{ room: '客厅' }, { room: '厨房' }],
    observations: [
      { type: 'pending', title: '水渍', advice: '检查窗框', photoIndex: 0 },
      { type: 'pending', title: '起皮', advice: '轻敲墙面', photoIndex: 0 },
      { type: 'pending', title: '裂缝', advice: '查看长度', photoIndex: 1 },
      { type: 'pending', title: '无建议项', advice: '  ', photoIndex: 1 },
      { type: 'unassessable', title: '遮挡', advice: '不计入', photoIndex: 1 },
    ],
  };
  // 真实报告不再被截断为 2 项，页面统计、清单与导出条数一致
  assert.equal(countPending(realReport), 3);
  assert.equal(pendingVisitItems(realReport).length, 3);
});

test('BUG-006 收藏一个预设示例后，其余预设示例保留，真实记录独立拆分', () => {
  const presets = [
    { id: 'home-example-one', title: '松庭里', demo: true, type: 'photo', homeExample: { image: 'a.jpg' } },
    { id: 'home-example-two', title: '巴黎花园', demo: true, type: 'photo', homeExample: { image: 'b.jpg' } },
  ];
  const savedAfterFav = [
    { id: 'home-example-one', title: '松庭里', demo: true, type: 'photo', favorite: true },
    { id: 'real-1', title: '真实房源', type: 'community', favorite: false },
  ];
  const { realRecords, examples } = partitionRecordsWithExamples(savedAfterFav, presets);
  assert.deepEqual(realRecords.map(r => r.id), ['real-1']);
  assert.deepEqual(examples.map(r => r.id), ['home-example-one', 'home-example-two']);
  assert.equal(examples[0].favorite, true);
  assert.equal(examples[0].homeExample.image, 'a.jpg');
  assert.ok(!examples[1].favorite);
});
