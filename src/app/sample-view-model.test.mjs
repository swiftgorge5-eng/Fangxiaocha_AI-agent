import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSampleRooms, filterRecords, isExampleRecord, selectRecordSource } from './sample-view-model.mjs';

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

const examples=[
  {id:'home-example-one',title:'松庭里 · 南向一居',image:'samples/sample-01.jpg',date:'2026-11-07',rooms:['客厅']},
  {id:'home-example-two',title:'巴黎花园 · 卧室',image:'samples/sample-03.jpg',date:'2026-11-06',rooms:['卧室']}
];
const makeExample=example=>({id:example.id,createdAt:example.date+'T12:00:00+08:00',type:'photo',demo:true,title:example.title,sampleRooms:example.rooms,homeExample:example});
const select=(records,extra={})=>selectRecordSource({records,examples,makeExample,...extra});

test('examples recognize both demo-tagged and legacy records by id', () => {
  assert.equal(isExampleRecord({id:'home-example-one'},examples),true);
  assert.equal(isExampleRecord({id:'home-example-one',demo:true},examples),true);
  assert.equal(isExampleRecord({id:'real-1',demo:true},examples),true);
  assert.equal(isExampleRecord({id:'real-1',type:'photo'},examples),false);
  assert.equal(isExampleRecord(null,examples),false);
});

test('favoriting one example keeps both examples, only the favorited one is marked', () => {
  const saved=[{...makeExample(examples[0]),favorite:true}];
  const {source,showExamples}=select(saved);
  assert.equal(showExamples,true);
  assert.deepEqual(source.map(r=>r.id),['home-example-one','home-example-two']);
  assert.equal(source[0].favorite,true);
  assert.equal(source[1].favorite,undefined);
  assert.equal(filterRecords(source,false).length,2);
  assert.equal(filterRecords(source,true).length,1);
});

test('removing the favorite keeps both examples visible without a favorite', () => {
  const saved=[{...makeExample(examples[0]),favorite:false}];
  const before=select([{...makeExample(examples[0]),favorite:true}]);
  assert.equal(filterRecords(before.source,true).length,1);
  const {source,showExamples}=select(saved);
  assert.equal(showExamples,true);
  assert.deepEqual(source.map(r=>r.id),['home-example-one','home-example-two']);
  assert.equal(source.some(r=>r.favorite),false);
  assert.equal(filterRecords(source,true).length,0);
});

test('the favorites filter returns only the favorited example', () => {
  const {source}=select([{...makeExample(examples[1]),favorite:true}]);
  assert.deepEqual(filterRecords(source,true).map(r=>r.id),['home-example-two']);
  assert.deepEqual(filterRecords(source,true,'photo').map(r=>r.id),['home-example-two']);
  assert.deepEqual(filterRecords(source,true,'community'),[]);
});

test('real records replace the examples and keep normal filtering', () => {
  const real={id:'real-1',type:'photo',favorite:true,createdAt:'2026-12-01T00:00:00+08:00',title:'真实记录'};
  const demo={...makeExample(examples[0]),favorite:true};
  const {source,showExamples}=select([real,demo]);
  assert.equal(showExamples,false);
  assert.deepEqual(source.map(r=>r.id),['real-1','home-example-one']);
  assert.deepEqual(filterRecords(source,true,'photo').map(r=>r.id),['real-1','home-example-one']);
  assert.deepEqual(filterRecords(source,true,'community'),[]);
});

test('loading and error states never surface the examples', () => {
  assert.equal(select([],{loading:true}).showExamples,false);
  assert.equal(select([],{error:'读取失败'}).showExamples,false);
  assert.equal(select([]).showExamples,true);
});
