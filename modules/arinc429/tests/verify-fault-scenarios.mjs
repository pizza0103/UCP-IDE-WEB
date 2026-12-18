/** Check ALL 3,550 injected scenarios against the independent decoder. */
import {createReadStream} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCsvRecord,toObject} from '../src/csv.mjs';
import {buildIcdIndex,verifyNasaRow} from '../src/nasa429.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const faultMap=JSON.parse(await readFile(join(root,'data','faults.json')));
const expected={PARITY_BIT_FLIP:'PARITY_ERROR',SSM_FAILURE_WARNING:'SSM_FAILURE_WARNING',SSM_NO_COMPUTED_DATA:'SSM_NO_COMPUTED_DATA',REFERENCE_TAMPER:'REFERENCE_MISMATCH',LABEL_BIT_FLIP:'PARITY_ERROR',CH10_FORMAT_FLAG:'CH10_FORMAT_ERROR'};
const icd=buildIcdIndex(JSON.parse(await readFile(join(root,'data','icd.json'))).entries);
const lines=createInterface({input:createReadStream(join(root,'data','NASA_ARINC429_FULL_ICD_ENRICHED.csv')),crlfDelay:Infinity});
let columns=null,checked=0,matched=0,missed=0,originalRejected=0;
const mismatchExamples=[];
for await(const line of lines){
 if(!columns){columns=parseCsvRecord(line.replace(/^\uFEFF/,''));continue;}
 if(!line.trim())continue;
 const row=toObject(columns,parseCsvRecord(line));
 const scenario=faultMap[row.record_index];if(!scenario)continue;
 checked++;
 const original=verifyNasaRow(row,icd);
 if(!original.accepted){originalRejected++;continue;}
 const modified={...row,...scenario.overrides};
 const output=verifyNasaRow(modified,icd);
 if(!output.accepted && output.status===expected[scenario.scenario])matched++;
 else {missed++;if(mismatchExamples.length<10)mismatchExamples.push({record:row.record_index,scenario:scenario.scenario,expected:expected[scenario.scenario],actual:output.status});}
}
const report={scenariosTotal:Object.keys(faultMap).length,checked,matched,missed,originalRejected,mismatchExamples,note:'Synthetic fault scenario detection consistency, NOT aircraft fault cause identification.'};
await mkdir(join(root,'docs'),{recursive:true});await writeFile(join(root,'docs','FAULT_SCENARIO_VERIFICATION.json'),JSON.stringify(report,null,2));
console.log(report);
if(checked!==Object.keys(faultMap).length||matched!==checked||originalRejected)process.exitCode=1;
