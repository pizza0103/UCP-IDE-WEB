import test from 'node:test';
import assert from 'node:assert/strict';
import {historyGeoJSON,splitAntimeridianPath,receivedPositionHistory} from '../ui/flight-history.js';

test('RX history across International Date Line never draws a 360 degree track',()=>{
 const history=receivedPositionHistory([
  {id:64,delivered:true,timeUs:0,values:{LAT:37,LON:179.998}},
  {id:64,delivered:true,timeUs:1000000,values:{LAT:37,LON:179.999}},
  {id:64,delivered:true,timeUs:2000000,values:{LAT:37,LON:-179.999}},
  {id:64,delivered:true,timeUs:3000000,values:{LAT:37,LON:-179.998}}
 ]);
 const features=historyGeoJSON(history,3).features;
 assert.equal(features.filter(f=>f.geometry.type==='LineString').length,2);
 for(const line of features.filter(f=>f.geometry.type==='LineString'))
  for(let i=1;i<line.geometry.coordinates.length;i++)
   assert.ok(Math.abs(line.geometry.coordinates[i][0]-line.geometry.coordinates[i-1][0])<=180);
 assert.deepEqual(features.at(-1).geometry.coordinates,[-179.998,37]);
});
test('live path segment splitter retains ordinary path and rejects invalid positions',()=>{
 assert.deepEqual(splitAntimeridianPath([[127,37],[127.001,37.001]]),[[[127,37],[127.001,37.001]]]);
 assert.deepEqual(splitAntimeridianPath([[179.999,10],[-179.999,10]]),[]);
 assert.deepEqual(splitAntimeridianPath([[127,37],[Number.NaN,37],[127.001,37.001]]),[[[127,37],[127.001,37.001]]]);
});
