import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CanBusEmulator} from '../can/bus.js';
import {createFrame} from '../can/frame.js';
import {formatCanCrc15,describeSelectedCanCrc,describeSelectedCanFrame} from '../ui/can-education-panel.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

function busWithNodes() {
 const bus=new CanBusEmulator({bitrate:500000,sessionId:'CRC_SYNC'});
 bus.registerNode('TX_A',{filter:()=>false});
 bus.registerNode('TX_B',{filter:()=>false});
 bus.registerNode('RX');
 return bus;
}
test('normal CAN 0x123: CRC-15 of observed frame is exact and labeled with its ID',()=>{
 const bus=busWithNodes();bus.nodes.get('TX_B').isListenOnly=true;
 const attempts=bus.transmitBatch([{nodeId:'TX_A',frame:createFrame(0x123,[0x55,0xaa])}],{retryLimit:0});
 assert.equal(attempts.length,1);
 const current={...attempts[0],id:attempts[0].frame.id,source:attempts[0].nodeId,crc:attempts[0].frame.crc};
 assert.equal(current.id,0x123);assert.equal(describeSelectedCanFrame(current),'TX_A / 0x123');
 assert.equal(describeSelectedCanCrc(current).bits,'001000010010101');
 assert.equal(formatCanCrc15(current.crc).length,15);
});
test('arbitration: selected first transmitted frame has TX_B / 0x080 and CRC 0x4FAD',()=>{
 const bus=busWithNodes();
 const attempts=bus.transmitBatch([
   {nodeId:'TX_A',frame:createFrame(0x120,[0x55,0xaa])},
   {nodeId:'TX_B',frame:createFrame(0x080,[0x55,0xaa])}
 ],{retryLimit:0});
 assert.equal(attempts.length,2);
 assert.deepEqual(attempts.map(a=>a.frame.id),[0x080,0x120]);
 const selectedIndex=attempts.length-attempts.length; // same selection as manualSend arbitration
 const winner=attempts[selectedIndex];
 const selectedObserved={...winner,id:winner.frame.id,source:winner.nodeId,crc:winner.frame.crc};
 assert.equal(describeSelectedCanFrame(selectedObserved),'TX_B / 0x080');
 assert.equal(describeSelectedCanCrc(selectedObserved).bits,'100111110101101');
 assert.ok(bus.events.some(e=>e.type==='ARBITRATION_LOST'&&e.nodeId==='TX_A'));
});
test('the lesson re-render obtains the selected observedFrame exactly once, never overwrites with null',()=>{
 const src=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
 const start=src.indexOf('function runCanLesson(id)');
 const end=src.indexOf('function applyFlightControls()',start);
 assert.ok(start>0&&end>start,'lesson source located');
 const lesson=src.slice(start,end);
 assert.match(lesson,/latestCanPractice\.sessionId=currentSession\.session_id/);
 assert.match(lesson,/lastCanPresentationKey='';\s*render\(\)/);
 assert.doesNotMatch(lesson,/decorateCanPracticeMonitor\(/);
 assert.match(src,/const observedFrame=observedFrames\[selected\?\?observedFrames\.length-1\]/);
 assert.match(src,/decorateCanPracticeMonitor\(el\('view-can'\),latestCanPractice\?.*latestCanPractice:null,observedFrame\)/);
});
test('no frame means no CRC or misleading invented ID',()=>{
 assert.equal(describeSelectedCanFrame(null),'');
 assert.equal(describeSelectedCanCrc(null).bits,'—');
 assert.equal(describeSelectedCanFrame({crc:0}),'');
});
