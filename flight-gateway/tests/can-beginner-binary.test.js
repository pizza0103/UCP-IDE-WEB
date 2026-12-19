import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CanBusEmulator} from '../can/bus.js';
import {createFrame} from '../can/frame.js';
import {formatCanId11,formatCanDlc4,formatCanDataBinary,readCanFrameBasics,describeCanScenario} from '../ui/can-education-panel.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

test('all identifiers are 11-bit binary with leading zeroes, no misleading decimal default',()=>{
  assert.equal(formatCanId11(0x123),'00100100011');
  assert.equal(formatCanId11(0x080),'00010000000');
  assert.equal(formatCanId11(0x120),'00100100000');
  assert.equal(formatCanId11(0),'00000000000');
  assert.equal(formatCanId11(2047),'11111111111');
});
test('DLC 4-bit binary and bytes 8-bit binary',()=>{
  assert.equal(formatCanDlc4(2),'0010');
  assert.equal(formatCanDlc4(8),'1000');
  assert.equal(formatCanDataBinary([0x55,0xaa]),'01010101 10101010');
  assert.equal(formatCanDataBinary([]),'(DATA 없음)');
});
test('missing and invalid values never silently become false 0-bits',()=>{
  for(const v of [-1,2048,0.3,undefined,NaN, '0x123'])assert.equal(formatCanId11(v),'—');
  for(const v of [-1,9,1.5,undefined])assert.equal(formatCanDlc4(v),'—');
  assert.equal(formatCanDataBinary(null),'—');
  assert.equal(formatCanDataBinary([256]),'—');
  assert.equal(readCanFrameBasics(null),null);
});
function makeBus(){const bus=new CanBusEmulator({bitrate:500000,sessionId:'CAN_BEGINNER'});bus.registerNode('TX_A',{filter:()=>false});bus.registerNode('TX_B',{filter:()=>false});bus.registerNode('RX');return bus;}
function toObserved(a){return {...a,id:a.frame.id,source:a.nodeId,bytes:a.frame.data,crc:a.frame.crc,frame:a.frame};}
test('normal observed frame is shown as ID / DLC / DATA / CRC / ACK in binary',()=>{
  const bus=makeBus();bus.nodes.get('TX_B').isListenOnly=true;
  const [a]=bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x123,[0x55,0xaa])}],{retryLimit:0});
  const r=readCanFrameBasics(toObserved(a));
  assert.equal(r.source,'TX_A');assert.equal(r.id,'00100100011');assert.equal(r.dlc,'0010');
  assert.equal(r.data,'01010101 10101010');assert.equal(r.crc,'001000010010101');assert.equal(r.ack,'0');
});
test('arbitration winner selected actual TX_B is shown as binary, not loser',()=>{
  const bus=makeBus();
  const attempts=bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x120,[0x55,0xaa])},{nodeId:'TX_B',frame:createFrame(0x080,[0x55,0xaa])}],{retryLimit:0});
  const selected=readCanFrameBasics(toObserved(attempts[0]));
  assert.equal(selected.source,'TX_B');assert.equal(selected.id,'00010000000');
  assert.equal(selected.crc,'100111110101101');assert.equal(selected.ack,'0');
  assert.match(describeCanScenario('arbitration'),/중재 패배는 오류가 아닙니다/);
});
test('ACK failure must not be labeled as received acknowledgement',()=>{
  const bus=makeBus();bus.nodes.get('TX_B').isListenOnly=true;bus.nodes.get('RX').isListenOnly=true;
  const [a]=bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x123,[0x55,0xaa])}],{retryLimit:0});
  assert.equal(a.acked,false);
  assert.notEqual(readCanFrameBasics(toObserved(a)).ack,'0');
});
test('educational presentation never modifies CAN engine and keeps advanced record',()=>{
  const panel=codeText(readFileSync(new URL('../ui/can-education-panel.js',import.meta.url),'utf8'),new URL('../ui/can-education-panel.js',import.meta.url));
  assert.match(panel,/createBeginnerFrameGuide\(selectedFrame,observation\)/);
  assert.match(panel,/!x\.classList\.contains\('ui-can-beginner'\)/); // direct/manual view remains visible
  assert.match(panel,/상세 관측 펼치기/);
  assert.match(panel,/CRC · 15비트/);
  assert.match(panel,/DLC · 4비트/);
  assert.match(panel,/DATA · 8비트씩/);
  assert.match(panel,/프레임을 선택하면/);
  const canInput=codeText(readFileSync(new URL('../ui/can-lab.js',import.meta.url),'utf8'),new URL('../ui/can-lab.js',import.meta.url));
  assert.match(canInput,/data-can-lesson/); // scenario 01 · 정상 DATA stays one click away
  assert.match(canInput,/id="ui-manual-id"/);
});
