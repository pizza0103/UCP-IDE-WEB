import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCsvReplaySession} from '../ui/csv-diagnostics.js';
import {binary,canIdBits,canDlcBits,canDataBytes,uartInspector,canInspector} from '../ui/record-inspector.js';
import {paintCsvWorkspace, inspectPast} from '../ui/csv-workspace.js';
import {renderCanWorkspace} from '../ui/can-workspace.js';
import {createFrame} from '../can/frame.js';

const base=new URL('../../diagnostic-fixtures/',import.meta.url);
const uartText=readFileSync(new URL('RS232_AIS_ERROR_MIX.csv',base),'utf8');
const canText=readFileSync(new URL('CAN_FLIGHT_ERROR_MIX.csv',base),'utf8');
function sessionFor(protocol,text){const s=createCsvReplaySession(protocol,text,'FIXTURE.csv');s.advance(s.rows.length-1);return s;}

test('independent scanner counts are unchanged by read-only inspectors',()=>{
 const u=sessionFor('RS-232',uartText).snapshot();
 assert.deepEqual({checked:u.checked,normal:u.normal,affected:u.affected,detected:u.records.length},{checked:43192,normal:43152,affected:40,detected:40});
 const c=sessionFor('CAN',canText).snapshot();
 assert.deepEqual({checked:c.checked,normal:c.normal,affected:c.affected,ref:c.unverified,detected:c.records.length},{checked:69252,normal:69197,affected:55,ref:0,detected:62});
});

test('RS-232 selected event shows recorded XOR, derived XOR and scanner reason',()=>{
 const s=sessionFor('RS-232',uartText),snapshot=s.snapshot();
 const f=snapshot.records.find(e=>e.type==='CHECKSUM_ERROR');assert.ok(f);
 const rowN=s.parsed.rowNumbers.indexOf(f.meta.row);assert.ok(rowN>=0);
 const html=uartInspector(s.rows[rowN],s.rows[rowN-1],[f],[],{index:rowN,line:f.meta.row});
 assert.match(html,/XOR 체크섬/);assert.match(html,/문장에 기록된/);assert.match(html,/문자 XOR/);
 assert.match(html,/DETECTED/);assert.match(html,/CHECKSUM_ERROR/);assert.match(html,/검사 근거/);
 assert.match(html,/원본 행/);assert.match(html,/물리층 미검증|검증할 수 없습니다/);
});

test('CAN binary fields, invalid ID, DLC and application counter interpretation',()=>{
 assert.equal(canIdBits('158'),'0b00101011000');assert.equal(canDlcBits('8'),'0b1000');
 assert.deepEqual(canDataBytes('00 12 ff'),[0,18,255]);
 const s=sessionFor('CAN',canText),snap=s.snapshot();
 const f=snap.records.find(e=>e.type==='COUNTER_SEQUENCE_ERROR');assert.ok(f);
 const i=s.parsed.rowNumbers.indexOf(f.meta.row);assert.ok(i>=0);
 const html=canInspector(s.rows[i],[f],[],{index:i,line:f.meta.row});
 assert.match(html,/CAN ID · 11비트/);assert.match(html,/DLC · 4비트/);
 assert.match(html,/0b[01]{8}/);assert.match(html,/COUNTER_SEQUENCE_ERROR/);assert.match(html,/검사 근거/);
 assert.doesNotMatch(html,/<code>0x/);
 const bad=canInspector({can_id:'FFF',data_hex:'0A01',dlc:'1',timestamp:'1.3'},[],[],{index:0,line:2});
 assert.match(bad,/11비트 초과/);assert.match(bad,/불일치/);assert.match(bad,/0b111111111111/);
});

test('CAN direct virtual frame history and selected inspector use binary not mixed HEX',()=>{
 const frame=createFrame(0x158,[0xAA,0x55]);
 const frames=[{id:0x158,source:'FCC',bytes:[0xAA,0x55],frame,delivered:true,acked:true,bitrate:500000,timeUs:1000,endUs:1100}];
 const output=renderCanWorkspace({frames,selected:0,route:'MANUAL_CAN'});
 assert.match(output,/can-record-review-split/);assert.match(output,/CAN 수신 프레임 기록/);
 assert.match(output,/선택 프레임 분석/);assert.match(output,/0b[01]{11}/);
 assert.match(output,/0b10101010/);assert.match(output,/CRC · 15비트/);
 assert.doesNotMatch(output,/RX DATA \(HEX\)|0x[0-9a-f]/i);
});

