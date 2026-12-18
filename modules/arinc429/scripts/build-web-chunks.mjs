// Splits the NASA CSV (294 MB, over GitHub's 100 MB limit) into gzip chunks for static hosting.
// Chunks cut at row_index checkpoints, so every chunk starts on a row boundary. No row is dropped or changed:
// the build refuses to write unless the source matches DATASET_MANIFEST's SHA-256, and records each chunk's SHA-256.
// Usage: node modules/arinc429/scripts/build-web-chunks.mjs
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {join} from 'node:path';
import {root,file,index,manifest,icd,faultScenarios,faultCsvHash} from '../dataset.mjs';
import {buildMeta} from '../src/dataset-core.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const POINTS_PER_CHUNK=54; // 3,468 checkpoints -> 65 chunks of ~4.6 MB raw, ~0.55 MB gzip
const csv=await readFile(file);
const csvHash=sha(csv);
if(csvHash!==manifest.output_csv_sha256)throw Error('SOURCE_CSV_HASH_MISMATCH');
const out=join(root,'data','web');
await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
const starts=[0,...index.points.filter((_,i)=>i>0&&i%POINTS_PER_CHUNK===0).map(p=>p[1])];
const chunks=[];
for(let i=0;i<starts.length;i++){
 const start=starts[i],end=starts[i+1]??csv.length,bytes=csv.subarray(start,end),name=`nasa-${String(i).padStart(3,'0')}.csv.gz`;
 await writeFile(join(out,name),gzipSync(bytes,{level:9}));
 chunks.push({file:name,start,end,sha256:sha(bytes)});
}
const sourceZipHash=sha(await readFile(join(root,'data',manifest.source_zip_name)));
if(sourceZipHash!==manifest.source_zip_sha256)throw Error('SOURCE_ZIP_HASH_MISMATCH');
const meta=buildMeta({manifest,index,icd,faultScenarios,csvHash,sourceZipHash,faultCsvHash});
await writeFile(join(out,'chunks.json'),JSON.stringify({source:'NASA_ARINC429_FULL_ICD_ENRICHED.csv',bytes:csv.length,sha256:csvHash,chunks,meta}));
console.log(`${chunks.length} chunks, source ${csv.length} bytes, sha256 ${csvHash}`);
