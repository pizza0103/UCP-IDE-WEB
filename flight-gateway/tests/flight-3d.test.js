import test from 'node:test';import assert from 'node:assert/strict';
import {aircraftMesh,receivedFlightPose,receivedFlightTrack,mercatorModelMatrix,rotateAircraftVertex} from '../ui/aircraft-3d.js';
test('aircraft mesh is volumetric and heading/pitch/roll move real geometry',()=>{
 const mesh=aircraftMesh();assert.ok(mesh.length>300);const xyz=Array.from({length:mesh.length/6},(_,i)=>mesh.slice(i*6,i*6+3));assert.ok(Math.max(...xyz.map(p=>p[2]))>2);assert.ok(Math.min(...xyz.map(p=>p[0]))< -5);
 const east=rotateAircraftVertex([0,5,0],{heading:90,roll:0,pitch:0});assert.ok(Math.abs(east[0]-5)<1e-9);const noseUp=rotateAircraftVertex([0,5,0],{heading:0,roll:0,pitch:30});assert.ok(noseUp[2]>2);
});
test('3D aircraft requires verified RX position, altitude and attitude; never fabricates missing altitude',()=>{
 const telemetry={position:{validity:'VALID',signal:{LAT:-35,LON:149,source:'CAN RX'}},altitude:{validity:'VALID',signal:{ALT_MSL:123.45}},attitude:{validity:'VALID',signal:{ROLL:3,PITCH:2,HEADING:90}}};
 assert.equal(receivedFlightPose(telemetry).altitude,123.45);assert.equal(receivedFlightPose(telemetry).source,'CAN RX');telemetry.altitude.signal=null;assert.equal(receivedFlightPose(telemetry),null);telemetry.altitude.signal={ALT_MSL:5};telemetry.position.validity='INVALID';assert.equal(receivedFlightPose(telemetry),null);
});
test('3D matrix keeps measured altitude separate from visual model scale',()=>{
 const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];const m=mercatorModelMatrix(identity,{x:.9,y:.6,z:.0002},1e-8);
 assert.ok(Math.abs(m[14]-.0002)<1e-10);assert.ok(Math.abs(m[0]-1e-8)<1e-15);
});
test('3D trail uses received altitudes and excludes queued CAN frames without inventing ground height',()=>{
 const frames=[{id:64,delivered:true,values:{LAT:1,LON:2}},{id:48,delivered:true,values:{ALT_MSL:12}},{id:64,delivered:false,values:{LAT:3,LON:4}},{id:64,delivered:true,values:{LAT:5,LON:6}},{id:64,delivered:true,values:{LAT:7,LON:8,ALT_MSL:20}}];
 assert.deepEqual(receivedFlightTrack(frames),[{lat:5,lon:6,altitude:12},{lat:7,lon:8,altitude:20}]);
});
