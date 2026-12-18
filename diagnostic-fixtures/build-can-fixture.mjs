// Builds CAN_FLIGHT_ERROR_MIX.csv from verification/fixtures/flight_can.log: the CAN log of the
// ArduPilot flight (flight.tlog) encoded with flight_can.dbc (course mission3 reference output).
// Each candump line becomes one CSV row with the same time, ID and bytes. Then 8 errors of each
// of 5 kinds are inserted at evenly spread positions. Every row not listed in CAN_FLIGHT_CHANGES.json
// is the source frame unchanged. Run: node diagnostic-fixtures/build-can-fixture.mjs
import {readFileSync,writeFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';import {resolve} from 'node:path';

const here=p=>new URL(p,import.meta.url);
export const SOURCE='verification/fixtures/flight_can.log',PROFILE='FLIGHT_CAN_DBC',OUTPUT='CAN_FLIGHT_ERROR_MIX.csv';
const sourceText=readFileSync(here('../'+SOURCE),'utf8');

// candump -L: "(t) iface ID#DATA"
export function sourceFrames(){
 return sourceText.trim().split(/\r?\n/).map((line,i)=>{
  const m=/^\((\d+\.\d+)\) \S+ ([0-9A-F]{3})#([0-9A-F]*)$/.exec(line);if(!m)throw Error('candump line '+(i+1));
  return {time:m[1],can:m[2],data:m[3],dlc:m[3].length/2,sourceLine:i+1};
 });
}

const KINDS=['CHECKSUM','COUNTER','DLC','ID','TIMING'],PER_KIND=8;
const hex=b=>b.map(x=>x.toString(16).toUpperCase().padStart(2,'0')).join(''),bytes=s=>s.match(/../g).map(h=>parseInt(h,16));
function build(){
 const out=sourceFrames().map(f=>({...f,truth:'NONE'})),pwr=out.map((f,i)=>f.can==='050'?i:-1).filter(i=>i>=0);
 const changes=[],drop=new Set();
 // Errors interleaved by kind and spread over the flight; the first and last 5 % stay unchanged.
 for(let k=0;k<KINDS.length*PER_KIND;k++){
  const kind=KINDS[k%KINDS.length],at=0.05+0.9*(k+0.5)/(KINDS.length*PER_KIND);
  const pool=['CHECKSUM','COUNTER','TIMING'].includes(kind)?pwr:out.map((_,i)=>i);
  let j=Math.floor(at*pool.length);const busy=x=>x===undefined||out[x].truth!=='NONE'||drop.has(x);while(busy(pool[j])||busy(pool[j+1])||kind==='TIMING'&&(busy(pool[j-1])||busy(pool[j-2])))j++;
  const i=pool[j],f=out[i],before={can_id:f.can,dlc:f.dlc,data_hex:f.data};
  if(kind==='CHECKSUM'){const b=bytes(f.data);b[7]^=0x01;f.data=hex(b);}
  if(kind==='COUNTER'){const b=bytes(f.data);b[6]=(b[6]&0xF0)|((b[6]+5)&0x0F);b[7]=b.slice(0,7).reduce((x,y)=>x^y,0);f.data=hex(b);}
  if(kind==='DLC')f.dlc=f.dlc-1;
  if(kind==='ID')f.can='8'+f.can.slice(1);
  if(kind==='TIMING')for(const d of [pool[j-1],pool[j-2]])drop.add(d);
  f.truth=kind;
  changes.push({kind,source_line:f.sourceLine,time:f.time,before,after:kind==='TIMING'?{removed_source_lines:[out[pool[j-2]].sourceLine,out[pool[j-1]].sourceLine]}:{can_id:f.can,dlc:f.dlc,data_hex:f.data}});
 }
 const kept=out.filter((_,i)=>!drop.has(i));
 const lines=['timestamp,can_id,dlc,data_hex,checksum_profile,expected_period_ms,source_line,synthetic_case'];
 kept.forEach((f,n)=>{f.csvLine=n+2;lines.push(`${f.time},${f.can},${f.dlc},${f.data},${PROFILE},${f.can==='050'?1000:''},${f.sourceLine},${f.truth}`);});
 for(const c of changes)c.csv_line=kept.find(f=>f.sourceLine===c.source_line).csvLine;
 return {text:'﻿'+lines.join('\r\n')+'\r\n',changes,frames:out.length,kept:kept.length};
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const {text,changes,frames,kept}=build(),sha=s=>createHash('sha256').update(s).digest('hex');
 writeFileSync(here('./'+OUTPUT),text);
 writeFileSync(here('./CAN_FLIGHT_CHANGES.json'),JSON.stringify({source:SOURCE,source_origin:'CAN_PROTOCOL 실습/can_course/mission3/flight_can.log (ArduPilot flight.tlog → flight_10hz.csv → flight_can.dbc)',source_sha256:sha(sourceText),dbc:'verification/fixtures/flight_can.dbc',source_frames:frames,output_rows:kept,output_sha256:sha(text),
  rule:'Rows not listed here equal the source frame (time, ID, bytes). TIMING removes the two previous 0x050 frames. The source itself has 7 recording gaps over 2.5 s on 0x050; they are not inserted errors.',inserted:changes},null,1)+'\n');
 console.log({frames,kept,inserted:changes.length,sha:sha(text)});
}
