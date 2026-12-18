import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {historyWindow, inspectPast} from '../ui/csv-workspace.js';
import {canHistoryBounds,renderCanWorkspace} from '../ui/can-workspace.js';
import {createFrame} from '../can/frame.js';
import {uartInspector} from '../ui/record-inspector.js';
import {appSource} from '../../tests/app-source.mjs'; // index.html + the scripts and styles it links
const html=appSource;
const css=readFileSync(new URL('../ui/diagnostic-center.css',import.meta.url),'utf8');

test('CAN CSV history pages cover 4907 inspected rows without duplicates',()=>{
 const ids=new Set();for(let i=0;i<4907;i+=32){const w=historyWindow(4907,i);for(let r=w.start;r<=w.end;r++)ids.add(r);assert.equal(w.start,i);}
 assert.equal(ids.size,4907);assert.equal(Math.min(...ids),0);assert.equal(Math.max(...ids),4906);
 assert.deepEqual(historyWindow(0),{start:0,end:-1,previous:false,next:false,length:0});
 assert.equal(historyWindow(795,768).end,794);
});

test('CAN Direct-frame history exposes old pages and bounds its DOM size',()=>{
 assert.deepEqual(canHistoryBounds(0),{start:0,end:-1,total:0});
 assert.deepEqual(canHistoryBounds(4907),{start:4900,end:4906,total:4907});
 assert.deepEqual(canHistoryBounds(4907,33),{start:20,end:39,total:4907});
 const frames=Array.from({length:65},(_,i)=>({id:0x123,source:'BC',bytes:[i],frame:createFrame(0x123,[i]),delivered:true,acked:true,timeUs:i*1000,endUs:i*1000+120}));
 const text=renderCanWorkspace({frames,selected:64,route:'MANUAL_CAN'});
 assert.match(text,/CAN 수신 프레임 기록/);
 assert.match(text,/65건 중 61–65 표시/);
 assert.match(text,/data-frame="64"/);
 assert.doesNotMatch(text,/data-frame="5"/);
 assert.match(text,/data-can-history-nav="prev"/);
});

test('historical inspection never seeks or discards later committed rows',()=>{
 const prev=globalThis.document;
 globalThis.document={getElementById:()=>null};
 try{
  const stream={cursor:19,snapshot:()=>({sessionId:'V12-test'}),rows:Array(20).fill({}),parsed:{rowNumbers:Array.from({length:20},(_,i)=>i+2)}};
  inspectPast('CAN',stream,5);
  inspectPast('RS-232',stream,5);
  assert.equal(stream.cursor,19);
 }finally{globalThis.document=prev;}
});

test('manual UART cached trace is restored after CSV navigation and canvas is size-synchronized',()=>{
 assert.match(html,/manualScopeCache\s*=\s*\{intervals:rxDisplayIntervals,totalTime:cursorTime,samples:rxSamples\}/);
 assert.match(html,/window\.appRestoreUartScope\s*=\s*function/);
 assert.match(html,/currentDisplayIntervals=manualScopeCache\.intervals/);
 assert.match(html,/Math\.abs\(canvas\.width-w\)>1/); // 6차 정리에서 변수 이름 c → canvas, dpr → pixelRatio
 assert.match(html,/ctx\.setTransform\(pixelRatio,0,0,pixelRatio,0,0\)/);
 assert.match(html,/UART 로그 읽는 법/);
 assert.match(css,/\.csv-history-nav/);
});

test('RS-232 CSV keeps its source sentence and shows the AIS values it carries',()=>{
 const source=readFileSync(new URL('../ui/csv-workspace.js',import.meta.url),'utf8');
 const S='$AIS,2026-10-16 00:00:00,461000246,57.812668,10.557388,10.4,85.2,91,9339325,A4DT4,LEVEL,Tanker,249,44,EGSUZ>RUULU,20/10/2026 09:00:00*4E';
 const detail=uartInspector({sentence:S,seq:'1',timestamp:'0'},null,[],[],{index:0,line:2});
 assert.match(detail,/선택 기록 분석/);
 assert.match(detail,/CSV 행 2/);
 assert.ok(detail.includes(S.replace('>','&gt;')));
 assert.match(source,/9600 8N1 재구성/);
 for(const k of ['mmsi','latitude','longitude','sog','cog','heading'])assert.match(detail,new RegExp(k));assert.match(detail,/LEVEL · Tanker/);
});
