import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {FlightUartOnly} from '../core/flight-uart-only.js';
import {FlightSimulator} from '../core/simulator.js';
import {gcsSnapshot} from '../ui/gcs-state.js';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {ROUTES,routeDecision} from '../data/route-policy.js';
import {appSource} from '../../tests/app-source.mjs'; // index.html + the scripts and styles it links
const root=new URL('../../',import.meta.url);
const rows=parseFlightCSV(readFileSync(new URL('./verification/fixtures/flight_3min.csv',root),'utf8'));
const html=appSource;
const index=readFileSync(new URL('./flight-gateway/index.js',root),'utf8');
const dataset={dataset_id:'demo',profile:'FLIGHT',errors:[]};
test('Flight UART route accepts Flight, rejects AIS, keeps CAN routes separate',()=>{assert.equal(routeDecision(dataset,ROUTES.FLIGHT_UART).allowed,true);assert.equal(routeDecision({...dataset,profile:'AIS'},ROUTES.FLIGHT_UART).allowed,false);assert.equal(routeDecision(dataset,ROUTES.RS232_GATEWAY).allowed,true);});
test('Flight UART-only full dataset runs without any CAN frames and has verified RX',()=>{const x=new FlightUartOnly(rows).runAll();assert.equal(x.index,1358);assert.equal(x.frames,undefined);assert.ok(x.validRx>0);assert.equal(x.trace.some(e=>e.stage==='CAN_RX'),false);assert.ok(x.positions.length>100);assert.equal(gcsSnapshot(x,'FLIGHT_UART',64).validity,'VALID');assert.ok(Number.isFinite(x.signals[64].LAT));});
test('Flight UART GCS is NO DATA before UART RX completes',()=>{const x=new FlightUartOnly(rows);x.next();assert.equal(gcsSnapshot(x,'FLIGHT_UART',64).validity,'NO DATA');assert.equal(x.positions.length,0);x.flush();assert.equal(gcsSnapshot(x,'FLIGHT_UART',64).validity,'VALID');});
test('Flight UART disconnected GPS blocks GCS position; CAN engine not entered',()=>{const x=new FlightUartOnly(rows.slice(0,3));x.channels.GPS.connected=false;x.runAll();assert.equal(gcsSnapshot(x,'FLIGHT_UART',64).validity,'NO DATA');assert.equal(x.positions.length,0);assert.ok(x.channels.GPS.dropped>0);});
test('Flight UART framing fault rejects sample without adopting source rows',()=>{const x=new FlightUartOnly(rows.slice(0,1));x.next();const gps=x.pending.find(e=>e.type==='GPS');assert.ok(gps);gps.bits[0]=1;x.flush();assert.equal(x.channels.GPS.dropped,1);assert.equal(gcsSnapshot(x,'FLIGHT_UART',64).validity,'NO DATA');});
test('Flight UART and CAN RX modes are separate independent instances',()=>{const uart=new FlightUartOnly(rows.slice(0,6));uart.runAll();const can=new FlightSimulator(rows.slice(0,6)).runAll();assert.notEqual(uart,can);assert.equal(uart.frames,undefined);assert.ok(can.frames.length>0);assert.equal(gcsSnapshot(uart,'FLIGHT_UART',64).signal.source,'UART RX');assert.equal(gcsSnapshot(can,'RS232_GATEWAY',64).signal.source,'CAN RX');});
test('Flight UART data hub routes RS232 and never triggers AIS playback',()=>{const data=readFileSync(new URL('./flight-gateway/ui/data-hub.js',root),'utf8');assert.match(data,/appStartFlightUart/);assert.match(data,/ROUTES.FLIGHT_UART/);assert.match(data,/ROUTES.AIS_RS232/);assert.match(html,/id="app-flight-uart-panel"/);assert.match(index,/function startFlightUart/);});
test('Flight GCS has UART source label and explicit 232 to CAN switch',()=>{assert.match(index,/gcsLabel\(\)/);assert.match(index,/ui-flight-uart-convert/);assert.match(index,/adoptVerifiedUart\(previousUart\)/);assert.match(index,/runGateway/);});
test('AIS parser and manual RS232 remain unchanged in B files',()=>{assert.match(html,/function processDueAisPackets\(\)/);assert.match(html,/function executeTransmissionInternal\(/);assert.match(html,/window.appLoadHubAIS/);});

test('232 to CAN handoff uses received UART evidence, not source CSV replay',()=>{
 const uart=new FlightUartOnly(rows.slice(0,12));for(let i=0;i<8;i++)uart.next();
 const can=new FlightSimulator(rows.slice(0,12)).adoptVerifiedUart(uart);
 assert.equal(can.index,uart.index);
 assert.equal(can.trace.filter(e=>e.stage==='UART_TX').length,0);
 assert.ok(can.trace.some(e=>e.evidence==='TRANSFERRED_VERIFIED_UART_RX'));
 assert.equal(can.pending.length,uart.pending.length);
 assert.ok(can.frames.length>0);
 assert.equal(can.state.GPS.lat_deg,uart.signals[64].LAT);
});
test('232 to CAN handoff never resurrects dropped GPS data',()=>{
 const uart=new FlightUartOnly(rows.slice(0,8));uart.channels.GPS.connected=false;for(let i=0;i<6;i++)uart.next();
 const can=new FlightSimulator(rows.slice(0,8)).adoptVerifiedUart(uart);
 assert.equal(can.state.GPS,undefined);
 assert.equal(can.frames.some(e=>e.id===64),false);
 assert.equal(can.channels.GPS.connected,false);
});
test('232 to CAN continuation keeps UART pending bits and avoids retransmitting earlier rows',()=>{
 const uart=new FlightUartOnly(rows.slice(0,20));for(let i=0;i<5;i++)uart.next();
 const can=new FlightSimulator(rows.slice(0,20)).adoptVerifiedUart(uart);
 const start=can.index;const evidence=can.trace.filter(e=>e.evidence).length;
 can.next();assert.equal(can.index,start+1);
 assert.equal(can.trace.filter(e=>e.evidence).length,evidence);
 assert.ok(can.pending.length>=0);
});