function fakeElement(){return {
 dataset:{},children:[],scrollTop:0,clientWidth:0,clientHeight:0,
 classList:{add(){},contains(){return true;}},
 replaceChildren(){this.children=[];},append(...x){this.children.push(...x);},
 setAttribute(k,v){this[k]=v;},getAttribute(k){return this[k];},
 querySelector(){return null;}
};}
function testDocument({can=false}={}){
 const root=fakeElement();const log=fakeElement(),caption=fakeElement(),badge=fakeElement(),status=fakeElement();
 const panel=fakeElement();panel.querySelector=()=>panel.inspector||null;panel.append=x=>{panel.inspector=x;};
 const host=fakeElement();host.querySelector=selector=>{
  if(selector==='.csv-record-list-pane')return host.list;
  if(selector==='.csv-record-detail-pane')return host.detail;
  if(selector==='[data-csv-range]')return host.range;
  if(selector==='[data-csv-records]')return host.rows;
  if(selector==='[data-csv-detail]')return host.detail;
  const m=selector.match(/^\[data-csv-nav="(.+)"\]$/);return m?host.nav[m[1]]:null;
 };
 Object.defineProperty(host,'innerHTML',{set(value){host.markup=value;host.list=fakeElement();host.detail=fakeElement();host.rows=fakeElement();host.range=fakeElement();host.nav=Object.fromEntries(['first','prev','next','latest'].map(k=>[k,fakeElement()]));},get(){return host.markup;}});
 const ids={['view-'+(can?'can':'comm')]:root,terminalLog:log,'app-rx-scope-source':caption,commBadge:badge,statusDecoded:status,waveformCanvas:fakeElement(),'ui-content':host};
 const doc={getElementById:id=>ids[id]??null,querySelector:q=>q==='#view-comm .terminal-panel'?panel:null,createElement:()=>fakeElement()};
 return {doc,root,host,log,panel,caption,badge,status};
}

test('CAN CSV selecting a past inspected record leaves processing cursor and detection counts unchanged',()=>{
 const s=createCsvReplaySession('CAN',canText,'CAN_FIXTURE.csv');s.advance(840);
 const before=s.snapshot().records.length;
 const {doc,root,host}=testDocument({can:true});const old=globalThis.document;globalThis.document=doc;
 try{
  paintCsvWorkspace('CAN',s);assert.equal(root.dataset.csvCursor,'840');assert.equal(host.rows.children.length,32); // following: the newest 32 of 841 inspected rows (810..841)
  assert.match(host.detail.innerHTML,/선택 프레임 분석/);
  inspectPast('CAN',s,5);
  assert.equal(s.cursor,840);assert.equal(root.dataset.csvCursor,'840');assert.equal(host.dataset.csvSelected,'5');assert.equal(s.snapshot().records.length,before);
  assert.match(host.detail.innerHTML,/CSV 행/);
 }finally{globalThis.document=old;}
});

test('UART CSV selection shows two-column inspector without rewinding or losing detected events',()=>{
 const s=createCsvReplaySession('RS-232',uartText,'UART_FIXTURE.csv');s.advance(180);
 const before=s.snapshot().records.length;
 const {doc,root,log,panel}=testDocument();const old=globalThis.document,oldWindow=globalThis.window;
 globalThis.document=doc;globalThis.window={devicePixelRatio:1,appDrawVerifiedUartFrame:()=>{}};
 try{
  paintCsvWorkspace('RS-232',s);assert.equal(root.dataset.csvCursor,'180');assert.ok(panel.inspector);assert.match(panel.inspector.innerHTML,/XOR 체크섬/);
  inspectPast('RS-232',s,8);assert.equal(root.dataset.csvCursor,'180');assert.equal(s.cursor,180);assert.equal(s.snapshot().records.length,before);
  assert.match(panel.inspector.innerHTML,/CSV 행 10/); // row 8 index -> CSV row 10
  assert.equal(log.children.filter(c=>c.className==='csv-uart-record').length,32); // following: the newest 32 (150..181)
 }finally{globalThis.document=old;globalThis.window=oldWindow;}
});
