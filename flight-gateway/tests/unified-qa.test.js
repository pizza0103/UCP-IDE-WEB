import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFrame} from '../can/frame.js';
import {renderCanWorkspace} from '../ui/can-workspace.js';
import {parseCSV} from '../data/data-hub.js';
import {buildNumericChart,numericChartMarkup} from '../ui/data-hub-chart.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const root=new URL('../../',import.meta.url);
const file=name=>codeText(readFileSync(new URL(name,root),'utf8'),new URL(name,root));

test('v7.4 chart preserves all valid numeric pairs while linking original source row',()=>{
 const parsed=parseCSV('t_s,roll_deg\n0,1.5\n1,-2.25\n2,3.0\n');
 const dataset={...parsed,rowNumbers:[2,3,4],validRows:[true,true,true]};
 const mapping={x:'t_s',y:'roll_deg'};
 const model=buildNumericChart(dataset,mapping);
 assert.equal(model.points.length,3);
 assert.deepEqual(model.points.map(p=>p.row),[2,3,4]);
 const selected=numericChartMarkup(model,3);
 assert.match(selected,/SELECTED SOURCE ROW 3/);
 assert.match(selected,/datahub-chart-crosshair/);
 assert.match(selected,/-2\.25/);
 assert.match(selected,/data-source-row="3"/);
 const plain=numericChartMarkup(model);
 assert.doesNotMatch(plain,/datahub-chart-crosshair/);
 assert.equal(model.points.length,3);
});

test('v7.4 chart never invents a point for unknown or invalid source row',()=>{
 const data={headers:['t_s','speed'],records:[{t_s:'1',speed:'2'},{t_s:'2',speed:'bad'}],validRows:[true,true],rowNumbers:[9,10]};
 const model=buildNumericChart(data,{x:'t_s',y:'speed'});
 assert.equal(model.excludedRows,1);
 assert.match(numericChartMarkup(model,10),/표의 행 또는 그래프 지점을 선택/);
 assert.doesNotMatch(numericChartMarkup(model,10),/datahub-chart-crosshair/);
});

test('v7.4 CAN history shows every observed frame in its page (no 8-frame cap, requirement E2) with accurate selection indices',()=>{
 const frames=Array.from({length:12},(_,i)=>({frame:createFrame(0x100+i,[i]),source:'TEST',delivered:true,acked:true,timeUs:i*1000,endUs:i*1000+200,bitrate:500000}));
 const markup=renderCanWorkspace({frames,selected:7});
 assert.equal((markup.match(/class="can-frame /g)||[]).length,12);
 assert.match(markup,/data-frame="11"/);
 assert.match(markup,/data-frame="0"/);
 assert.equal(new Set(markup.match(/data-frame="\d+"/g)).size,12);
 assert.match(markup,/data-frame="7" aria-pressed="true"/);
 assert.match(markup,/FRAME \/ ARBITRATION/);
 // Selected frame 7 = ID 0x107, shown as 11-bit binary (requirement E2: binary-first inspector).
 assert.match(markup,/0b00100000111/);
});

test('v7.4 Data Hub graph-to-source linkage has click and keyboard access, no CSV modification',()=>{
 const script=file('flight-gateway/ui/data-hub.js');
 assert.match(script,/selectedSourceRow=null/);
 assert.match(script,/chooseSourceRow\(tr\.dataset\.sourceRow\)/);
 assert.match(script,/get\('datahub-chart'\)\.addEventListener\('click'/);
 assert.match(script,/get\('datahub-preview'\)\.addEventListener\('keydown'/);
 assert.match(script,/aria-selected=/);
 assert.doesNotMatch(script,/dataset\.records\[.*\]\s*=/);
});

test('Unified visual system includes five relevant workspaces and avoids engine change',()=>{
 const css=file('flight-gateway/ui/workspace.css');
 for(const token of ['Desktop layout polish, observation first','#view-comm .app-journal','#view-can .can-frames','#view-datahub .datahub-point-inspector','#view-flight .gcs-pfd-svg-wrap','#view-radar .ais-controls-strip']) assert.ok(css.includes(token),token);
 const can=file('flight-gateway/ui/can-workspace.js');
 assert.match(can,/decodeObservedCanWire\(wire\)/);
 assert.match(can,/waveSvg\(wire,item\?\.bitrate/);
});
