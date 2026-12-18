import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {analyzeCsv,csvProtocol} from '../ui/csv-diagnostics.js';
import {parseCSV} from '../data/data-hub.js';
import {appSource} from '../../tests/app-source.mjs'; // index.html + the scripts and styles it links
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../diagnostic-fixtures');
const specs=[
 ['RS-232','RS232_AIS_ERROR_MIX.csv',43192,40,['CHECKSUM_ERROR','SENTENCE_FORMAT_ERROR','VALUE_OUT_OF_RANGE','SEQUENCE_GAP','FRAMING_ERROR']],
 ['CAN','CAN_FLIGHT_ERROR_MIX.csv',69252,62,['CHECKSUM_ERROR','COUNTER_SEQUENCE_ERROR','DLC_MISMATCH','CAN_ID_INVALID','TIMING_GAP']],
 ['MIL-STD-1553B','MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv',210,30,['MESSAGE_LENGTH_MISMATCH','STATUS_FORMAT_ERROR','RT_MESSAGE_ERROR','RT_BUSY','PARITY_ERROR','RESPONSE_TIMEOUT']]
];
for(const [protocol,filename,checked,errors,expected] of specs){
 test(`${protocol}: synthetic CSV independently classified and fault categories covered`,()=>{
  const text=fs.readFileSync(path.join(dir,filename),'utf8');const parsed=parseCSV(text,{delimiter:'auto'});
  assert.equal(csvProtocol(parsed),protocol);
  const result=analyzeCsv(protocol,text,filename);
  assert.equal(result.checked,checked);assert.equal(result.records.length,errors);assert.equal(result.parseErrors,0);
  assert.equal(result.normal+result.unverified+new Set(result.records.map(r=>r.meta.row)).size,checked);
  assert.deepEqual(new Set(result.records.map(r=>r.type)),new Set(expected));
  assert.equal(result.synthetic,true);
  assert.ok(result.records.every(r=>r.provenance.startsWith('SYNTHETIC_')&&r.meta.filename===filename));
  const noOracle=text.replace(/,(CHECKSUM|SENTENCE_FORMAT|OUT_OF_RANGE|SEQUENCE|RECEIVER_FRAMING|COUNTER|DLC|ID|TIMING|LENGTH|STATUS_RESERVED|STATUS_MESSAGE|STATUS_BUSY|PARITY|TIMEOUT)(?=\r?$)/gm,',NONE');
  const blind=analyzeCsv(protocol,noOracle,filename);
  assert.deepEqual(blind.records.map(r=>[r.type,r.time,r.raw]),result.records.map(r=>[r.type,r.time,r.raw]));
 });
}
test('CAN: consecutive unchanged FLT_PWR frames from the flight log are normal, not errors',()=>{
 const text='timestamp,can_id,dlc,data_hex,checksum_profile,expected_period_ms\n0.130000,050,8,C4044F00630600EA,FLIGHT_CAN_DBC,1000\n1.150000,050,8,C4044F00630601EB,FLIGHT_CAN_DBC,1000\n';
 const r=analyzeCsv('CAN',text,'actual.csv');assert.equal(r.records.length,0);assert.equal(r.normal,2);
});
test('No false claims about missing physical-layer observations',()=>{
 const u=analyzeCsv('RS-232',fs.readFileSync(path.join(dir,specs[0][1]),'utf8'),'uart.csv');
 assert.ok(!u.records.some(r=>r.type==='BAUD_RATE_ERROR'));
 const c=analyzeCsv('CAN',fs.readFileSync(path.join(dir,specs[1][1]),'utf8'),'can.csv');
 assert.ok(!c.records.some(r=>['CRC_ERROR','ACK_ERROR','STUFF_ERROR'].includes(r.type)));
 const m=analyzeCsv('MIL-STD-1553B',fs.readFileSync(path.join(dir,specs[2][1]),'utf8'),'mil.csv');
 assert.ok(!m.records.some(r=>['MANCHESTER_ERROR','SYNC_ERROR'].includes(r.type)));
});
test('Protocol mismatch rejected rather than silently mis-decoding',()=>{
 const text=fs.readFileSync(path.join(dir,specs[0][1]),'utf8');assert.throws(()=>analyzeCsv('CAN',text),/CSV_PROFILE_MISMATCH/);
});
test('Main navigation has no duplicate global diagnosis tab and keeps Mission Console',()=>{
 const html=appSource;
 assert.doesNotMatch(html,/id="tab-diagnosis"/);assert.match(html,/id="tab-mission"/);assert.match(html,/id="tab-arinc429"/);assert.match(html,/\.attach\('RS-232'\)/);assert.match(html,/\.attach\('CAN'\)/);assert.match(html,/\.attach\('MIL-STD-1553B'\)/);
});
