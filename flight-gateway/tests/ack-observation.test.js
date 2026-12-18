import test from 'node:test';
import assert from 'node:assert/strict';
import {createFrame,receiveFrame,observeAck} from '../can/frame.js';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {FlightSimulator} from '../core/simulator.js';
import {readFileSync} from 'node:fs';

test('CAN ACK=0 on observed bus after valid ACK-capable receiver',()=>{
 const tx=createFrame(0x123,[1,2,3]);const rx=receiveFrame(tx);
 assert.equal(rx.ok,true);assert.equal(rx.acked,true);
 assert.equal(tx.wire.find(x=>x.field==='ACK').bit,1);
 assert.equal(observeAck(tx,rx).wire.find(x=>x.field==='ACK').bit,0);
});
test('CAN no ACK when only listen-only receiver',()=>{
 const tx=createFrame(0x123,[1,2,3]);const rx=receiveFrame(tx,{ack:false});
 assert.equal(rx.acked,false);
 assert.equal(observeAck(tx,rx).wire.find(x=>x.field==='ACK').bit,1);
});
test('CAN app filter rejection does not suppress protocol ACK',()=>{
 const tx=createFrame(0x123,[1,2,3]);const rx=receiveFrame(tx,{filter:()=>false});
 assert.equal(rx.accepted,false);assert.equal(rx.acked,true);
 assert.equal(observeAck(tx,rx).wire.find(x=>x.field==='ACK').bit,0);
});
test('Gateway recorded successful frames have dominant bus ACK',()=>{
 const csv=readFileSync(new URL('../../verification/fixtures/flight_3min.csv',import.meta.url),'utf8');
 const rows=parseFlightCSV(csv).slice(0,3);
 const sim=new FlightSimulator(rows).runAll();
 assert.ok(sim.frames.length>0);
 assert.ok(sim.frames.every(f=>!f.acked||f.frame.wire.find(b=>b.field==='ACK')?.bit===0));
});
