import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CanBusEmulator} from '../can/bus.js';
import {createFrame} from '../can/frame.js';
import {CAN_LESSONS,summarizeCanEvidence} from '../can/protocol-lessons.js';
import {snapshotCanCounters,buildCanPracticeObservation,decorateCanPracticeMonitor} from '../ui/can-education-panel.js';
function setup(lesson){
 const bus=new CanBusEmulator({sessionId:'UI_TEST'});
 bus.registerNode('TX_A',{filter:()=>false});
 bus.registerNode('TX_B',{isListenOnly:lesson.mode!=='arbitrate',filter:()=>false});
 bus.registerNode('RX',{isListenOnly:lesson.listenOnly,filter:()=>!lesson.filterReject});
 return bus;
}
for (const lesson of CAN_LESSONS){
 test(`current practice summary is scoped to ${lesson.id} attempt events`,()=>{
  const bus=setup(lesson),before=snapshotCanCounters(bus),start=bus.events.length;
  const frame=createFrame(0x123,[0x55,0xAA]);
  const attempts=lesson.mode==='arbitrate'
   ?bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x120,[0x55,0xAA])},{nodeId:'TX_B',frame:createFrame(0x080,[0x55,0xAA])}],{retryLimit:0})
   :bus.transmitBatch([{nodeId:'TX_A',frame}],{fault:lesson.fault||null,retryLimit:0});
  const events=bus.events.slice(start);
  const evidence=summarizeCanEvidence(lesson.id,attempts,events);
  const result=buildCanPracticeObservation(lesson,evidence,attempts,events,before,snapshotCanCounters(bus));
  assert.equal(result.matched,evidence.matched);
  assert.equal(result.attempts,attempts.length);
  assert.match(result.tec,/^\d+ → \d+ \(Δ [+-]?\d+\)$/);
  if(lesson.id==='ack')assert.equal(result.primary,'ACK_ERROR');
  if(lesson.id==='crc')assert.equal(result.primary,'CRC_ERROR');
  if(lesson.id==='arbitration'){assert.equal(result.hasArbitration,true);assert.match(result.ids,/0x080/);}
  if(lesson.id==='filter'){assert.equal(result.app,'NO');assert.equal(result.ack,'ACK 수신(0)');}
 });
}
test('earlier bus errors do not appear as faults of a later normal run',()=>{
 const lesson=CAN_LESSONS.find(x=>x.id==='normal'),bus=setup(lesson);
 bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x123,[0x55,0xAA])}],{fault:'CRC_ERROR',retryLimit:0});
 const before=snapshotCanCounters(bus),startA=bus.attempts.length,startE=bus.events.length;
 bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x123,[0x55,0xAA])}],{retryLimit:0});
 const current=bus.attempts.slice(startA),events=bus.events.slice(startE);
 const summary=buildCanPracticeObservation(lesson,summarizeCanEvidence('normal',current,events),current,events,before,snapshotCanCounters(bus));
 assert.equal(summary.primary,'없음');
 assert.equal(summary.attempts,1);
});
test('missing monitor DOM is handled safely without altering any engine',()=>{
 assert.equal(decorateCanPracticeMonitor(null,{}),false);
 assert.equal(decorateCanPracticeMonitor({querySelector:()=>null},{}),false);
 assert.deepEqual(snapshotCanCounters(null),{TX_A:{tec:0,rec:0},TX_B:{tec:0,rec:0},RX:{tec:0,rec:0}});
});
test('UI keeps editor inputs addressable and independent from Flight CSV',()=>{
 const source=readFileSync(new URL('../ui/can-lab.js',import.meta.url),'utf8');
 for(const id of ['ui-manual-id','ui-manual-dlc','ui-manual-hex','ui-manual-bitrate','ui-manual-send','ui-lesson-evidence'])assert.ok(source.includes(`id="${id}"`),id);
 assert.match(source,/<details class="ui-manual-editor"( open)?>/);
 assert.match(source,/Flight GCS/);
});
