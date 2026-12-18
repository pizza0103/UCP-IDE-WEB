import test from 'node:test';
import assert from 'node:assert/strict';
import {validateManualInput,wirePresentation} from '../ui/can-lab.js';
import {createFrame,observeAck} from '../can/frame.js';
import {CanBusEmulator} from '../can/bus.js';
import {busMarkup,waveformMarkup} from '../ui/can-lab.js';
import {injectPendingUartFault} from '../ui/can-lab.js';
import {FlightUartOnly} from '../core/flight-uart-only.js';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {readFileSync} from 'node:fs';
const uartRows=parseFlightCSV(readFileSync(new URL('../../verification/fixtures/flight_3min.csv',import.meta.url),'utf8')).slice(0,2);
test('UART UI one-shot faults alter actual pending bits and produce receiver DROP',()=>{
 for(const fault of ['START','STOP','XOR']){const engine=new FlightUartOnly(uartRows);engine.next();injectPendingUartFault(engine,'GPS',fault);engine.flush();assert.equal(engine.channels.GPS.dropped,1,fault);assert.equal(engine.signals[64],undefined,fault);assert.ok(engine.trace.some(e=>e.stage==='UART_FAULT_INJECTED'&&e.fault===fault));assert.ok(engine.trace.some(e=>e.stage==='UART_RX'&&e.type==='GPS'&&e.outcome==='DROP'&&e.reason===(fault==='XOR'?'UART_CHECKSUM':'UART_FRAMING')));}
});
test('CAN TX validates explicit DLC, full byte HEX, standard ID and bitrate',()=>{
 assert.deepEqual(validateManualInput('0x123','4','01 02 03 04','500000').bytes,[1,2,3,4]);
 for(const input of [['0x800','0','','500000'],['1','2','01','500000'],['1','1','F','500000'],['1','0','','0'],['1','9','','500000']])assert.throws(()=>validateManualInput(...input));
});
test('selected error is linked to actual observed fault bit and failed RX',()=>{
 const bus=new CanBusEmulator();bus.registerNode('A');bus.registerNode('RX');
 const result=bus.transmit({nodeId:'A',frame:createFrame(0x123,[0,0,0])},{fault:'CRC_ERROR'});
 const entry={...result,id:result.id,bytes:result.frame.data,source:'A',timeUs:result.startUs,crc:result.frame.crc,delivered:result.ok&&result.accepted};
 const html=busMarkup([entry],{bus,selected:0});
 assert.match(html,/CRC_ERROR/);assert.match(html,new RegExp(`data-error-bit="${result.errors[0].bitIndex}"`));
 assert.match(html,/0 RX accepted/);assert.match(waveformMarkup(entry,result.errors[0].bitIndex),/is-error/);
});
test('UART-only empty view explicitly reports no CAN activity',()=>{
 const html=busMarkup([],{route:'FLIGHT_UART'});assert.match(html,/CAN frame=0/);assert.match(html,/현재 FLIGHT_UART 세션은 CAN 버스를 사용하지 않습니다/);
});
test('arbitration event offers bit navigation with its node and cause',()=>{
 const html=busMarkup([],{bus:{events:[{type:'ARBITRATION_LOST',nodeId:'B',bitIndex:3,field:'ID',timeUs:6}]}});
 assert.match(html,/data-event-bit="3"/);assert.match(html,/ARBITRATION_LOST/);assert.match(html,/B/);
});
test('wave presentation uses selected observed wire, separate TX ACK and actual bitrate',()=>{
 const tx=createFrame(0x123,[1,2]);const frame=observeAck(tx,{ok:true,acked:true});
 const p=wirePresentation({frame,bits:frame.bits,bitrate:250000});
 assert.equal(p.bitUs,4);assert.equal(p.bits.find(b=>b.field==='ACK').bit,0);assert.equal(p.txAck,1);
 assert.equal(p.bits.length,frame.wire.length);assert.equal(tx.wire.find(b=>b.field==='ACK').bit,1);
});
