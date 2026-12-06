import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSampleRooms, filterRecords } from './sample-view-model.mjs';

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
