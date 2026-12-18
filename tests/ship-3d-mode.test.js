import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {appSource,functionSource} from './app-source.mjs'; // index.html + the scripts and styles it links
test('ship 3D mode focuses only received vessel and preserves independent 2D harbor mode',()=>{
 const labels={},calls=[];
 const ctx={aisMap:{getZoom:()=>8,setProjection:p=>calls.push(p),easeTo:p=>calls.push(p)},currentMapProj:'port',aisSelectedMmsi:'461000246',aisReceivedMap:new Map([['461000246',{latest:{lon:11.5,lat:54.4}}]]),document:{getElementById:id=>labels[id]??={classList:{toggle(){}},textContent:'',innerText:''}},showAisMapStatus(){}};
 vm.runInNewContext(functionSource('setMapProjection')+';setMapProjection("ships3d");setMapProjection("port");',ctx);
 assert.ok(calls.some(p=>p.pitch>=55&&p.center?.[0]===11.5));assert.equal(calls.at(-1).pitch,0);assert.equal(ctx.currentMapProj,'port');
});
