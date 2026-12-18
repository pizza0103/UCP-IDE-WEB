import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as sentence from '../flight-gateway/uart/sentence.js';
import {FlightUartOnly} from '../flight-gateway/core/flight-uart-only.js';
import {FlightSimulator} from '../flight-gateway/core/simulator.js';
import {DirectDBCSimulator} from '../flight-gateway/core/direct-dbc-simulator.js';
import {configureFlightBus} from '../flight-gateway/core/can-session-controls.js';
import {parseFlightCSV} from '../flight-gateway/data/flight-csv-parser.js';
import {busMarkup} from '../flight-gateway/ui/can-lab.js';
const rows=parseFlightCSV(readFileSync(new URL('../verification/fixtures/flight_3min.csv',import.meta.url),'utf8')).slice(0,18);
test('independent RX baud samples actual transmitted bit centers in microseconds',()=>{
 const tx=sentence.serialize8n1('ABC',9600);assert.equal(typeof sentence.receive8n1,'function');
 const rx=sentence.receive8n1(tx.bits,{txBaud:9600,rxBaud:9600,startUs:123});
 assert.equal(rx.text,'ABC');assert.equal(rx.samples.length,30);assert.equal(rx.samples[1].timeUs,123+1.5e6/9600);
 assert.throws(()=>sentence.receive8n1(tx.bits,{txBaud:9600,rxBaud:19200}),/UART_FRAMING|UART_INCOMPLETE/);
});
test('receiver tolerates a small oscillator difference and samples at RX centers',()=>{
 const tx=sentence.serialize8n1('$GPS,12.5\r\n',9600),rx=sentence.receive8n1(tx.bits,{txBaud:9600,rxBaud:9500});
 assert.equal(rx.text,'$GPS,12.5\r\n');assert.equal(rx.samples[8].timeUs,8.5e6/9500);assert.notEqual(rx.samples[8].timeUs,8.5e6/9600);
});
for(const Engine of [FlightUartOnly,FlightSimulator])test(`${Engine.name}: RX clock mismatch gates source values and normal sentence resynchronizes`,()=>{
 const s=new Engine(rows);s.channels.GPS.rxFollowTx=false;s.channels.GPS.rxBaud=19200;s.next();s.flush?.();if(!s.flush)s.processThrough(Math.max(...s.pending.map(e=>e.time)));
 assert.equal(s.channels.GPS.received,0);assert.ok(s.channels.GPS.dropped>0);assert.equal(s.signals[64],undefined);
 s.channels.GPS.rxBaud=9600;s.next();s.flush?.();if(!s.flush)s.processThrough(Math.max(...s.pending.map(e=>e.time),s.busFreeUs));
 assert.ok(s.channels.GPS.received>0);assert.ok(s.trace.some(e=>e.type==='GPS'&&e.outcome==='ACCEPT'));
});
test('pending handoff retains exact TX baud/start/source metadata and independent RX clock',()=>{
 const u=new FlightUartOnly(rows);u.channels.GPS.baud=2400;u.channels.GPS.rxFollowTx=false;u.channels.GPS.rxBaud=9600;u.next();
 const before=u.pending.find(e=>e.type==='GPS');assert.equal(before.txBaud,2400);
 const s=new FlightSimulator(rows).adoptVerifiedUart(u),after=s.pending.find(e=>e.type==='GPS');
 assert.equal(after.txBaud,before.txBaud);assert.equal(after.start,before.start);assert.equal(after.rowTime,before.sourceUs);assert.equal(s.channels.GPS.rxFollowTx,false);
 s.processThrough(Math.max(...s.pending.map(e=>e.time),s.busFreeUs));assert.equal(s.state.GPS,undefined);
});
for(const Engine of [FlightUartOnly,FlightSimulator,DirectDBCSimulator])test(`${Engine.name}: source row seek and settings JSON rebuild identical receiver/bus state`,async()=>{
 const replay=await import('../flight-gateway/core/replay-controller.js');const s=new Engine(rows);
 if(s.bus)configureFlightBus(s,{enabled:true,fault:'CRC_ERROR',retryLimit:1,seedEnabled:true,seed:42,faultRate:0.4});
 s.channels.GPS.baud=19200;s.channels.GPS.rxFollowTx=false;s.channels.GPS.rxBaud=19200;
 for(let i=0;i<12;i++)s.next();const expected=replay.replaySnapshot(s),json=replay.exportReplaySettings(s);
 replay.seekSourceRow(s,3);replay.seekSourceRow(s,12);assert.deepEqual(replay.replaySnapshot(s),expected);
 const other=new Engine(rows);replay.importReplaySettings(other,json);replay.seekSourceRow(other,12);assert.deepEqual(replay.replaySnapshot(other),expected);
 replay.seekSourceRow(s,0);assert.equal(s.index,0);assert.equal(s.channels.GPS.baud,19200);assert.equal(s.channels.GPS.rxFollowTx,false);
});
test('seeded opted-in faults change real bus outcomes reproducibly and preserve retry identity',async()=>{
 const replay=await import('../flight-gateway/core/replay-controller.js');const s=new DirectDBCSimulator(rows);
 configureFlightBus(s,{enabled:true,seedEnabled:true,seed:123,faultRate:0.5,fault:'CRC_ERROR',retryLimit:1});s.runAll();
 const failed=s.frames.filter(e=>!e.ok);assert.ok(failed.length>0);assert.ok(failed.length<rows.length*4);
 for(const f of failed){const retry=s.frames.find(e=>e!==f&&e.messageId===f.messageId);assert.ok(retry);assert.equal(retry.sourceRow,f.sourceRow);assert.deepEqual(retry.bytes,f.bytes);assert.equal(retry.ok,true);}
 const expected=replay.replaySnapshot(s);s.reset();s.runAll();assert.deepEqual(replay.replaySnapshot(s),expected);
 configureFlightBus(s,{enabled:false,seedEnabled:true,seed:123,faultRate:1,fault:'CRC_ERROR'});s.reset();s.runAll();assert.ok(s.frames.every(e=>e.ok));
});
test('duplicate source timestamps retain distinct source row identity through normal UART and Direct routes',()=>{
 const duplicate=[{...rows[0],t_s:0},{...rows[1],t_s:0}];
 for(const Engine of [FlightSimulator,DirectDBCSimulator]){
  const s=new Engine(duplicate).runAll(),att=s.frames.filter(f=>f.id===16);assert.deepEqual(att.map(f=>f.sourceRow),[0,1]);
 }
});
test('pending sentence retains its TX clock when the next TX baud changes',()=>{
 const s=new FlightUartOnly(rows);s.next();const p=s.pending.find(e=>e.type==='GPS');s.channels.GPS.baud=115200;s.flush();
 assert.equal(p.txBaud,9600);assert.equal(s.channels.GPS.received,1);assert.equal(s.receivedEvents.find(e=>e.type==='GPS').txBaud,9600);
});
test('malformed settings are rejected atomically and different seeds produce different real fault schedules',async()=>{
 const replay=await import('../flight-gateway/core/replay-controller.js'),s=new DirectDBCSimulator(rows),before=replay.exportReplaySettings(s),bad=JSON.parse(before);bad.channels.ATT.baud=0;
 assert.throws(()=>replay.importReplaySettings(s,JSON.stringify(bad)),/REPLAY_SETTINGS_CHANNEL/);assert.equal(replay.exportReplaySettings(s),before);
 const schedule=seed=>{configureFlightBus(s,{enabled:true,seedEnabled:true,seed,faultRate:.5,fault:'CRC_ERROR',retryLimit:1});s.reset();s.runAll();return s.frames.filter(e=>!e.ok).map(e=>[e.sourceRow,e.id]);};
 assert.notDeepEqual(schedule(1),schedule(2));assert.deepEqual(schedule(1),schedule(1));
});
test('CAN RX status exposes actual core warning and passive transmit readiness',()=>{
 const s=new FlightSimulator(rows),node=s.bus.nodes.get('GATEWAY');node.tec=128;node.updateState();node.transmitReadyUs=3456;
 const html=busMarkup([],{bus:s.bus,clockUs:3400});assert.match(html,/WARNING ≥96/);assert.match(html,/PASSIVE SUSPEND/);assert.match(html,/3456/);
 node.tec=0;node.updateState();node.transmitReadyUs=0;assert.doesNotMatch(busMarkup([],{bus:s.bus,clockUs:3400}),/PASSIVE SUSPEND|WARNING ≥96/);
});
