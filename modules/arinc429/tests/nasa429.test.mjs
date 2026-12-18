import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {reverseByte,decode429,buildIcdIndex,verifyNasaRow} from '../src/nasa429.mjs';
import {parseCsvRecord,toObject} from '../src/csv.mjs';
import {readRows} from '../dataset.mjs';
import {needsFullCsv} from './full-csv.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const icd=buildIcdIndex(JSON.parse(await readFile(join(root,'data','icd.json'),'utf8')).entries);
const preview=(await readFile(join(root,'data','NASA_ARINC429_FIRST_1000_WORDS_PREVIEW.csv'),'utf8')).replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean);
const columns=parseCsvRecord(preview[0]);
const samples=preview.slice(1).map(line=>toObject(columns,parseCsvRecord(line)));

test('ARINC label wire/octet bit reversal: NASA 0x13 -> octal 310, not 023',()=>{
 assert.equal(reverseByte(0x13),0xC8);
 assert.equal(decode429('E75E0113').label,'310');
 assert.equal(decode429('61B58042').label,'102');
});
test('all 1000 NASA preview words decode, parity and ICD reference match',()=>{
 assert.equal(samples.length,1000);
 for(const row of samples){
  const d=verifyNasaRow(row,icd);
  assert.equal(d.status,'ACCEPT',`${row.record_index} / ${row.raw_hex} / ${d.status} / ${d.details}`);
 }
});
test('publisher selected altitude example 61B58042 -> 7000 ft from raw bits',()=>{
 const row=samples.find(r=>r.raw_hex==='61B58042');
 const d=verifyNasaRow(row,icd);
 assert.equal(d.definition.name,'Selected Altitude');assert.equal(d.reading.signed,7000);
 assert.equal(d.reading.value,7000);assert.equal(d.reference,7000);
});
test('present latitude from IRS octal 310 has independent engineering value',()=>{
 const row=samples.find(r=>r.raw_hex==='63FD5213');
 const d=verifyNasaRow(row,icd);
 assert.equal(d.definition.name,'Present Position Latitude');
 assert.ok(Math.abs(d.reading.value-44.882141738)<1e-10);
});
test('single-bit source data alteration blocked by parity',()=>{
 const row=samples[0];const raw=decode429(row.raw_hex).raw;
 const forged={...row,raw_hex:((raw^1)>>>0).toString(16).padStart(8,'0')};
 assert.equal(verifyNasaRow(forged,icd).status,'PARITY_ERROR');
});
test('even-bit corruption is not necessarily detected by parity, but reference check rejects',()=>{
 const row=samples[3];const raw=decode429(row.raw_hex).raw;
 const forged={...row,raw_hex:((raw^((1<<12)|(1<<13)))>>>0).toString(16).padStart(8,'0')};
 assert.equal(decode429(forged.raw_hex).oddParity,true);
 assert.match(verifyNasaRow(forged,icd).status,/MISMATCH/);
});
test('manipulated reference is rejected without using it as decoded output',()=>{
 const row=samples[3];const forged={...row,engineering_value:'999999'};
 assert.equal(verifyNasaRow(forged,icd).status,'REFERENCE_MISMATCH');
});
test('SSM is validated separately with valid odd parity',()=>{
 const row=samples[3];let raw=decode429(row.raw_hex).raw;
 raw=(raw&~(3<<29))>>>0;
 // Recalculate only parity, as explicit synthetic test; NOT part of NASA source.
 const lower=raw&0x7fffffff;let ones=0;for(let i=0;i<31;i++)ones+=(lower>>>i)&1;
 const changed=(lower | ((ones%2===0?1:0)<<31))>>>0;
 const forged={...row,raw_hex:changed.toString(16).padStart(8,'0'),ssm_bits:'00',parity_bit:(changed>>>31)&1};
 assert.equal(verifyNasaRow(forged,icd).status,'SSM_FAILURE_WARNING');
});
test('ICD bus context, SDI identity and raw-field metadata are checked',()=>{
 const row=samples[0];
 assert.equal(verifyNasaRow({...row,bus_index_0based:'9'},icd).status,'UNMAPPED_ICD');
 assert.equal(verifyNasaRow({...row,sdi:'0'},icd).status,'FIELD_REFERENCE_MISMATCH');
 assert.equal(verifyNasaRow({...row,parameter_name:'fake parameter'},icd).status,'ICD_REFERENCE_MISMATCH');
});
test('quoted parameter names containing commas remain a single CSV field',()=>{
 const raw='1,"Static Pressure, Corrected (In.Hg.)",E75E0113';
 assert.deepEqual(parseCsvRecord(raw),['1','Static Pressure, Corrected (In.Hg.)','E75E0113']);
});
test('on-disk full dataset paging matches first and selected later preview rows',{skip:needsFullCsv},async()=>{
 const first=await readRows(0,3);assert.equal(first.rows.length,3);
 assert.equal(first.rows[0].raw_hex,samples[0].raw_hex);
 const later=await readRows(511,5);assert.equal(later.rows[0].raw_hex,samples[511].raw_hex);
 assert.equal(later.rows[4].raw_hex,samples[515].raw_hex);
 const far=await readRows(100000,2);assert.equal(far.rows[0].record_index,'100001');
 assert.equal(verifyNasaRow(far.rows[0],icd).status,'ACCEPT');
});
