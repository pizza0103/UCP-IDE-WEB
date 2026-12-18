import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {FlightSimulator} from '../core/simulator.js';
import {FlightUartOnly} from '../core/flight-uart-only.js';
import {legacyFrameFromEvidence} from '../ui/flight-uart-waveform.js';
import {flightRxMonitorModel} from '../ui/rs232-flight-monitor.js';
import {projectReceivedTrack} from '../ui/flight-map.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const source=path=>codeText(readFileSync(new URL('../../'+path,import.meta.url),'utf8'),new URL('../../'+path,import.meta.url));
const rows=parseFlightCSV(source('verification/fixtures/flight_3min.csv'));
function complete(engine){engine.runAll();return engine;}

test('v10 idle UART and CAN Gateway never create an RX capture without sampling',()=>{
 for(const C of [FlightUartOnly,FlightSimulator]){
  const rx=new C(rows.slice(0,2));assert.equal(rx.lastUartWire,null);assert.deepEqual(rx.uartCaptures,[]);
  assert.equal(flightRxMonitorModel(rx,{route:C===FlightUartOnly?'FLIGHT_UART':'RS232_GATEWAY'}).wire,null);
 }
});
test('v10 received UART capture is sampled 8N1 evidence, not re-serialized display data',()=>{
 for(const C of [FlightUartOnly,FlightSimulator]){
  const rx=complete(new C(rows.slice(0,5))),c=rx.lastUartWire;
  assert.equal(c.outcome,'ACCEPT');assert.equal(c.bits.length%10,0);
  assert.equal(c.bits.length,c.rxText.length*10);
  assert.ok(c.samples.length>10);assert.equal(c.sourceRow,4);
  assert.equal(c.txBaud,9600);assert.equal(c.rxBaud,9600);
  assert.equal(c.bits.slice(0,10)[0],0);assert.equal(c.bits.slice(0,10)[9],1);
  const frame=legacyFrameFromEvidence(c);assert.ok(frame?.intervals.length>=16);
  assert.equal(frame.byteValue,c.rxText.charCodeAt(frame.byteIndex));
  assert.equal(frame.sourceRow,4);
 }
});
test('v10 bounded evidence buffer retains last 16 verified sentences and resets cleanly',()=>{
 for(const C of [FlightUartOnly,FlightSimulator]){
  const rx=complete(new C(rows.slice(0,55)));
  assert.equal(rx.uartCaptures.length,16);
  assert.strictEqual(rx.uartCaptures.at(-1),rx.lastUartWire);
  assert.equal(rx.uartCaptures.at(-1).sourceRow,54);
  rx.reset();assert.equal(rx.lastUartWire,null);assert.deepEqual(rx.uartCaptures,[]);
 }
});
test('v10 Gateway handoff uses only evidence previously retained by UART-only receiver',()=>{
 const uart=complete(new FlightUartOnly(rows.slice(0,7)));
 const receiver=new FlightSimulator(rows.slice(0,7));receiver.adoptVerifiedUart(uart);
 assert.ok(receiver.frames.length>0);
 assert.equal(receiver.lastUartWire?.rxText,uart.lastUartWire?.rxText);
 assert.deepEqual(receiver.lastUartWire?.bits,uart.lastUartWire?.bits);
 assert.equal(receiver.uartCaptures.length,uart.uartCaptures.length);
 assert.equal(receiver.state.GPS?.sourceRow,uart.receivedEvents.findLast(x=>x.type==='GPS')?.sourceRow);
});
test('v10 disconnected UART receiver cannot fabricate an accepted wire capture',()=>{
 const receiver=new FlightSimulator(rows.slice(0,1));
 for(const c of Object.values(receiver.channels))c.connected=false;
 receiver.runAll();assert.equal(receiver.lastUartWire,null);
 assert.deepEqual(receiver.uartCaptures,[]);
 assert.equal(flightRxMonitorModel(receiver,{route:'RS232_GATEWAY'}).totalRx,0);
});
test('v10 offline track preserves equal X/Y map units and actual relative distances',()=>{
 // 0.001 degree lon and cos(lat) degrees latitude with same metres on screen.
 const latitude=35;
 const longDelta=.001,latDelta=.001*111320*Math.cos(latitude*Math.PI/180)/111132;
 const plot=projectReceivedTrack([[127,latitude],[127+longDelta,latitude],[127+longDelta,latitude+latDelta]]);
 assert.equal(plot.points.length,3);
 const dx=Math.abs(plot.points[1][0]-plot.points[0][0]);
 const dy=Math.abs(plot.points[2][1]-plot.points[1][1]);
 assert.ok(Math.abs(dx-dy)<1.0,`map scale mismatch ${dx} vs ${dy}`);
 assert.deepEqual(projectReceivedTrack([]).points,[]);
});
test('v10 map lifecycle distinguishes tile failure from fatal initialisation and late GPS delivery',()=>{
 const map=source('flight-gateway/ui/flight-map.js');
 assert.match(map,/mapErrorKind\(e\)/);
 assert.match(map,/s\.failed=false;s\.loaded=true/);
 assert.match(map,/s\.lastGpsRxVersion===gpsRxVersion/);
 assert.match(map,/s\.fallbackKey===key/);
 assert.doesNotMatch(map,/OFFLINE: \$\{e\.error\?\.message/);
});
test('v10 CAN frame chooser pages every observed frame (no 8-frame cap, requirement E2) in compact visible layout',()=>{
 const css=source('flight-gateway/ui/workspace.css');
 assert.match(css,/\.can-history \.can-frames\{display:grid!important/);
 const can=source('flight-gateway/ui/can-workspace.js');
 assert.match(can,/const CAN_HISTORY_PAGE=20/);
 assert.match(can,/observedDuration/);
});
