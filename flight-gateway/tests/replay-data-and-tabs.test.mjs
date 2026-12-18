import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {parseCSV} from '../data/data-hub.js';
import {analyzeCsv} from '../ui/csv-diagnostics.js';
import {csvUartFrame} from '../ui/uart-csv-trace.js';
import {canRawCsvSeries,rs232CsvSeries} from '../../charts/protocols.js';
import {parseCsv as parseMil} from '../../modules/mil1553/dataset-core.mjs';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const base=new URL('../../',import.meta.url);
const file=p=>codeText(fs.readFileSync(new URL(p,base),'utf8'),new URL(p,base));
const sha=b=>createHash('sha256').update(b).digest('hex');
const name='MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv';

test('MIL rebuilt fixture preserves 210 original routing, WC, timestamps, unmodified rows',()=>{
 const original=parseMil(file('modules/mil1553/datasets/benign.csv')).slice(0,210);
 const changed=parseMil(file('diagnostic-fixtures/'+name));
 assert.equal(changed.length,210);
 const header=Object.keys(original[0]);
 const deltas=[];
 for(let i=0;i<210;i++){
  assert.deepEqual(['msgId','timestamp','connType','sa','ssa','da','dsa','wc','modeCode'].map(k=>changed[i][k]),['msgId','timestamp','connType','sa','ssa','da','dsa','wc','modeCode'].map(k=>original[i][k]));
  const delta=header.filter(h=>original[i][h]!==changed[i][h]);
  if(delta.length||changed[i].rxStsParity||changed[i].responseDeadlineUs)deltas.push(i);
  assert.ok(delta.length<=1,'at most one original column modified per row');
  assert.equal(changed[i].synthetic_case,(delta.length||changed[i].rxStsParity||changed[i].responseDeadlineUs)?'INJECTED':'UNCHANGED');
 }
 assert.equal(deltas.length,30);
 assert.deepEqual([...new Set(changed.map(r=>r.connType))].sort(),['BC->RT','RT->BC','RT->RT']);
 assert.ok(new Set(changed.map(r=>r.wc)).size>=5);
});

test('MIL fixture oracle ignored, 30 deterministic events and original source checksum indexed',()=>{
 const text=file('diagnostic-fixtures/'+name), v=analyzeCsv('MIL-STD-1553B',text,name);
 const manifest=JSON.parse(file('diagnostic-fixtures/FIXTURE_MANIFEST.json'));
 const entry=manifest.files.find(r=>r.filename===name);
 assert.equal(sha(text),entry.sha256);
 assert.equal(v.normal,180);assert.equal(v.records.length,30);assert.equal(v.affected,30);
 const types=v.records.reduce((a,r)=>(a[r.type]=(a[r.type]||0)+1,a),{});
 for(const category of ['MESSAGE_LENGTH_MISMATCH','STATUS_FORMAT_ERROR','RT_MESSAGE_ERROR','RT_BUSY','PARITY_ERROR','RESPONSE_TIMEOUT'])assert.equal(types[category],5);
 const noOracle=text.replace(/,(INJECTED|UNCHANGED)(?=,)/g,',REMOVED');
 assert.deepEqual(analyzeCsv('MIL-STD-1553B',noOracle,name).records.map(r=>[r.type,r.meta.row]),v.records.map(r=>[r.type,r.meta.row]));
 const audit=JSON.parse(file('diagnostic-fixtures/MIL_SOURCE_ROW_DIFF.json'));
 assert.equal(audit.original_rows,210);assert.equal(audit.changed_rows,30);
});

test('RS CSV waveform uses captured ASCII byte, LSB-first 8N1, not repeated prefix or synthetic bit capture',()=>{
 const text=file('diagnostic-fixtures/RS232_AIS_ERROR_MIX.csv');
 const rows=parseCSV(text,{delimiter:'auto'}).records;
 const first=csvUartFrame(rows[0].sentence);assert.ok(first);assert.equal(first.intervals.length,17);
 assert.deepEqual(first.intervals.slice(6,16).map(v=>v.bit),[0,...Array.from({length:8},(_,i)=>(first.byteValue>>>i)&1),1]);
 const another=rows.findIndex((r,i)=>i>0&&r.sentence!==rows[i-1].sentence);assert.ok(another>0);
 const second=csvUartFrame(rows[another].sentence,rows[another-1].sentence);
 assert.ok(second.changedCharacters>0);assert.ok(rows[another].sentence.includes(second.selectedChar));
 assert.equal(second.offline,true);assert.equal(second.baud,9600);
});

test('selected RS/CAN CSVs display real source-row graphs without a pre-existing receiver session',()=>{
 for(const [name,fn,signal] of [['RS232_AIS_ERROR_MIX.csv',rs232CsvSeries,'sog'],['CAN_FLIGHT_ERROR_MIX.csv',canRawCsvSeries,'DLC']]){
  const d=parseCSV(file('diagnostic-fixtures/'+name),{delimiter:'auto'}),x=fn(d,signal);
  assert.equal(x.warning,'');assert.ok(x.matched>0);assert.equal(x.series.length,1);
  assert.ok(x.series[0].points.every(p=>Number.isFinite(p.y)&&p.raw&&p.row>=2));
 }
});

test('direct/CSV internal navigation preserves the existing manual editor and committed replay',()=>{
 const text=file('flight-gateway/ui/diagnostic-center.js');
 assert.match(text,/directMode\.dataset\.practiceMode='direct'/); // updated nav
 assert.match(text,/setCsvMode\(p,false\)/);
 assert.match(text,/setCsvMode\(p,true\)/);
 assert.match(text,/savedCanChildren/);
 assert.match(text,/stop\(p\)/);
 const mil=file('modules/mil1553/dataset-ui.mjs');
 assert.match(mil,/showDirect:\(\)=>setView\('direct'\)/);
 assert.match(mil,/showCsv:\(\)=>setView\('csv'\)/);
});
