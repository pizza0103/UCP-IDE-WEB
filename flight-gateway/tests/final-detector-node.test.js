import test from 'node:test';import assert from 'node:assert/strict';import {CanBusEmulator} from '../can/bus.js';import {createFrame} from '../can/frame.js';
test('CRC detection is attributed to actual protocol receiver; bit and ACK detection to transmitter',()=>{
 for(const [fault,detector] of [['CRC_ERROR','RX'],['FORM_ERROR','RX'],['STUFF_ERROR','RX'],['BIT_ERROR','TX'],['ACK_ERROR','TX']]){
  const b=new CanBusEmulator();b.registerNode('TX');b.registerNode('RX');const r=b.transmit({nodeId:'TX',frame:createFrame(0x123,[0,0])},{fault});assert.equal(r.errors[0].nodeId,detector,fault);assert.equal(r.errors[0].node_id,detector);assert.equal(r.errors[0].rec,b.nodes.get(detector).rec);
 }
});
