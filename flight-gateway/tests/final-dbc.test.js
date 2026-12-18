import test from 'node:test';
import assert from 'node:assert/strict';
import {encode,decode} from '../gateway/dbc-codec.js';
import {createFrame} from '../can/frame.js';
import {CanBusEmulator} from '../can/bus.js';
import {gcsSnapshot} from '../ui/gcs-state.js';
test('PWR application XOR is reported independently from CAN CRC',()=>{
 const data=encode(80,{BATT_V:12,BATT_A:1,BATT_PCT:70,GPS_SATS:8,COUNTER:1});
 assert.equal(decode(80,data).PWR_CHECKSUM_OK,true);
 data[7]^=1;assert.equal(decode(80,data).PWR_CHECKSUM_OK,false);
 const bus=new CanBusEmulator();bus.registerNode('PWR');bus.registerNode('GCS');
 const received=bus.transmit({nodeId:'PWR',frame:createFrame(80,data)});
 assert.equal(received.ok,true,'CAN CRC remains valid for corrupted application XOR');
 const signal={...decode(80,received.payload),receivedUs:1,source:'CAN RX'};
 assert.equal(gcsSnapshot({signals:{80:signal},simUs:1},'RS232_GATEWAY',80).validity,'INVALID');
});
