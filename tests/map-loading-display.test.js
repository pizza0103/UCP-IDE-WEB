import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import {updateFlightMap,releaseFlightMap} from '../flight-gateway/ui/flight-map.js';
import {appSource,functionSource} from './app-source.mjs'; // index.html + the scripts and styles it links
const html=appSource;
const handler=(begin,end)=>html.slice(html.indexOf(begin),html.indexOf(end,html.indexOf(begin)));
test('AIS panning with pending viewport tiles keeps the rendered map visible',()=>{
 let callback,covers=0,watchdogs=0;const ctx={aisBasemapReady:true,aisBasemapFailed:false,aisMap:{on:(name,fn)=>{callback=fn;},areTilesLoaded:()=>false},showAisCoordinateFallback:()=>covers++,showAisMapStatus:()=>{},watchAisBasemap:()=>watchdogs++};
 vm.runInNewContext(handler("aisMap.on('moveend'","aisMap.on('idle'"),ctx);callback();assert.equal(covers,0);assert.equal(watchdogs,0);
});
test('AIS initial watchdog never replaces an already rendered map after a slow pan',()=>{
 let timeout,recovered=0,covers=0;const ctx={aisBasemapReady:true,aisMapWatchdog:null,aisStyleRecovered:false,clearTimeout(){},setTimeout:fn=>{timeout=fn;},recoverAisBasemap:()=>recovered++,showAisCoordinateFallback:()=>covers++};
 vm.runInNewContext(functionSource('watchAisBasemap')+';watchAisBasemap();',ctx);timeout?.();assert.equal(recovered,0);assert.equal(covers,0);
});
test('AIS genuine initial loading timeout still recovers the basemap',()=>{
 let timeout,recovered=0;const ctx={aisBasemapReady:false,aisMapWatchdog:null,aisStyleRecovered:false,clearTimeout(){},setTimeout:fn=>{timeout=fn;},recoverAisBasemap:()=>recovered++,showAisCoordinateFallback(){}};
 vm.runInNewContext(functionSource('watchAisBasemap')+';watchAisBasemap();',ctx);timeout();assert.equal(recovered,1);
});
class Node{constructor(){this.children=[];this.style={};this.isConnected=true;this.textContent='';}set innerHTML(v){this.html=v;this.children=[];}get innerHTML(){return this.html||'';}append(...ns){this.children.push(...ns);}appendChild(n){this.children.push(n);return n;}setAttribute(){}addEventListener(){}remove(){}}
test('Flight GCS accepts rendered tiles without waiting for idle and retains them during pan',()=>{
 const oldDocument=globalThis.document,oldMap=globalThis.maplibregl;let m;globalThis.document={createElement:()=>new Node()};globalThis.maplibregl={Map:class{constructor(){m=this;this.handlers={};this.sources={};this.ready=true;}on(k,fn){this.handlers[k]=fn;}isStyleLoaded(){return true;}areTilesLoaded(){return this.ready;}addSource(k,s){this.sources[k]={...s,setData(d){this.data=d;}};}getSource(k){return this.sources[k];}addLayer(){}jumpTo(){}resize(){}remove(){}}};
 try{const n=new Node(),frames=[{id:64,delivered:true,values:{LAT:37,LON:127}}];updateFlightMap(n,frames);m.handlers.load();assert.equal(typeof m.handlers.render,'function');m.handlers.render();const fallback=n.children[1];assert.equal(fallback.style.display,'none');m.ready=false;updateFlightMap(n,frames);assert.equal(fallback.style.display,'none');m.handlers.error({sourceId:'osm',error:Error('new tile temporarily unavailable')});assert.equal(fallback.style.display,'none');}finally{releaseFlightMap();globalThis.document=oldDocument;globalThis.maplibregl=oldMap;}
});
