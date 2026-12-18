import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';import {join} from 'node:path';import {gunzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
import {root,manifest,index,readRows,nearestSecond} from '../dataset.mjs';
import {readParameterSeries} from '../series.mjs';
import {arincGet,setLoader} from '../src/static-dataset.mjs';
import {needsFullCsv} from './full-csv.mjs';
const data=join(root,'data');
setLoader(rel=>readFile(join(data,rel)));
const web=JSON.parse(await readFile(join(data,'web','chunks.json'),'utf8'));

test('web gzip chunks reassemble byte-for-byte into the manifest NASA CSV (no row dropped or changed)',async()=>{
 const h=createHash('sha256');let bytes=0,expectedStart=0;
 for(const c of web.chunks){assert.equal(c.start,expectedStart,'contiguous');const raw=gunzipSync(await readFile(join(data,'web',c.file)));assert.equal(raw.length,c.end-c.start);h.update(raw);bytes+=raw.length;expectedStart=c.end;}
 assert.equal(bytes,web.bytes);assert.equal(h.digest('hex'),manifest.output_csv_sha256);
 assert.equal(web.meta.rows,manifest.output_csv_rows);assert.equal(web.meta.rows,1775232);
});

test('browser data source pages the same rows as the Node server, including across chunk boundaries and the last row',{skip:needsFullCsv},async()=>{
 const chunkRows=54*512;
 for(const [from,count] of [[0,512],[chunkRows-7,20],[chunkRows*3+100,1500],[index.total_rows-5,512]]){
  assert.deepEqual(await arincGet(`/api/arinc429/rows?from=${from}&count=${count}`),await readRows(from,count),`rows ${from}+${count}`);
 }
 const last=await arincGet(`/api/arinc429/rows?from=${index.total_rows-1}&count=1`);assert.equal(last.end,true);assert.equal(Number(last.rows[0].record_index),index.total_rows);
 await assert.rejects(arincGet('/api/arinc429/rows?from=-1&count=5'),/INVALID_PAGE_ARGUMENTS/);
});

test('browser seek and series match the Node server',{skip:needsFullCsv},async()=>{
 const pt=nearestSecond(3210.5);assert.deepEqual(await arincGet('/api/arinc429/seek?seconds=3210.5'),{from:pt[0],checkpointSecond:pt[2],requestedSecond:3210.5});
 const icd=await arincGet('/api/arinc429/icd'),d=icd.entries.find(e=>e.encoding==='BNR')??icd.entries[0];
 const q={bus:d.bus,label:d.label,parameter:d.name,from:100,to:160,limit:200};
 assert.deepEqual(await arincGet('/api/arinc429/series?'+new URLSearchParams(q)),await readParameterSeries(q));
});

test('a corrupted chunk is refused, never replayed',async()=>{
 setLoader(async rel=>{const b=await readFile(join(data,rel));if(rel.endsWith('nasa-000.csv.gz')){const raw=gunzipSync(b);raw[1000]^=1;return raw;}return b;});
 try{await assert.rejects(arincGet('/api/arinc429/rows?from=0&count=5'),/ARINC_CHUNK_HASH_MISMATCH/);}finally{setLoader(rel=>readFile(join(data,rel)));}
});
