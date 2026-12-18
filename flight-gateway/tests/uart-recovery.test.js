import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {parseCSV} from '../data/data-hub.js';import {createCsvReplaySession} from '../ui/csv-diagnostics.js';
import {aisSentence,acceptSentence,rs232Recovery,aisReceive} from '../core/uart-recovery.js';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const sourceText=read('../../verification/fixtures/Denmark_AIS_Routes_2026_10_16_24H.csv'),records=parseCSV(sourceText.replace(/^﻿/,'')).records;
const csv=read('../../diagnostic-fixtures/RS232_AIS_ERROR_MIX.csv'),rows=parseCSV(csv.replace(/^﻿/,''),{delimiter:'auto'}).records;
const changes=JSON.parse(read('../../diagnostic-fixtures/RS232_AIS_CHANGES.json'));
const sha=s=>createHash('sha256').update(s).digest('hex');

test('RS-232 CSV: hashes match and every row not in the change list rebuilds byte-for-byte from its AIS source row',()=>{
 assert.equal(sha(sourceText),changes.source_sha256);assert.equal(sha(csv),changes.output_sha256);
 assert.equal(JSON.parse(read('../../diagnostic-fixtures/FIXTURE_MANIFEST.json')).files.find(f=>f.filename==='RS232_AIS_ERROR_MIX.csv').sha256,changes.output_sha256);
 const changed=new Set(changes.inserted.map(c=>c.seq));
 assert.equal(records.length,43200);assert.equal(rows.length,43192);
 for(const r of rows){if(changed.has(Number(r.seq)))continue;const s=records[Number(r.seq)-1];assert.equal(aisSentence(s),r.sentence,'seq '+r.seq);assert.equal(r.rx_status,'OK');}
 // The sentence fields are the source fields, so the source row is recoverable from any clean sentence.
 assert.deepEqual(acceptSentence(rows[0].sentence).values,records[0]);
 const kinds=rows.reduce((a,r)=>(a[r.synthetic_case]=(a[r.synthetic_case]||0)+1,a),{});
 for(const k of ['CHECKSUM','SENTENCE_FORMAT','OUT_OF_RANGE','SEQUENCE','RECEIVER_FRAMING'])assert.equal(kinds[k],8);
});

test('each detected fault is recovered by NAK or missing-sequence request from the source row, using detections only',()=>{
 const session=createCsvReplaySession('RS-232',csv,'RS232_AIS_ERROR_MIX.csv'),{records:faults}=session.advance(session.rows.length-1);
 assert.equal(faults.length,40);
 const byRow=new Map();for(const f of faults){const i=session.parsed.rowNumbers.indexOf(Number(f.meta.row));assert.ok(i>=0);if(!byRow.has(i))byRow.set(i,[]);byRow.get(i).push(f);}
 assert.equal(byRow.size,40);
 for(const [i,list] of byRow){
  const row=session.rows[i],result=rs232Recovery({row,previous:session.rows[i-1],faults:list,records});
  assert.equal(result.recovered,true,`row ${i}: ${JSON.stringify(result)}`);
  if(result.action==='NAK_RETRANSMIT')assert.deepEqual(result.requested,[Number(row.seq)]);
  else assert.deepEqual(result.requested,[Number(row.seq)-1]);
  for(const r of result.resent)assert.equal(r.sentence,aisSentence(records[r.seq-1]));
 }
});

test('without the sender record nothing is claimed as recovered',()=>{
 const r=rs232Recovery({row:{seq:'7'},previous:{seq:'6'},faults:[{type:'CHECKSUM_ERROR'}],records:[]});
 assert.equal(r.recovered,false);assert.equal(r.resent[0].reason,'SENDER_RECORD_UNAVAILABLE');
});

test('AIS Radar receives every source row: accepted sentences plus re-requested ones, identical to the AIS source',()=>{
 const r=aisReceive(rows,records);
 assert.deepEqual({accepted:r.accepted,resent:r.resent,failed:r.failed},{accepted:43160,resent:40,failed:0});
 assert.equal(r.text,sourceText.replace(/^﻿/,'').replace(/\r\n/g,'\n').replace(/\n?$/,'\n'));
});
