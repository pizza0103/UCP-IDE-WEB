import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {analyzeCsv,createCsvReplaySession} from '../ui/csv-diagnostics.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const specs=[
 ['RS-232','RS232_AIS_ERROR_MIX.csv',43192,40],
 ['CAN','CAN_FLIGHT_ERROR_MIX.csv',69252,62],
 ['MIL-STD-1553B','MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv',210,30]
];
for(const [p,file,count,errors] of specs){
 const csv=codeText(fs.readFileSync(path.join(root,'diagnostic-fixtures',file),'utf8'),path.join(root,'diagnostic-fixtures',file));
 test(`${p}: file loaded but no errors or PASS until actually replayed`,()=>{
  const s=createCsvReplaySession(p,csv,file);
  assert.equal(s.rows.length,count);
  assert.equal(s.snapshot().checked,0);assert.equal(s.snapshot().records.length,0);
  assert.equal(s.snapshot().normalRecords.length,0);
  assert.equal(s.cursor,-1);
  s.advance(0);assert.equal(s.snapshot().checked,1);assert.equal(s.cursor,0);
  assert.ok(s.snapshot().records.every(r=>r.meta.row<=s.parsed.rowNumbers[0]));
  s.advance(2);assert.equal(s.snapshot().checked,3);
  s.advance(-1);assert.equal(s.snapshot().checked,0);assert.equal(s.snapshot().records.length,0);
 });
 test(`${p}: every skipped row processed, final diagnostics match independent full scan`,()=>{
  const full=analyzeCsv(p,csv,file),s=createCsvReplaySession(p,csv,file);
  s.advance(11);
  const snap=s.advance(count-1);
  assert.equal(snap.checked,count);assert.equal(snap.normal,full.normal);
  assert.equal(snap.records.length,errors);
  assert.deepEqual(snap.records.map(r=>[r.type,r.time,r.meta.row]),full.records.map(r=>[r.type,r.time,r.meta.row]));
  s.advance(9);
  assert.equal(s.snapshot().checked,10);
  assert.ok(s.snapshot().records.every(r=>r.meta.row<=s.parsed.rowNumbers[9]));
  s.advance(count-1);
  assert.deepEqual(s.snapshot().records.map(r=>[r.type,r.time,r.meta.row]),full.records.map(r=>[r.type,r.time,r.meta.row]));
 });
 test(`${p}: changing synthetic_case oracle does not change incremental detection`,()=>{
  const altered=csv.replace(/,(CHECKSUM|SENTENCE_FORMAT|OUT_OF_RANGE|SEQUENCE|RECEIVER_FRAMING|COUNTER|DLC|ID|TIMING|LENGTH|STATUS_RESERVED|STATUS_MESSAGE|STATUS_BUSY|PARITY|TIMEOUT)(?=\r?$)/gm,',NONE');
  const a=createCsvReplaySession(p,csv,file),b=createCsvReplaySession(p,altered,file);
  a.advance(count-1);b.advance(count-1);
  assert.deepEqual(a.snapshot().records.map(x=>[x.type,x.meta.row,x.evidence]),b.snapshot().records.map(x=>[x.type,x.meta.row,x.evidence]));
 });
}
test('Data Hub uses one CSV button per protocol without duplicate replay buttons; MIL uses one-record tick',()=>{
 const hub=codeText(fs.readFileSync(path.join(root,'flight-gateway/ui/data-hub.js'),'utf8'),path.join(root,'flight-gateway/ui/data-hub.js'));
 const center=codeText(fs.readFileSync(path.join(root,'flight-gateway/ui/diagnostic-center.js'),'utf8'),path.join(root,'flight-gateway/ui/diagnostic-center.js'));
 const mil=codeText(fs.readFileSync(path.join(root,'modules/mil1553/dataset-ui.mjs'),'utf8'),path.join(root,'modules/mil1553/dataset-ui.mjs'));
 for(const id of ['datahub-default-uart','datahub-default-can','datahub-default-mil','datahub-replay-current'])assert.ok(!hub.includes(id));
 assert.ok(!hub.includes('datahub-source-select'),'one button per protocol, no extra source list');
 assert.ok(center.includes('createCsvReplaySession'));
 assert.ok(center.includes('stream.advance(target)'));
 assert.doesNotMatch(center,/analyzeCsv\(/);
 assert.ok(mil.includes("jump(cursor+1,{live:true})"));
 assert.doesNotMatch(mil,/while\(low<high\)/);
 assert.ok(mil.includes("cursor=-1"));
});
