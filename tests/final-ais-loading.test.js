import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
import {appSource,functionSource} from './app-source.mjs'; // index.html + the scripts and styles it links
const html=appSource;
test('AIS received geometry is published while external basemap tiles are pending',()=>{
 const counts={};const source=k=>({setData:v=>counts[k]=v.features.length});
 const ctx={aisBasemapFailed:false,isAisLoaded:true,aisStyleReady:true,aisMap:{isStyleLoaded:()=>false,getSource:source},aisVisibleSet:new Set(['440123456']),aisReceivedMap:new Map([['440123456',{latest:{lon:129,lat:35},segments:[[[129,35],[129.1,35.1]]]}]]),aisShips:new Map([['440123456',{meta:{name:'DEMO'},flag:'KR',color:'#fff',length:100,width:20}]]),generateShip3DParts:()=>[{}],performance:{now:()=>1000},document:{getElementById:()=>({checked:true})},aisDirtyTrail:true,renderAisReceiveStatus(){}};
 vm.runInNewContext(functionSource('renderAisState')+';renderAisState(true);',ctx);assert.equal(counts['ais-ships-3d'],1);assert.equal(counts['ais-tracks'],1);
});
