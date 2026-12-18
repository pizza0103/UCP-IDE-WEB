import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeProtocol,classifyDiagnosticCategory,harnessAllowed,afterLoadCursorIsClean,CAN_FIXTURE_ROWS} from '../ui/harness-gate-core.mjs';

test('protocol identity: four independently keyed connections',()=>{
  for(const [raw,expected] of [['RS-232','RS-232'],['CAN','CAN'],['ARINC429','ARINC 429'],['MIL-STD-1553B','MIL-STD-1553B']])assert.equal(normalizeProtocol(raw),expected);
  assert.equal(normalizeProtocol('RADAR'),null);
});
test('software harness: other protocol cannot authorize',()=>{
 const s={'RS-232':true,'CAN':false,'ARINC 429':false,'MIL-STD-1553B':false};
 assert.equal(harnessAllowed(s,'RS-232'),true);
 for(const p of ['CAN','ARINC 429','MIL-STD-1553B'])assert.equal(harnessAllowed(s,p),false);
});
test('diagnosis: detected != source annotation',()=>{
 assert.equal(classifyDiagnosticCategory('RECEIVER','RT_BUSY'),'detected');
 assert.equal(classifyDiagnosticCategory('DETECTED','PARITY_ERROR'),'detected');
 assert.equal(classifyDiagnosticCategory('SOURCE_ANNOTATION','malicious'),'source');
 assert.equal(classifyDiagnosticCategory('REFERENCE','malicious'),'unverified');
});
test('diagnosis: normal and unknown remain distinct',()=>{
 assert.equal(classifyDiagnosticCategory('NORMAL','NORMAL'),'normal');
 assert.equal(classifyDiagnosticCategory('NOT_VERIFIABLE','COUNTER_ERROR'),'unverified');
 assert.equal(classifyDiagnosticCategory('','unknown'),null);
});
test('new CAN fixture: no pre-inspected rows',()=>{
 const r={cursor:-1,rows:new Array(CAN_FIXTURE_ROWS),snapshot:()=>({checked:0})};
 assert.ok(afterLoadCursorIsClean(r));
 r.cursor=CAN_FIXTURE_ROWS-1;
 assert.equal(afterLoadCursorIsClean(r),false);
});
test('fixture row count matches previous verified fixture',()=>assert.equal(CAN_FIXTURE_ROWS,69252));
