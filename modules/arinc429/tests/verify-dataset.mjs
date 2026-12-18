/** Full source CSV independent RX check, 1,775,232 rows. May take a while. */
import {createReadStream} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCsvRecord,toObject} from '../src/csv.mjs';
import {buildIcdIndex,verifyNasaRow} from '../src/nasa429.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const manifest=JSON.parse(await readFile(join(root,'data','DATASET_MANIFEST.json')));
const dictionary=buildIcdIndex(JSON.parse(await readFile(join(root,'data','icd.json'))).entries);
const input=join(root,'data','NASA_ARINC429_FULL_ICD_ENRICHED.csv');
const hash=createHash('sha256');
for await(const chunk of createReadStream(input))hash.update(chunk);
const sha=hash.digest('hex');
if(sha!==manifest.output_csv_sha256)throw new Error('SHA256 mismatch');
const inputStream=createReadStream(input);
const reader=createInterface({input:inputStream,crlfDelay:Infinity});
let headers,records=0,pass=0,fail=0,lastTime=-1;const failures={};
const started=Date.now();
for await(let line of reader){
 if(!headers){headers=parseCsvRecord(line.replace(/^\uFEFF/,''));continue;}
 if(!line.trim())continue;
 const row=toObject(headers,parseCsvRecord(line));
 const t=Number(row.time_seconds_relative);
 if(t<lastTime)throw new Error(`timestamp regressed at row ${records+1}`);
 lastTime=t;records++;
 const r=verifyNasaRow(row,dictionary);
 if(r.accepted)pass++;else {fail++;failures[r.status]=(failures[r.status]??0)+1;}
 if(records%500000===0)console.log(`Checked ${records.toLocaleString()} words…`);
}
const report={dataset_sha256:sha,rows:records,pass,fail,failures,durationSeconds:lastTime,elapsedMs:Date.now()-started,
  scope:'ARINC logical word parity, structural fields, publisher ICD consistency, reference value agreement; NOT independent NASA raw sensor truth, hardware waveform, or FMS certification.'};
await mkdir(join(root,'docs'),{recursive:true});
await writeFile(join(root,'docs','VERIFICATION_LAST_RUN.json'),JSON.stringify(report,null,2));
console.log(report);
if(records!==manifest.output_csv_rows||fail)process.exitCode=1;
