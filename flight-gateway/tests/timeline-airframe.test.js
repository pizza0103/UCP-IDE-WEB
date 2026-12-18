import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {flightGcsFrame} from '../ui/flight-gcs.js';
import {historyIndexAtTime,flightHistorySelection} from '../ui/flight-map.js';
import {aircraftMesh,validateAirframeDimensions,REFERENCE_AIRFRAME,receivedFlightPose} from '../ui/aircraft-3d.js';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {FlightSimulator} from '../core/simulator.js';
import {seekSourceRow} from '../core/replay-controller.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const source=name=>codeText(readFileSync(new URL('../../'+name,import.meta.url),'utf8'),new URL('../../'+name,import.meta.url));
test('GCS source timeline exposes play/pause/step/restart/seek and speed in one bar',()=>{
 const html=flightGcsFrame({source:'CAN RX',session:'TEST',route:'RS232_GATEWAY'});
 for(const id of ['g9-play','g9-pause','g9-step','g9-restart','g9-seek','g9-speed','g9-progress-label'])assert.match(html,new RegExp(`id="${id}"`));
 const controller=source('flight-gateway/index.js');
 assert.match(controller,/function wireG9Transport/);
 assert.match(controller,/const row=Number\(seek\.value\)/);assert.match(controller,/else seekReplay\(row\)/);
 assert.match(controller,/resetFlightHistorySelection\(\);seekSourceRow/);
 assert.match(controller,/if\(timer\)\{pause\(\);\}/);
});
test('receiver-backed source seek actually rewinds decoded signals without synthetic RX',()=>{
 const rows=parseFlightCSV(source('verification/fixtures/flight_3min.csv')).slice(0,8);
 const sim=new FlightSimulator(rows);sim.runAll();assert.ok(sim.frames.length>0);
 seekSourceRow(sim,0);assert.equal(sim.index,0);assert.equal(sim.canRx,0);
 seekSourceRow(sim,4);assert.equal(sim.index,4);assert.ok(sim.canRx>0);
});
test('history track seeks only recorded timestamps, never invents intermediate positions',()=>{
 const history=[{timeUs:100000,lat:1,lon:2},{timeUs:2000000,lat:1.5,lon:2.5},{timeUs:4500000,lat:2,lon:3}];
 assert.equal(historyIndexAtTime(history,150000),0);
 assert.equal(historyIndexAtTime(history,4000000),1);
 assert.equal(historyIndexAtTime(history,9990000),2);
 assert.equal(flightHistorySelection(),null);
 const map=source('flight-gateway/ui/flight-map.js');
 assert.match(map,/historySpeed/);assert.match(map,/stopHistoryPlayback/);
 assert.match(map,/playedUs\+=\(now-last\)\*1000\*s\.historySpeed/);
 assert.match(map,/symbolScale:1,getDimensions:/);
});
test('3D generic airframe matches declared dimensions at 1m map-unit scale',()=>{
 for(const dims of [REFERENCE_AIRFRAME,{span:18,length:10.5,height:4}]){
  const m=aircraftMesh(dims),pts=Array.from({length:m.length/6},(_,i)=>m.slice(i*6,i*6+3));
  const ext=(axis)=>[Math.min(...pts.map(v=>v[axis])),Math.max(...pts.map(v=>v[axis]))];
  const x=ext(0),y=ext(1),z=ext(2);
  assert.ok(m.length>1200);
  assert.ok(Math.abs(x[1]-x[0]-dims.span)<1e-9);
  assert.ok(Math.abs(y[1]-y[0]-dims.length)<0.5);
  assert.ok(Math.abs(z[1]-dims.height)<0.001);
 }
 assert.throws(()=>validateAirframeDimensions({span:400}),/Invalid airframe span/);
});
test('3D pose uses received attitude position and MSL without fitting to terrain',()=>{
 assert.equal(receivedFlightPose({position:{validity:'VALID',signal:{LAT:1,LON:2}}}),null);
 const pose=receivedFlightPose({position:{validity:'VALID',signal:{LAT:1,LON:2}},altitude:{validity:'VALID',signal:{ALT_MSL:4.3}},attitude:{validity:'VALID',signal:{ROLL:10,PITCH:-2,HEADING:30}}});
 assert.equal(pose.altitude,4.3);assert.equal(pose.heading,30);
});
