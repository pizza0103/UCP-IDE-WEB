import test from 'node:test';import assert from 'node:assert/strict';
import {CanBusEmulator} from '../can/bus.js';import {createFrame} from '../can/frame.js';
import {CAN_LESSONS,getCanLesson,summarizeCanEvidence} from '../can/protocol-lessons.js';
function busFor(lesson){const bus=new CanBusEmulator({sessionId:'LESSON'});bus.registerNode('TX_A');bus.registerNode('TX_B',{isListenOnly:lesson.mode!=='arbitrate',filter:()=>false});bus.registerNode('RX',{isListenOnly:lesson.listenOnly,filter:()=>!lesson.filterReject});return bus;}
for(const mission of CAN_LESSONS){test(`CAN isolated lesson ${mission.id}: actual bus evidence`,()=>{
 const bus=busFor(mission),data=[0x55,0xaa];let attempts;
 if(mission.mode==='arbitrate')attempts=bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x120,data)},{nodeId:'TX_B',frame:createFrame(0x080,data)}],{retryLimit:0});
 else attempts=bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x123,data)}],{fault:mission.fault||null,retryLimit:0});
 const evidence=summarizeCanEvidence(mission.id,attempts,bus.events);
 assert.equal(evidence.matched,true,`${mission.id}: ${evidence.facts.join(' | ')}`);
 assert.ok(evidence.facts.some(x=>x.includes('ACK')));
});}
test('no invented lesson success without attempts',()=>assert.equal(summarizeCanEvidence('normal',[]).matched,false));
test('unknown lesson is rejected',()=>assert.equal(getCanLesson('no-such-id'),null));
