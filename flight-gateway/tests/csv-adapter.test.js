import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {detectCsvProtocol,adaptCsv} from '../data/csv-adapter.js';
import {analyzeCsv} from '../ui/csv-diagnostics.js';
import {parseCsv as parseMil} from '../../modules/mil1553/dataset-core.mjs';
import {decode429} from '../../modules/arinc429/src/nasa429.mjs';
const read=f=>fs.readFileSync(new URL('../../diagnostic-fixtures/'+f,import.meta.url),'utf8');
const types=r=>r.records.map(x=>x.type).sort();

test('project CSVs are recognised by their own columns and passed through byte-for-byte',()=>{
 for(const [p,f] of [['RS-232','RS232_AIS_ERROR_MIX.csv'],['CAN','CAN_FLIGHT_ERROR_MIX.csv'],['MIL-STD-1553B','MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv']]){
  const text=read(f);assert.equal(detectCsvProtocol(text).protocol,p);
  const a=adaptCsv(text,p);assert.equal(a.changed,false);assert.equal(a.text,text);
 }
});
test('external layouts are detected for the right protocol',()=>{
 const expect={'CAN_SAVVYCAN_ECU_LOG.csv':'CAN','CAN_CANDUMP_vcan.log':'CAN','CAN_HEADERLESS_ECU.csv':'CAN','RS232_NMEA_GPS_LOG.csv':'RS-232',
  'ARINC429_FIELD_MONITOR_LOG.csv':'ARINC 429','ARINC429_RAW_WORD_LOG.csv':'ARINC 429','MIL1553_BUS_MONITOR_LOG.csv':'MIL-STD-1553B'};
 for(const [f,p] of Object.entries(expect))assert.equal(detectCsvProtocol(read('external/'+f))?.protocol,p,f);
 assert.equal(detectCsvProtocol(read('external/NON_PROTOCOL_WEATHER.csv')),null,'a weather table is not guessed as a bus log');
});
test('every error written into the external files is found by the same receiver checks',()=>{
 assert.deepEqual(types(analyzeCsv('RS-232',read('external/RS232_NMEA_GPS_LOG.csv'))),['CHECKSUM_ERROR','SENTENCE_FORMAT_ERROR']);
 assert.deepEqual(types(analyzeCsv('CAN',read('external/CAN_SAVVYCAN_ECU_LOG.csv'))),['CAN_ID_INVALID','DLC_MISMATCH','TIMING_GAP']);
 assert.deepEqual(types(analyzeCsv('CAN',read('external/CAN_CANDUMP_vcan.log'))),[]);
 assert.deepEqual(types(analyzeCsv('MIL-STD-1553B',read('external/MIL1553_BUS_MONITOR_LOG.csv'))),['MESSAGE_LENGTH_MISMATCH','RT_BUSY','RT_MESSAGE_ERROR']);
 assert.equal(parseMil(read('external/MIL1553_BUS_MONITOR_LOG.csv')).length,160);
});
test('29-bit IDs are accepted only when written as extended (8 hex digits)',()=>{
 const r=analyzeCsv('CAN','timestamp,can_id,dlc,data_hex\n0,18FEF100,1,01\n0.1,840,1,01\n');
 assert.deepEqual(types(r),['CAN_ID_INVALID']);assert.equal(r.records[0].meta.row,3);
});
test('unknown column names are resolved automatically; the manual mapping is only a fallback',()=>{
 const text='when,arb,payload\n0.5,123,DEADBEEF\n';
 assert.match(adaptCsv(text,'CAN').text,/,0x123,4,DEADBEEF/); // one row: too short to prove "when" is time
 assert.throws(()=>adaptCsv('a,b\nfoo,bar\n','CAN'),e=>e.code==='CSV_MAPPING_REQUIRED');
 const a=adaptCsv(text,'CAN',{mapping:{timestamp:'when',can_id:'arb',data_hex:'payload'}});
 assert.match(a.text,/^timestamp,can_id,dlc,data_hex.*\n0\.5,0x123,4,DEADBEEF/);
 assert.match(adaptCsv('t,id,data\n1,291,AA\n','CAN',{mapping:{timestamp:'t',can_id:'id',data_hex:'data'},idBase:10}).text,/0x123/);
});
test('ARINC fields are assembled into a 32-bit word with odd parity',()=>{
 const a=adaptCsv('label,sdi,data,ssm\n312,0,0000000111101011000,11\n','ARINC 429');
 const w=decode429(a.text.split('\n')[1].split(',')[5]);
 assert.deepEqual([w.label,w.sdi,w.ssm,w.dataBits,w.oddParity],['312',0,3,0b0000000111101011000,true]);
});
test('real-tool header labels (units, numbers, other languages) are recognised without user input',()=>{
 const expect={'CAN_PCAN_VIEW_TRACE.csv':'CAN','CAN_KVASER_EXPORT.csv':'CAN','CAN_ECU_KOREAN_HEADER.csv':'CAN','ARINC429_ANALYZER_EXPORT.csv':'ARINC 429',
  'MIL1553_MONITOR_EXPORT.csv':'MIL-STD-1553B','RS232_TERMINAL_LOG.csv':'RS-232'};
 for(const [f,p] of Object.entries(expect)){const d=detectCsvProtocol(read('external/'+f));assert.equal(d?.protocol,p,f);assert.deepEqual(d.missing,[],f);}
 assert.equal(detectCsvProtocol(read('external/CAN_ECU_KOREAN_HEADER.csv')).mapping.can_id,'식별자','ID is the hex column left of the payload, not the length column');
 assert.deepEqual(types(analyzeCsv('CAN',read('external/CAN_PCAN_VIEW_TRACE.csv'))),['DLC_MISMATCH']);
 assert.deepEqual(types(analyzeCsv('MIL-STD-1553B',read('external/MIL1553_MONITOR_EXPORT.csv'))),['MESSAGE_LENGTH_MISMATCH','RT_BUSY']);
 assert.deepEqual(types(analyzeCsv('RS-232',read('external/RS232_TERMINAL_LOG.csv'))),['CHECKSUM_ERROR']);
 const arinc=adaptCsv(read('external/ARINC429_ANALYZER_EXPORT.csv'),'ARINC 429').text.trim().split('\n').slice(1).map(l=>decode429(l.split(',')[5]));
 assert.equal(arinc.filter(w=>!w.oddParity).length,1,'the one corrupted parity word is visible to the ARINC receiver');
});
