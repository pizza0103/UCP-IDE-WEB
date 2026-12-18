import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {CanCsvSimulator,canCsvRows} from '../core/can-csv-receiver.js';import {gcsSnapshot} from '../ui/gcs-state.js';import {seekSourceRow,replaySnapshot} from '../core/replay-controller.js';
const text=readFileSync(new URL('../../diagnostic-fixtures/CAN_FLIGHT_ERROR_MIX.csv',import.meta.url),'utf8');
const blind=text.replace(/,(CHECKSUM|COUNTER|DLC|ID|TIMING|NONE)(?=\r?\n)/g,',?');
const truth=new Map(canCsvRows(text).map(r=>[r.line,r.synthetic_case]));

test('GCS receiver discards every corrupted CAN frame, keeps every clean one, and recovers from the next periodic frame',()=>{
 const sim=new CanCsvSimulator(canCsvRows(blind)).runAll();
 const discarded=sim.recovery.filter(r=>r.action==='DISCARD_HOLD_LAST'),resync=sim.recovery.filter(r=>r.action==='RESYNC');
 // Structurally bad or checksum-failed frames are discarded; nothing else is.
 assert.deepEqual(discarded.map(r=>truth.get(r.line)).sort(),[...Array(8).fill('CHECKSUM'),...Array(8).fill('DLC'),...Array(8).fill('ID')]);
 // Counter jumps and timing gaps keep the (checksum-valid) data and resynchronise.
 for(const k of ['COUNTER','TIMING'])assert.equal(resync.filter(r=>truth.get(r.line)===k).length,8,k);
 assert.ok(sim.recovery.every(r=>r.recoveredUs!==null&&r.recoveredUs>=r.timeUs));
 assert.equal(sim.canRx,[...truth.values()].filter(t=>!['CHECKSUM','DLC','ID'].includes(t)).length);
 for(const id of [16,32,48,64,80])assert.equal(gcsSnapshot(sim,'CAN_CSV',id,{freshnessSeconds:5}).validity,'VALID',String(id));
});

test('CAN CSV replay seeks deterministically like the other Flight routes',()=>{
 const a=new CanCsvSimulator(canCsvRows(text));seekSourceRow(a,3000);
 const b=new CanCsvSimulator(canCsvRows(text));for(let i=0;i<3000;i++)b.next();
 assert.deepEqual(replaySnapshot(a),replaySnapshot(b));assert.equal(a.recovery.length,b.recovery.length);
});
