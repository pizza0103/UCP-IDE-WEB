import test from 'node:test';
import assert from 'node:assert/strict';
import {projectReceivedTrack} from '../ui/flight-map.js';
import {receivedPositionHistory} from '../ui/flight-history.js';

test('offline track treats date line crossing as a small local distance',()=>{
 const projected=projectReceivedTrack([[179.999,37],[-179.999,37]]);
 assert.equal(projected.points.length,2);
 const actualDistance=projected.metresPerPixel*Math.abs(projected.points[1][0]-projected.points[0][0]);
 assert.ok(actualDistance>100&&actualDistance<250,`expected about 178m, got ${actualDistance}`);
});
test('offline track keeps horizontal and vertical metre scales equal',()=>{
 const lat=37,lon=127;
 const p=projectReceivedTrack([[lon,lat],[lon+0.001,lat],[lon+0.001,lat+0.001]]);
 const dx=Math.abs(p.points[1][0]-p.points[0][0]);
 const dy=Math.abs(p.points[2][1]-p.points[1][1]);
 const ratio=dx/dy;
 assert.ok(ratio>0.75&&ratio<0.85,`unexpected local metric ratio ${ratio}`);
});
test('received track rejects delivered coordinates lacking trusted RX time',()=>{
 const h=receivedPositionHistory([
  {id:64,delivered:true,values:{LAT:37,LON:127}},
  {id:64,delivered:true,endUs:10e6,values:{LAT:37.0001,LON:127.0001}},
  {id:64,delivered:false,endUs:11e6,values:{LAT:38,LON:128}},
 ]);
 assert.equal(h.length,1);
 assert.deepEqual(h.map(p=>[p.lon,p.lat]),[[127.0001,37.0001]]);
});
test('offline track rejects invalid dimensions without throwing',()=>{
 assert.deepEqual(projectReceivedTrack([[127,37]],20,20),{points:[],metresPerPixel:0});
});
