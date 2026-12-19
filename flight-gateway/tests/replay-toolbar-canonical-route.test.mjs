import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCsvReplaySession} from '../ui/csv-diagnostics.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=(p)=>codeText(fs.readFileSync(path.join(root,p),'utf8'),path.join(root,p));
const hub=read('flight-gateway/ui/data-hub.js');
const center=read('flight-gateway/ui/diagnostic-center.js');
const styles=read('flight-gateway/ui/diagnostic-center.css');
const hotfix=read('flight-gateway/ui/harness-gate.mjs');

test('Data Hub stages a validated CAN/RS-232 CSV as an idle canonical replay, not direct comparison',()=>{
 assert.match(hub,/protocol==='CAN'\|\|protocol==='RS-232'/);
 // The staged text is the column-recognised canonical text (csv-adapter); project CSVs pass through unchanged.
 assert.match(hub,/appDiagnosis\.ingestDataset\(protocol,text,dataset\.file\.name\)/);
 assert.match(hub,/text=dataset\?\.adapted\?\.text/);
 assert.match(hub,/staged\.checked!==0/);
 assert.match(hub,/window\.appDiagnosis\.ingestDataset\(p,dataset\.adapted\.text,dataset\.file\.name\)/);
 assert.match(hub,/appStartDirectComparison/);// Flight CSV keeps its Direct DBC comparison via the CAN route
 assert.match(hub,/function openCsvLab\(\)/);
 assert.match(hub,/switchToWorkspace\?\.\('CAN'\)/);
 assert.match(hub,/switchToWorkspace\?\.\('RS-232'\)/);
});
test('Duplicate Data Hub CAN fixture chooser is gone; the CAN CSV button is the one path',()=>{
 assert.doesNotMatch(hotfix,/streamMode\.click\(\)/);
 assert.doesNotMatch(hotfix,/app-can-fixture-select|applyCanFixture/);
});
test('ARINC-style in-tab transport persists with diagnosis, including horizontal seek and red detection',()=>{
 assert.match(center,/data-replay="seek"/);
 assert.match(center,/button\.onclick=\(\)=>\{const s=state\.get\(p\);s\.open=!s\.open/);
 assert.match(center,/diag-row-\$\{tabOf\(r\)\.toLowerCase\(\)\}/);
 assert.match(center,/diag-has-detected/);
 // The replay bar shows only once a CSV is loaded; direct practice keeps the toolbar short.
 assert.match(styles,/\.diag-tab-toolbar:not\(\.has-csv\) \.csv-transport,/);
 assert.match(styles,/\.diag-tab-toolbar \.csv-transport input\[type=range\]/);
 assert.match(styles,/\.diag-shell \.diag-row-detected \.diag-outcome\{color:#f8b0bb/);
});
test('same 69,252-record CAN fixture: idle 0; one-by-one checks; full 62 findings',()=>{
 const name='CAN_FLIGHT_ERROR_MIX.csv';
 const stream=createCsvReplaySession('CAN',read('diagnostic-fixtures/'+name),name);
 assert.equal(stream.cursor,-1);assert.equal(stream.snapshot().checked,0);assert.equal(stream.snapshot().records.length,0);
 stream.advance(0);assert.equal(stream.snapshot().checked,1);assert.equal(stream.cursor,0);
 const early=stream.snapshot().records.length;
 stream.advance(100);assert.equal(stream.snapshot().checked,101);assert.ok(stream.snapshot().records.length>=early);
 stream.advance(69251);assert.equal(stream.snapshot().checked,69252);assert.equal(stream.snapshot().records.length,62);
 stream.advance(-1);assert.equal(stream.snapshot().checked,0);assert.equal(stream.snapshot().records.length,0);
});
