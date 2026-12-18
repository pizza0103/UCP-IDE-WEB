import test from 'node:test';import assert from 'node:assert/strict';
import {FlightSimulator} from '../core/simulator.js';
import {configureFlightBus} from '../core/can-session-controls.js';
test('selected Flight session bus fault blocks GCS while manual control opt-out restores RX',()=>{
 const s=new FlightSimulator([]);configureFlightBus(s,{enabled:true,fault:'CRC_ERROR'});s.queueFrame(64,Array(8).fill(0),0);s.deliverDue(s.busFreeUs);assert.equal(s.canRx,0);assert.equal(s.signals[64],undefined);
 configureFlightBus(s,{enabled:false});s.queueFrame(64,Array(8).fill(0),s.busFreeUs);s.deliverDue(s.busFreeUs);assert.equal(s.canRx,1);assert.ok(s.signals[64]);
});
test('Flight application rejection remains distinct from protocol ACK',()=>{
 const s=new FlightSimulator([]);configureFlightBus(s,{enabled:true,reject:true});const e=s.queueFrame(64,Array(8).fill(0),0);s.deliverDue(s.busFreeUs);assert.equal(e.acked,true);assert.equal(e.delivered,false);assert.equal(s.signals[64],undefined);
});
