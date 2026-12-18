import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {flightCanPreviewSeries} from '../../charts/protocols.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>codeText(fs.readFileSync(path.join(root,p),'utf8'),path.join(root,p));
const hub=read('flight-gateway/ui/data-hub.js');
const css=read('flight-gateway/ui/data-hub.css');
const charts=read('charts/datahub-charts.js');
const diagCSS=read('flight-gateway/ui/diagnostic-center.css');

test('Data Hub provides four stable protocol CSV defaults and four stable workspace routes',()=>{
 for(const id of ['datahub-rs-default','datahub-can-default','datahub-nasa','datahub-mil-open','datahub-route-rs','datahub-route-can','datahub-route-arinc','datahub-route-mil'])assert.match(hub,new RegExp(`id="${id}"`));
 assert.match(css,/datahub-source-buttons.*grid-template-columns:repeat\(4/);
 assert.match(css,/datahub-workspace-routes.*grid-template-columns:repeat\(4/);
 assert.match(hub,/readDefaultCsv\(protocol\)/);assert.match(hub,/readDefaultCsv\('MIL-STD-1553B'\)/);
 assert.match(hub,/milSelect\.value='SYNTHETIC_DIAGNOSTICS'/);
 assert.match(hub,/root\.querySelector\('\.datahub-routing'\)\.hidden=false/);
});
test('CSV filename has fixed width and ellipsis, not variable button positions',()=>{
 assert.match(css,/\.datahub-source-input\{display:grid;grid-template-columns:136px minmax\(180px,300px\)/);
 assert.match(css,/\.datahub-active-dataset\{box-sizing:border-box;width:100%/);
 assert.match(css,/text-overflow:ellipsis/);
 assert.match(hub,/get\('datahub-active-dataset'\)\.title=d\.file\.name/);
});
test('MIL chart is a fourth consistent tab, not a separate graph overlay',()=>{
 assert.match(charts,/data-chart-protocol="MIL"/);
 assert.match(charts,/async showMil\(records,name,html\)/);
 assert.match(hub,/protocolCharts\.showMil\(records,name,milChart\.innerHTML\)/);
 assert.match(hub,/get\('datahub-mil-chart'\)\.hidden=true/);
});
test('Flight CSV to CAN graph is explicitly a derived DBC preview, never received evidence',()=>{
 const rows=[
  {t_s:'0.01',roll_deg:'2.5',pitch_deg:'-1.2',yaw_deg:'180',heading_deg:'190'},
  {t_s:'0.02',roll_deg:'3.1',pitch_deg:'-1.1',yaw_deg:'181',heading_deg:'192'}
 ];
 const d={profile:'FLIGHT',records:rows,validRows:[true,true],rowNumbers:[2,3]};
 const result=flightCanPreviewSeries(d,'ROLL');
 assert.equal(result.matched,2);
 assert.deepEqual(result.series[0].points.map(p=>p.y),[2.5,3.1]);
 assert.equal(result.series[0].points[0].raw.can_id,'0x10');
 assert.equal(result.series[0].points[0].raw.source,'FLIGHT_CSV_DBC_DERIVED_NOT_RECEIVED');
 assert.match(result.windowText,/실제 CAN 수신.*검증 아님/);
 assert.match(charts,/flightCanPreviewSeries\(dataset,s\.signal\)/);
});
test('DBCs reject non-verifiable values instead of generating a fabricated point',()=>{
 const d={profile:'FLIGHT',records:[{t_s:'1',roll_deg:'88888888',pitch_deg:'0',yaw_deg:'0',heading_deg:'1'}],validRows:[true],rowNumbers:[2]};
 const result=flightCanPreviewSeries(d,'ROLL');
 assert.equal(result.matched,0);
 assert.equal(result.excluded,1);
 assert.ok(result.warning);
});
test('RS-232 transport owns its own grid row to avoid overlaying TX/RX panels',()=>{
 assert.match(diagCSS,/grid-template-rows:max-content minmax\(215px,1fr\) minmax\(225px,\.8fr\)!important/);
 assert.match(diagCSS,/\.diag-tab-toolbar\{grid-area:1\/1\/2\/-1!important/);
 assert.match(diagCSS,/\.terminal-panel\{grid-area:2\/3\/3\/4!important/);
});
