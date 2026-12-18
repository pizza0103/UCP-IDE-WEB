// Builds RS232_AIS_ERROR_MIX.csv from verification/fixtures/Denmark_AIS_Routes_2026_10_16_24H.csv
// (Danish Maritime Authority AIS, aisdk-2026-10-16, 30 ships, 24 h). Each source row becomes one RS-232
// sentence $AIS,<the 15 source fields unchanged>*HH (XOR checksum); seq = source data row number.
// Then 8 errors of each of 5 kinds are inserted at evenly spread positions; every change is listed in
// RS232_AIS_CHANGES.json. Run: node diagnostic-fixtures/build-rs232-fixture.mjs
import {readFileSync,writeFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';
import {AIS_FIELDS,aisSentence} from '../flight-gateway/core/uart-recovery.js';

const here=p=>new URL(p,import.meta.url);
export const SOURCE='verification/fixtures/Denmark_AIS_Routes_2026_10_16_24H.csv',OUTPUT='RS232_AIS_ERROR_MIX.csv';
const sourceText=readFileSync(here('../'+SOURCE),'utf8');

// The source has no quoted fields (no comma, quote, * or $ inside a value); the field count check enforces it.
export function sourceRecords(){
 const [head,...lines]=sourceText.replace(/^﻿/,'').trim().split(/\r?\n/);
 if(head!==AIS_FIELDS.join(','))throw Error('AIS header');
 return lines.map((line,i)=>{const v=line.split(',');if(v.length!==AIS_FIELDS.length||/[*$"]/.test(line))throw Error('AIS line '+(i+2));return Object.fromEntries(AIS_FIELDS.map((k,j)=>[k,v[j]]));});
}
const seconds=t=>{const [h,m,s]=t.slice(11).split(':').map(Number);return h*3600+m*60+s;};

const KINDS=['CHECKSUM','SENTENCE_FORMAT','OUT_OF_RANGE','SEQUENCE','RECEIVER_FRAMING'],PER_KIND=8;
function build(){
 const records=sourceRecords();
 const out=records.map((r,i)=>({time:String(seconds(r.timestamp)),seq:i+1,sentence:aisSentence(r),rx:'OK',truth:'NONE'}));
 const changes=[],drop=new Set();
 for(let k=0;k<KINDS.length*PER_KIND;k++){
  const kind=KINDS[k%KINDS.length];let i=Math.floor((0.05+0.9*(k+0.5)/(KINDS.length*PER_KIND))*out.length);
  while(out[i].truth!=='NONE'||drop.has(i)||out[i-1].truth!=='NONE'||drop.has(i-1)||out[i+1].truth!=='NONE')i++;
  const f=out[i],before={sentence:f.sentence,rx_status:f.rx};let after;
  if(kind==='CHECKSUM'){const c=parseInt(f.sentence.slice(-2),16)^0x01;f.sentence=f.sentence.slice(0,-2)+c.toString(16).toUpperCase().padStart(2,'0');}
  if(kind==='SENTENCE_FORMAT')f.sentence=f.sentence.replace('*',';');
  if(kind==='OUT_OF_RANGE')f.sentence=aisSentence({...records[i],latitude:'9'+records[i].latitude.slice(1)});// one digit corrupted, checksum recomputed
  if(kind==='SEQUENCE'){drop.add(i-1);after={removed_seq:out[i-1].seq,removed_source_line:out[i-1].seq+1};}
  if(kind==='RECEIVER_FRAMING')f.rx='FRAMING_ERROR';
  f.truth=kind;
  changes.push({kind,seq:f.seq,source_line:f.seq+1,before,after:after??{sentence:f.sentence,rx_status:f.rx}});
 }
 const kept=out.filter((_,i)=>!drop.has(i));
 const lines=['timestamp,seq,sentence,rx_status,synthetic_case'];
 kept.forEach((f,n)=>{f.csvLine=n+2;lines.push(`${f.time},${f.seq},"${f.sentence}",${f.rx},${f.truth}`);});
 for(const c of changes)c.csv_line=kept.find(f=>f.seq===c.seq).csvLine;
 return {text:'﻿'+lines.join('\r\n')+'\r\n',changes,rows:out.length,kept:kept.length};
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const {text,changes,rows,kept}=build(),sha=s=>createHash('sha256').update(s).digest('hex');
 writeFileSync(here('./'+OUTPUT),text);
 writeFileSync(here('./RS232_AIS_CHANGES.json'),JSON.stringify({source:SOURCE,source_origin:'Danish Maritime Authority AIS (aisdk-2026-10-16), 30 ships, 24 h, extracted by extract_denmark_ais.py',source_sha256:sha(sourceText),source_rows:rows,output_rows:kept,output_sha256:sha(text),
  conversion:'timestamp = seconds since 2026-10-16 00:00:00; seq = source data row number; sentence = $AIS,<15 source fields unchanged>*XOR',
  rule:'Rows not listed here rebuild exactly from the source row. SEQUENCE removes the previous sentence; RECEIVER_FRAMING changes rx_status only.',inserted:changes},null,1)+'\n');
 console.log({rows,kept,inserted:changes.length,sha:sha(text)});
}
