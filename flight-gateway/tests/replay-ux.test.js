import test from 'node:test';
import assert from 'node:assert/strict';
import {createCsvReplaySession} from '../ui/csv-diagnostics.js';
const text='timestamp,can_id,dlc,data_hex\n0,123,1,FF\n';
test('accepted-frame CSV without a checksum/counter profile remains untestable, not normal',()=>{
 const s=createCsvReplaySession('CAN',text);s.advance(0);
 assert.equal(s.snapshot().normal,0);assert.equal(s.snapshot().unverified,1);
 assert.equal(s.snapshot().referenceRecords[0].type,'NOT_VERIFIABLE');
});
test('reload has distinct identity, reset preserves identity and counts reconcile by record',()=>{
 const a=createCsvReplaySession('CAN',text),b=createCsvReplaySession('CAN',text);
 assert.notEqual(a.snapshot().sessionId,b.snapshot().sessionId);
 const id=a.snapshot().sessionId;a.advance(0);a.advance(-1);
 assert.equal(a.snapshot().sessionId,id);assert.equal(a.snapshot().checked,0);
 assert.equal(a.snapshot().unverified,0);
});
test('future malformed CSV rows do not prepopulate replay error counts',()=>{
 const s=createCsvReplaySession('CAN','timestamp,can_id,dlc,data_hex\n0,123,1,FF\n1,123,1,FF,EXTRA\n');
 assert.equal(s.snapshot().parseErrors,0);assert.equal(s.snapshot().records.length,0);
 s.advance(0);assert.equal(s.snapshot().parseErrors,0);
 s.advance(1);assert.equal(s.snapshot().parseErrors,1);
 assert.ok(s.snapshot().records.every(r=>r.meta.sessionId===s.snapshot().sessionId));
});
