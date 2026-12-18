import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCsvReplaySession} from '../ui/csv-diagnostics.js';
import {uartInspector,canInspector} from '../ui/record-inspector.js';

const fixtures=new URL('../../diagnostic-fixtures/',import.meta.url);
function data(protocol,file){
 const s=createCsvReplaySession(protocol,readFileSync(new URL(file,fixtures),'utf8'),file);
 s.advance(s.rows.length-1);return s;
}
const uart=data('RS-232','RS232_AIS_ERROR_MIX.csv');
const can=data('CAN','CAN_FLIGHT_ERROR_MIX.csv');
function errorHtml(s,protocol,type){
 const snap=s.snapshot(),event=snap.records.find(r=>r.type===type);assert.ok(event,`${type} absent`);
 const index=s.parsed.rowNumbers.indexOf(event.meta.row);assert.ok(index>=0);
 const faults=snap.records.filter(r=>r.meta.row===event.meta.row);
 const h=protocol==='CAN'?canInspector(s.rows[index],faults,[],{index,line:event.meta.row}):uartInspector(s.rows[index],s.rows[index-1],faults,[],{index,line:event.meta.row});
 return {h,event,index};
}

test('UART checksum mismatch: shows distinct recorded and computed 8-bit values and XOR bit difference',()=>{
 const {h}=errorHtml(uart,'RS-232','CHECKSUM_ERROR');
 assert.match(h,/① 검사 판정 및 계산 근거/);
 assert.match(h,/기록된 체크섬/);assert.match(h,/계산한 체크섬/);
 assert.match(h,/0b00011111/);assert.match(h,/0b00011110/);
 assert.match(h,/다른 비트/);assert.match(h,/DETECTED/);
 assert.ok(h.indexOf('CHECKSUM_ERROR')<h.indexOf('AIS 문장')); // error explanation above long word analysis
});
test('UART checksum and other injected types remain source-derived, explain sequence and framing provenance',()=>{
 const seq=errorHtml(uart,'RS-232','SEQUENCE_GAP').h;
 assert.match(seq,/기대 순번/);assert.match(seq,/관측 순번/);
 assert.match(errorHtml(uart,'RS-232','FRAMING_ERROR').h,/CSV 보고/);
 assert.match(errorHtml(uart,'RS-232','VALUE_OUT_OF_RANGE').h,/범위 이탈/);
 assert.match(errorHtml(uart,'RS-232','SENTENCE_FORMAT_ERROR').h,/문장 구조 오류/);
});
test('CAN application checksum: expected vs captured FLT_PWR XOR byte in binary, no wire CRC inference',()=>{
 const {h}=errorHtml(can,'CAN','CHECKSUM_ERROR');
 assert.match(h,/기대 체크섬/);assert.match(h,/기록된 체크섬/);
 assert.ok(h.includes('기대 체크섬</span><code class="">0b10010001'));assert.ok(h.includes('기록된 체크섬</span><code class="csv-inspect-error">0b10010000'));
 assert.match(h,/애플리케이션/);assert.match(h,/물리층 미검증|물리 CAN CRC|CRC-15/);
 assert.ok(h.indexOf('CHECKSUM_ERROR')<h.indexOf('표준 프레임 필드'));
});
test('CAN counter: expected vs observed 4-bit FLT_PWR counter, byte 6 bit3-0 field mapping',()=>{
 const {h}=errorHtml(can,'CAN','COUNTER_SEQUENCE_ERROR');
 assert.match(h,/바이트 6 bit3~bit0/);assert.match(h,/기대 카운터/);assert.match(h,/관측 카운터/);
 assert.match(h,/0b1100/);assert.match(h,/0b0001/);
});
test('CAN other errors show measurements and thresholds, not made-up wire evidence',()=>{
 assert.match(errorHtml(can,'CAN','CAN_ID_INVALID').h,/11비트 허용 범위/);
 assert.match(errorHtml(can,'CAN','DLC_MISMATCH').h,/DATA 실제 바이트 수/);
 assert.match(errorHtml(can,'CAN','TIMING_GAP').h,/기록된 시간 간격/);
});
test('read-only evidence view does not affect scanner counts or playback index',()=>{
 let oldU=uart.cursor,oldC=can.cursor;
 for(const type of new Set(uart.snapshot().records.map(r=>r.type)))errorHtml(uart,'RS-232',type);
 for(const type of new Set(can.snapshot().records.map(r=>r.type)))errorHtml(can,'CAN',type);
 assert.equal(uart.cursor,oldU);assert.equal(can.cursor,oldC);
 assert.equal(uart.snapshot().records.length,40);assert.equal(can.snapshot().records.length,62);
});
