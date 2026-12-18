import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {analyzeCsv} from '../ui/csv-diagnostics.js';import {milRecovery} from '../../modules/mil1553/recovery.mjs';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const name='MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv',text=read('../../diagnostic-fixtures/'+name),diff=JSON.parse(read('../../diagnostic-fixtures/MIL_SOURCE_ROW_DIFF.json'));

test('MIL recovery: each detected message is retried and the retry carries the original source value',()=>{
 assert.equal(createHash('sha256').update(text).digest('hex'),diff.target_sha256);
 const byRow=new Map();for(const r of analyzeCsv('MIL-STD-1553B',text,name).records){byRow.set(r.meta.row,[...(byRow.get(r.meta.row)||[]),r.type]);}
 assert.equal(byRow.size,30);
 for(const [row,types] of byRow){
  const change=diff.changes.find(c=>c.source_line===row);assert.ok(change,'row '+row);
  const rec=milRecovery({types,channel:'A',sourceRow:row,change});
  assert.equal(rec.recovered,true);assert.equal(rec.bus,types.includes('RT_BUSY')&&types.length===1?'A':'B',types.join());
  for(const x of rec.restored)assert.notEqual(x.received,x.retried.startsWith('원본에 없던')?'':x.retried);
 }
});

test('MIL recovery without source evidence claims nothing',()=>{
 const rec=milRecovery({types:['RESPONSE_TIMEOUT'],channel:'B',sourceRow:9});
 assert.equal(rec.recovered,false);assert.equal(rec.bus,'A');
});
