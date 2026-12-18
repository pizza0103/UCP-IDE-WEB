/** Read-only streaming derivation of the NASA ARINC-429 BNR sidecar CSV.
 * The publisher-derived primary CSV is NEVER modified. The output is a
 * separate join-by-record_index artifact, not a new receive data authority.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {decode429,readIcdBnr,getIcd,buildIcdIndex} from '../src/nasa429.mjs';
import {parseCsvRecord,toObject} from '../src/csv.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const base=path.resolve(here,'..');
const dataDir=path.join(base,'data');
const input=path.join(dataDir,'NASA_ARINC429_FULL_ICD_ENRICHED.csv');
const output=path.join(dataDir,'NASA_ARINC429_BNR_DERIVED.csv');
const outManifest=path.join(dataDir,'NASA_ARINC429_BNR_DERIVED.manifest.json');
const tmp=output+'.'+randomBytes(5).toString('hex')+'.tmp';
const tmpManifest=outManifest+'.'+randomBytes(5).toString('hex')+'.tmp';
const required=['record_index','raw_hex','bus_index_0based','label_octal','sdi','ssm_bits','engineering_value','data_field_signed_integer'];
const csvEscape=v=>'"'+String(v??'').replaceAll('"','""')+'"';
const verifyHash=async p=>{const hash=createHash('sha256');for await(const chunk of fs.createReadStream(p))hash.update(chunk);return hash.digest('hex');};
let writer,rows=0,unmapped=0,nonNormal=0,mismatches=0,ready=false,writeFailure=null;
try {
 if(await exists(output)||await exists(outManifest))throw Error('OUTPUT_EXISTS_NO_OVERWRITE');
 const manifest=JSON.parse(await fsp.readFile(path.join(dataDir,'DATASET_MANIFEST.json'),'utf8'));
 const index=JSON.parse(await fsp.readFile(path.join(dataDir,'row_index.json'),'utf8'));
 const icd=buildIcdIndex(JSON.parse(await fsp.readFile(path.join(dataDir,'icd.json'),'utf8')).entries);
 const initialStat=await fsp.stat(input);
 if(!initialStat.isFile())throw Error('SOURCE_NOT_FILE');
 const inputHash=await verifyHash(input);
 if(inputHash!==manifest.output_csv_sha256)throw Error('SOURCE_SHA256_MISMATCH');
 if(index.total_rows!==manifest.output_csv_rows)throw Error('SOURCE_COUNT_MANIFEST_MISMATCH');
 writer=fs.createWriteStream(tmp,{encoding:'utf8',flags:'wx'});
 writer.on('error',e=>{writeFailure=e;});
 writer.write('\uFEFFrecord_index,raw_hex,bnr_data_bits,bnr_signed_integer,bnr_engineering_value,bnr_unit,bnr_status\r\n');
 const lines=createInterface({input:fs.createReadStream(input,{encoding:'utf8'}),crlfDelay:Infinity});
 let headers=null;
 for await (const line of lines){
  if(headers===null){
   headers=parseCsvRecord(line.replace(/^\uFEFF/,''));
   if(required.some(h=>!headers.includes(h)))throw Error('SOURCE_COLUMNS_MISSING');
   if(headers.length!==index.columns.length||headers.some((h,i)=>h!==index.columns[i]))throw Error('SOURCE_COLUMNS_INDEX_MISMATCH');
   continue;
  }
  if(!line.trim())continue;
  rows++;
  const row=toObject(headers,parseCsvRecord(line));
  if(Number(row.record_index)!==rows)throw Error('SOURCE_RECORD_INDEX_MISMATCH_AT_'+rows);
  const word=decode429(row.raw_hex);
  const def=getIcd(icd,Number(row.bus_index_0based),word.label,word.sdi);
  let bits='',signed='',value='',unit='',status='OK';
  if(!def){status='UNMAPPED_ICD';unmapped++;}
  else {
   const bnr=readIcdBnr(word.raw,def);
   bits=bnr.bits;signed=bnr.signed;value=String(bnr.value);unit=def.unit;
   if(!word.oddParity || row.ssm_bits!=='11' || Number(row.ch10_format_error)!==0 || Number(row.ch10_parity_error)!==0){status='RX_NOT_ACCEPTABLE';nonNormal++;}
   else if(String(signed)!==String(row.data_field_signed_integer)||Math.abs(Number(row.engineering_value)-bnr.value)>Math.max(1e-8,Math.abs(Number(row.engineering_value))*1e-12)){
    status='REFERENCE_MISMATCH';mismatches++;
   }
  }
  const record=[rows,word.hex,bits,signed,value,unit,status].map(csvEscape).join(',')+'\r\n';
  if(writeFailure)throw writeFailure;
  if(!writer.write(record))await once(writer,'drain');
 }
 if(rows!==index.total_rows)throw Error('SOURCE_ROW_COUNT_MISMATCH_'+rows);
 writer.end();await once(writer,'finish');if(writeFailure)throw writeFailure;writer=null;
 // The source is still immutable at completion. Do not promote an incomplete CSV.
 const finalStat=await fsp.stat(input);
 if(initialStat.size!==finalStat.size||inputHash!==await verifyHash(input))throw Error('SOURCE_CHANGED_DURING_DERIVATION');
 const outputHash=await verifyHash(tmp);
 const provenance={type:'ARINC429_BNR_DERIVED_SIDECAR',sourceFile:path.basename(input),sourceSha256:inputHash,sourceRows:rows,sourceIndex:'record_index (1-based)',algorithm:'raw_hex -> ICD bus/label/SDI -> signed field bits -> coefficient0 + signed * coefficient1',outputSha256:outputHash,unmapped,rxNotAcceptable:nonNormal,referenceMismatch:mismatches,sourceImmutable:true,notAirframeCapture:true};
 await fsp.writeFile(tmpManifest,JSON.stringify(provenance,null,2)+'\n',{flag:'wx'});
 await fsp.rename(tmp,output);
 await fsp.rename(tmpManifest,outManifest);
 ready=true;
 console.log('BNR_DERIVED_CSV_PASS rows='+rows+' sha256='+outputHash+' source_sha256='+inputHash+' reference_mismatch='+mismatches);
 console.log('Created: '+output);
} catch(e){console.error('BNR_DERIVED_CSV_STOPPED '+e.message);process.exitCode=1;}
finally {
 if(writer){writer.destroy();}
 if(!ready){for(const p of [tmp,tmpManifest])try{await fsp.rm(p,{force:true});}catch{}}
}
async function exists(p){try{await fsp.stat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
