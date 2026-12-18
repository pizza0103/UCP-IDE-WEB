import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCsvReplaySession} from '../ui/csv-diagnostics.js';
import {diagnosticRecordGroups,diagnosticRecordTab,diagnosticRowsForTab} from '../ui/diagnostic-center.js';
const fixtures=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../diagnostic-fixtures');
const targets=[
  ['CAN','CAN_FLIGHT_ERROR_MIX.csv',69252,69197,62,0],
  ['RS-232','RS232_AIS_ERROR_MIX.csv',43192,43152,40,0],
  ['MIL-STD-1553B','MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv',210,180,30,0]
];
for(const [protocol,name,total,normal,errors,unverified] of targets){
 test(`${protocol}: file reference stays outside All, inside References`,()=>{
  const csv=fs.readFileSync(path.join(fixtures,name),'utf8');
  const session=createCsvReplaySession(protocol,csv,name);
  let snapshot=session.snapshot();
  let result=diagnosticRecordGroups(protocol,snapshot);
  assert.equal(diagnosticRowsForTab(result,'ALL').length,0,'No inspected rows before playback');
  assert.equal(diagnosticRowsForTab(result,'REFERENCE').length,1,'Dataset metadata available on load');
  assert.equal(result.references[0].type,'DATASET_REFERENCE');
  snapshot=session.advance(total-1);
  result=diagnosticRecordGroups(protocol,snapshot);
  assert.equal(snapshot.checked,total);
  assert.equal(diagnosticRowsForTab(result,'ALL').length,normal+errors+unverified,'All holds inspected record-level entries (one per finding), not dataset metadata');
  assert.equal(diagnosticRowsForTab(result,'REFERENCE').length,1);
  assert.equal(result.rows.filter(r=>diagnosticRecordTab(r)==='NORMAL').length,normal);
  assert.equal(result.rows.filter(r=>diagnosticRecordTab(r)==='DETECTED').length,errors);
  assert.equal(result.rows.filter(r=>diagnosticRecordTab(r)==='UNVERIFIED').length,unverified);
  assert.equal(result.rows.filter(r=>r.type==='DATASET_REFERENCE').length,0);
  assert.equal(result.references.filter(r=>r.type==='DATASET_REFERENCE').length,1);
  if(protocol==='CAN'){
   const mid=session.advance(794); // Rewind to 795 inspected records.
   const at795=diagnosticRecordGroups(protocol,mid);
   assert.equal(mid.checked,795);
   assert.equal(diagnosticRowsForTab(at795,'ALL').length,795);
   assert.equal(diagnosticRowsForTab(at795,'REFERENCE').length,1);
   assert.equal(mid.normal+mid.affected+mid.unverified,795);
   assert.equal(at795.rows.filter(r=>r.type==='NOT_VERIFIABLE').length,0,'every flight CAN frame has a verification profile');
   const forward=session.advance(total-1);
   assert.equal(diagnosticRowsForTab(diagnosticRecordGroups(protocol,forward),'ALL').length,normal+errors);
  }
 });
}
test('Stand-alone ledger references remain queryable without a loaded CSV',()=>{
 const ledger=[{category:'REFERENCE',type:'EXPERIMENT_NOTES'},{category:'NORMAL',type:'NORMAL'}];
 const groups=diagnosticRecordGroups('CAN',null,ledger);
 assert.equal(groups.rows.length,2);
 assert.deepEqual(diagnosticRowsForTab(groups,'REFERENCE'),[ledger[0]]);
});
