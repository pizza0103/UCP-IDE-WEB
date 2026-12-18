import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {analyzeCsv} from '../ui/csv-diagnostics.js';import {sourceFrames} from '../../diagnostic-fixtures/build-can-fixture.mjs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const name='CAN_FLIGHT_ERROR_MIX.csv',text=read('diagnostic-fixtures/'+name),changes=JSON.parse(read('diagnostic-fixtures/CAN_FLIGHT_CHANGES.json'));
const rows=text.replace(/^﻿/,'').trim().split(/\r?\n/).slice(1).map(l=>l.split(','));
const sha=s=>createHash('sha256').update(s).digest('hex');

test('CAN CSV: hashes match, and every row not in the change list is the source flight log frame unchanged',()=>{
 assert.equal(sha(read('verification/fixtures/flight_can.log')),changes.source_sha256);
 assert.equal(sha(text),changes.output_sha256);
 assert.equal(JSON.parse(read('diagnostic-fixtures/FIXTURE_MANIFEST.json')).files.find(f=>f.filename===name).sha256,changes.output_sha256);
 const source=sourceFrames(),changed=new Set(changes.inserted.map(c=>c.source_line)),removed=new Set(changes.inserted.flatMap(c=>c.after.removed_source_lines||[]));
 assert.equal(rows.length,source.length-removed.size);
 for(const l of rows){const f=source[Number(l[6])-1];if(changed.has(f.sourceLine))continue;assert.deepEqual([l[0],l[1],Number(l[2]),l[3]],[f.time,f.can,f.dlc,f.data]);}
 const kinds=rows.reduce((a,l)=>(a[l[7]]=(a[l[7]]||0)+1,a),{});for(const k of ['CHECKSUM','COUNTER','DLC','ID','TIMING'])assert.equal(kinds[k],8);
});

test('CAN CSV: every inserted error is detected without the answer column; the only other findings are source gaps and counter follow-ons',()=>{
 const blind=text.replace(/,(CHECKSUM|COUNTER|DLC|ID|TIMING|NONE)(?=\r?\n)/g,',?');
 const a=analyzeCsv('CAN',blind,name),hit=new Set(a.records.map(r=>r.meta.row));
 rows.forEach((l,i)=>{if(l[7]!=='NONE')assert.ok(hit.has(i+2),'missed '+l.join(','));});
 assert.equal(a.unverified,0);
 const extra=a.records.filter(r=>rows[r.meta.row-2][7]==='NONE');
 for(const r of extra.filter(r=>r.type==='COUNTER_SEQUENCE_ERROR'))assert.equal(rows.slice(0,r.meta.row-2).findLast(l=>l[1]==='050')[7],'COUNTER');
 assert.deepEqual([...new Set(extra.map(r=>r.type))].sort(),['COUNTER_SEQUENCE_ERROR','TIMING_GAP']);
 assert.equal(extra.filter(r=>r.type==='TIMING_GAP').length,7);// recording gaps already in flight_can.log
});
