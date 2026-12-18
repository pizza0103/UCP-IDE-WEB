import test from 'node:test';
import assert from 'node:assert/strict';
import {gcsSnapshot} from '../flight-gateway/ui/gcs-state.js';
import {updateFlightMap,releaseFlightMap} from '../flight-gateway/ui/flight-map.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {appSource,functionSource} from './app-source.mjs'; // index.html + the scripts and styles it links
const html=appSource;
// Audited UART fix (2026-12-18): 8 data bits + parity used to drop bit 7 (0xC3 at 8E1 arrived as 0x43 and was accepted).
// The original is compared after applying exactly these replacements; any other change to sampling still fails.
const UART_FRAMING_FIX=[
 ['const txDataSlots = txHasParity ? Math.min(txDataBits, 7) : txDataBits;\n      const txPadSlots = txHasParity ? (7 - txDataSlots) : (8 - txDataSlots);','const txDataSlots = txDataBits;\n      const txPadSlots = txHasParity ? Math.max(0, 7 - txDataSlots) : (8 - txDataSlots);'],
 ['for (let i = 0; i < 8; i++) {\n        let bitType = \'data\';','for (let i = 0; i < txPayloadArray.length; i++) {\n        let bitType = \'data\';'],
 ['else if (i === 7 && txHasParity) bitType = \'parity\';','else if (i === txPayloadArray.length - 1 && txHasParity) bitType = \'parity\';'],
 ['const rxDataSlots = rxHasParity ? Math.min(rxDataBits, 7) : rxDataBits;\n      const rxPadSlots = rxHasParity ? (7 - rxDataSlots) : (8 - rxDataSlots);','const rxDataSlots = rxDataBits;\n      const rxPadSlots = rxHasParity ? Math.max(0, 7 - rxDataSlots) : (8 - rxDataSlots);']
];
const withFramingFix=text=>UART_FRAMING_FIX.reduce((t,[a,b])=>{t=t.replace(/\r/g,'');assert.equal(t.split(a).length,2,'fix anchor: '+a.slice(0,40));return t.replace(a,b);},text);
test('AIS projection gracefully handles unsupported API and preserves camera controls',()=>{
 const source=functionSource('setMapProjection');
 const labels={};const ctx={aisMap:{getZoom:()=>4,easeTo:()=>{}},currentMapProj:'globe',document:{getElementById:id=>labels[id]??={classList:{toggle(){}},innerText:''}},showAisMapStatus:()=>{}};
 vm.runInNewContext(source+';setMapProjection("port",false);',ctx);
 assert.equal(ctx.currentMapProj,'port');assert.match(labels.lblCamMode.innerText,/PORT/);
});
test('AIS fallback receives real AIS positions and retry, CDN mismatch removed',()=>{
 assert.match(html,/maplibre-gl@5\./);assert.match(html,/function showAisCoordinateFallback\(/);
 assert.match(html,/function retryAisBasemap\(/);assert.match(html,/showAisCoordinateFallback\('OFFLINE: '\+message\)/);
 assert.match(html,/aisReceivedMap/);assert.match(html,/function processDueAisPackets\(/);
});
test('AIS fallback draws received visible ships and their actual tracks when MapLibre is absent',()=>{
 const nodes={map:{appendChild(n){nodes[n.id]=n;}}};
 const ctx={aisBasemapFailed:false,aisReceivedMap:new Map([['123',{latest:{lon:127,lat:37},segments:[[[127,37],[128,38]]]}],['hidden',{latest:{lon:0,lat:0},segments:[]}]]),aisVisibleSet:new Set(['123']),retryAisBasemap(){},showAisMapStatus(){},document:{getElementById:id=>nodes[id],createElement:()=>({style:{}})}};
 const source=functionSource('showAisCoordinateFallback');
 vm.runInNewContext(source+';showAisCoordinateFallback("blocked");',ctx);
 const svg=nodes['app-ais-coordinate-fallback'].innerHTML;
 assert.match(svg,/<polyline/);assert.match(svg,/123/);assert.doesNotMatch(svg,/>hidden</);assert.match(svg,/1 received vessels/);
 assert.equal(nodes['app-ais-map-retry'].textContent,'Retry basemap');
});
// 예전에는 이 자리에서 uart-lab.js·radar.js의 함수 글자가 원본 페이지(tests/reference/original-app.html)와
// 같은지(허용된 추가 몇 줄 제외) 비교했다. 코드를 읽기 쉽게 정리하면서 글자 비교를 동작 비교로 바꿨다.
//  - UART 엔진: 아래 'diagnostic hooks…' 시험이 원본 페이지의 함수와 지금 함수를 같은 입력 50가지(바이트 5개 × 설정 10개)로 돌려 결과를 비교한다.
//  - CSV 읽기(parseUniversalCsv): 바로 아래 시험이 원본 페이지의 함수와 같은 결과를 내는지 본다.
//  - AIS 재생(processDueAisPackets 등) 전체: tests/rs232-ais-behaviour.test.mjs 가 정리 전 코드로 만든 기록과 비교한다.
//    (정리 전 코드는 글자 비교 시험을 통과한 상태였으므로, 원본 → 정리 전 → 정리 후가 이어서 보장된다.)
test('AIS CSV parser returns exactly what the original page returns',()=>{
 const original=readFileSync(new URL('./reference/original-app.html',import.meta.url),'utf8');
 const start=original.indexOf('    function parseUniversalCsv(');const originalParser=original.slice(start,original.indexOf('\n    }',start)+6);
 const parse=(source,text)=>JSON.stringify(vm.runInNewContext(source+';parseUniversalCsv(text)',{text}));
 const samples=[readFileSync(new URL('../verification/fixtures/ais_demo.csv',import.meta.url),'utf8'),
  readFileSync(new URL('../diagnostic-fixtures/RS232_AIS_ERROR_MIX.csv',import.meta.url),'utf8').split('\n').slice(0,300).join('\n'),
  '\uFEFF#MMSI,Name\r\n"123456789","A ""quoted"", name"\r\n\r\n987654321,"multi\nline"\n',' , \n','',',,,\n1,2'];
 for(const text of samples)assert.equal(parse(functionSource('parseUniversalCsv'),text),parse(originalParser,text));
});

test('diagnostic hooks preserve actual UART outcomes and sampled waveform across byte/configuration matrix',()=>{
 const original=withFramingFix(readFileSync(new URL('./reference/original-app.html',import.meta.url),'utf8'));
 const body=(text,name)=>{const start=text.indexOf('    function '+name+'(');assert.ok(start>=0);return text.slice(start,text.indexOf('\n    }',start)+6);};
 function run(source,byte,settings,withDiagnostics){
  const element=()=>({children:[],appendChild(x){this.children.push(x);},removeChild(x){this.children.splice(this.children.indexOf(x),1);},get firstChild(){return this.children[0];}});
  const values={txBaud:9600,rxBaud:9600,txDataBits:8,rxDataBits:8,txParity:'None',rxParity:'None',txStopBits:1,rxStopBits:1,...settings},nodes={terminalLog:element()},outcome=[],waves=[],diagnosis=[];
  const context={sessionCounter:0,isCableConnected:settings.connected!==false,document:{getElementById:id=>nodes[id]??={value:String(values[id])},createElement:element},window:withDiagnostics?{appDiagnosis:{recordRS232:r=>diagnosis.push(r)}}:{},finishExecution:(_box,...args)=>outcome.push(args),drawFloatingWaveform:()=>waves.push('FLOATING'),startWaveformSweep:(...args)=>waves.push(args)};
  const fn=name=>source===html?functionSource(name):body(source,name); // 지금 코드는 불러온 스크립트에서, 원본은 원본 페이지 글자에서 꺼낸다
  const returned=vm.runInNewContext(fn('computeParity')+'\n'+fn('executeTransmissionInternal')+'\nexecuteTransmissionInternal('+byte+',null);',context);
  return JSON.parse(JSON.stringify({returned,outcome,waves,diagnosis}));
 }
 const configurations=[{}, {connected:false},{txDataBits:7,rxDataBits:7},{txParity:'Even',rxParity:'Even'},{txParity:'Odd',rxParity:'Odd'},{rxBaud:4800},{rxBaud:19200},{rxParity:'Even'},{txStopBits:2,rxStopBits:2},{rxDataBits:7}];
 for(const byte of [0,1,0x43,0x80,0xff])for(const settings of configurations){
  const baseline=run(original,byte,settings,false),without=run(html,byte,settings,false),withHook=run(html,byte,settings,true);
  assert.deepEqual(without,baseline);assert.deepEqual({...withHook,diagnosis:[]},baseline);
  assert.equal(withHook.diagnosis.length,1);const event=withHook.diagnosis[0];
  assert.equal(event.source,'MANUAL_UART');assert.equal(event.meta.txBaud,settings.txBaud??9600);
  if(settings.connected===false)assert.deepEqual(event.types,['LINE_DISCONNECTED']);
  else {const [,accepted,framing,parity]=withHook.outcome[0];assert.equal(event.types.includes('FRAMING_ERROR'),framing);assert.equal(event.types.includes('PARITY_ERROR'),parity);assert.equal(accepted,!framing&&!parity);assert.ok(event.raw.includes(withHook.outcome[0][0]));}
 }
});
test('8E1 keeps all 8 data bits (0xC3 arrives as 0xC3, not 0x43)',()=>{
 const element=()=>({children:[],appendChild(x){this.children.push(x);},removeChild(){},get firstChild(){return this.children[0];}});
 const values={txBaud:9600,rxBaud:9600,txDataBits:8,rxDataBits:8,txParity:'Even',rxParity:'Even',txStopBits:1,rxStopBits:1},nodes={terminalLog:element()},diagnosis=[];
 const body=functionSource;
 vm.runInNewContext(body('computeParity')+'\n'+body('executeTransmissionInternal')+'\nexecuteTransmissionInternal(0xC3,null);',{sessionCounter:0,isCableConnected:true,document:{getElementById:id=>nodes[id]??={value:String(values[id])},createElement:element},window:{appDiagnosis:{recordRS232:r=>diagnosis.push(r)}},finishExecution(){},startWaveformSweep(){},drawFloatingWaveform(){},manualScopeCache:null});
 assert.equal(diagnosis[0].meta.decoded,0xC3);assert.deepEqual([...diagnosis[0].types],[]);
});
const snap=(id,signal,simUs=1e6)=>gcsSnapshot({simUs,signals:{[id]:{receivedUs:simUs,...signal}}},'RS232_GATEWAY',id);
test('GCS validates geographic, battery and attitude ranges independently of CAN acceptance',()=>{
 assert.equal(snap(64,{LAT:91,LON:127}).validity,'INVALID');
 assert.equal(snap(80,{BATT_PCT:101}).validity,'INVALID');
 assert.equal(snap(16,{ROLL:181,PITCH:0}).validity,'INVALID');
 assert.equal(snap(64,{LAT:-33,LON:151}).validity,'VALID');
});
test('GCS rejects nonfinite, missing required coordinates, source mixing and future RX',()=>{
 assert.equal(snap(64,{LAT:37,LON:NaN}).validity,'INVALID');
 assert.equal(snap(64,{LAT:37}).validity,'INVALID');
 assert.equal(snap(64,{LAT:37,LON:127,source:'UART RX'}).validity,'INVALID');
 assert.equal(snap(64,{LAT:37,LON:127,receivedUs:2e6}).validity,'INVALID');
});
test('GCS detects PWR modulo-16 sequence gaps from observed received frames',()=>{
 const sim={simUs:2e6,signals:{80:{receivedUs:2e6,BATT_PCT:80,COUNTER:3}},frames:[{id:80,delivered:true,values:{COUNTER:0}},{id:80,delivered:true,values:{COUNTER:3}}]};
 const q=gcsSnapshot(sim,'RS232_GATEWAY',80);assert.equal(q.validity,'INVALID');assert.match(q.reasons.join(' '),/SEQUENCE_GAP/);
 sim.frames[0].values.COUNTER=2;assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',80).validity,'VALID');
 sim.frames[0].values.COUNTER=15;sim.frames[1].values.COUNTER=0;sim.signals[80].COUNTER=0;assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',80).validity,'VALID');
});
test('GCS preserves last RX age for stale and manual session isolation',()=>{
 const sim={simUs:4e6,signals:{64:{receivedUs:1e6,LAT:37,LON:127}}};
 assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',64).validity,'STALE');
 assert.equal(gcsSnapshot(sim,'MANUAL_CAN',64).signal,null);
});
class Node {
 constructor(){this.children=[];this.style={};this.isConnected=true;this.textContent='';}
 set innerHTML(v){this.html=v;this.children=[];} get innerHTML(){return this.html||'';}
 appendChild(n){this.children.push(n);return n;} append(...ns){this.children.push(...ns);} setAttribute(){} remove(){} addEventListener(){}
}
test('Flight map retains one map, latest pre-load GPS, visible error fallback and retry',()=>{
 const oldDocument=globalThis.document;globalThis.document={createElement:()=>new Node()};
 const maps=[];globalThis.maplibregl={Map:class{
  constructor(){this.handlers={};this.sources={};this.removed=false;maps.push(this);}
  on(k,fn){this.handlers[k]=fn;} isStyleLoaded(){return true;}
  addSource(k,s){this.sources[k]={...s,setData(d){this.data=d;}};} getSource(k){return this.sources[k];}
  addLayer(){} jumpTo(){} resize(){} remove(){this.removed=true;} areTilesLoaded(){return false;}
 }};
 const node=new Node(),frame=(lon)=>({id:64,delivered:true,values:{LAT:37,LON:lon}});
 try{
  updateFlightMap(node,[frame(127)]);updateFlightMap(node,[frame(128)]);
  assert.equal(maps.length,1);maps[0].handlers.load();
  assert.equal(maps[0].getSource('track').data.features.at(-1).geometry.coordinates[0],128);
  maps[0].handlers.error({error:Error('tiles blocked')});
  assert.ok(node.children.some(n=>n.textContent.includes('TILES UNAVAILABLE')),'tile failure must not claim an application failure');
  assert.ok(node.children.some(n=>n.title?.includes('tiles blocked')),'technical root cause must remain available as diagnostic evidence');
  assert.ok(node.children.some(n=>n.innerHTML.includes('<svg')),'coordinate fallback must be visible');
  assert.ok(node.children.some(n=>n.textContent.includes('Retry')),'retry must be available');
 }finally{releaseFlightMap();delete globalThis.maplibregl;globalThis.document=oldDocument;}
});
test('External live overlay uses distinct GeoJSON, persists before load/remount, clears without touching primary track or camera',()=>{
 const oldDocument=globalThis.document,events={},maps=[];
 globalThis.document={createElement:()=>new Node(),addEventListener:(key,fn)=>{events[key]=fn;},removeEventListener:()=>{}};
 globalThis.maplibregl={Map:class{
  constructor(){this.handlers={};this.sources={};this.layers=[];this.centers=[];maps.push(this);}
  on(k,fn){this.handlers[k]=fn;} addSource(k,s){this.sources[k]={...s,setData(d){this.data=d;}};} getSource(k){return this.sources[k];}
  addLayer(layer){this.layers.push(layer);} jumpTo(v){this.centers.push(v.center);} resize(){} remove(){}
 }};
 const frames=[{id:64,delivered:true,values:{LAT:-35.2,LON:149.1}}];
 try{
  updateFlightMap(new Node(),frames);assert.equal(typeof events['app-live-overlay'],'function');
  events['app-live-overlay']({detail:[{icao:'abc123',callsign:'LIVE123',lon:149.2,lat:-35.3,heading:90,altitude:1000},{icao:'bad',lon:999,lat:1}]});
  maps[0].handlers.load();
  const traffic=maps[0].sources['external-traffic'];assert.ok(traffic);assert.equal(traffic.data.features.length,1);
  assert.deepEqual(traffic.data.features[0].geometry.coordinates,[149.2,-35.3]);assert.match(traffic.data.features[0].properties.label,/LIVE123/);
  const layer=maps[0].layers.find(l=>l.id==='external-traffic-markers');assert.equal(layer.paint['circle-color'],'#ffad42');
  const centerCount=maps[0].centers.length,primary=JSON.stringify(maps[0].sources.track.data);
  events['app-live-overlay']({detail:[]});assert.equal(traffic.data.features.length,0);assert.equal(maps[0].centers.length,centerCount);assert.equal(JSON.stringify(maps[0].sources.track.data),primary);
  events['app-live-overlay']({detail:[{icao:'persist',lon:149.2,lat:-35.3}]});releaseFlightMap();updateFlightMap(new Node(),frames);maps[1].handlers.load();
  assert.equal(maps[1].sources['external-traffic'].data.features[0].properties.icao,'persist');
  events['app-live-overlay']({detail:[]});
 }finally{releaseFlightMap();delete globalThis.maplibregl;globalThis.document=oldDocument;}
});

