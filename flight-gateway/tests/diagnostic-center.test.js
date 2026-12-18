import test from 'node:test';
import assert from 'node:assert/strict';
import {DiagnosticRegistry} from '../ui/diagnostic-core.js';

test('CAN: isolate true frame errors without counting arbitration/filter behavior',()=>{
 const a=new DiagnosticRegistry();
 const frames=[
   {id:0x100,attemptId:1,frame:{data:[0x1A]},timeUs:2000,delivered:true,errors:[]},
   {id:0x200,attemptId:2,frame:{data:[0x2B]},timeUs:3000,delivered:false,acked:true,errors:[]},
   {id:0x300,attemptId:3,frame:{data:[0xFF]},timeUs:4000,errors:[{type:'CRC_ERROR',bitIndex:44,field:'CRC',timeUs:4100},{type:'ACK_ERROR',bitIndex:90,field:'ACK',timeUs:4900}]},
 ];
 const p={sessionId:'S1',route:'MANUAL_CAN',frames,events:[{type:'ARBITRATION_LOST',nodeId:'TX_A'},{type:'BUS_OFF',nodeId:'TX_A',timeUs:5000,tec:256}]};
 a.ingestCAN(p);a.ingestCAN(p);
 assert.equal(a.summary('CAN').checked,3);
 assert.equal(a.summary('CAN').total,3);
 assert.deepEqual(a.summary('CAN').byType,{CRC_ERROR:1,ACK_ERROR:1,BUS_OFF:1});
 assert.match(a.getAll('CAN')[0].raw,/0x300 # FF/);
});

test('UART: separate normal frames, receiver DROP, and manual configuration conditions',()=>{
 const a=new DiagnosticRegistry();
 const trace=[{stage:'UART_TX',type:'ATT'},{stage:'UART_RX',type:'ATT',outcome:'ACCEPT',timeUs:1500},{stage:'UART_RX',type:'GPS',outcome:'DROP',reason:'UART_FRAMING',timeUs:2100},{stage:'UART_RX',type:'PWR',outcome:'DROP',reason:'UART_CHECKSUM',timeUs:3000}];
 a.ingestUART({sessionId:'S2',trace});a.ingestUART({sessionId:'S2',trace});
 a.recordRS232({types:['PARITY_ERROR','BAUD_CONFIG_MISMATCH'],raw:'TX 0x55 / RX 0x45'});
 a.recordRS232({types:[]});
 assert.equal(a.summary('RS-232').checked,5);
 assert.equal(a.summary('RS-232').total,4);
 assert.equal(a.summary('RS-232').byType.FRAMING_ERROR,1);
 assert.equal(a.summary('RS-232').byType.CHECKSUM_ERROR,1);
 assert.equal(a.summary('RS-232').byType.BAUD_CONFIG_MISMATCH,1);
});

test('1553B: odd parity and status-word flags require supplied evidence',()=>{
 const a=new DiagnosticRegistry();
 assert.deepEqual(a.recordMIL({word:0x0000,parityBit:1,wordType:'DATA',rtAddress:2}),[]);
 assert.deepEqual(a.recordMIL({word:0x0000,parityBit:0,wordType:'DATA',rtAddress:2}),['PARITY_ERROR']);
 assert.deepEqual(a.recordMIL({word:0x0408,parityBit:1,wordType:'STATUS',rtAddress:6}).sort(),['RT_MESSAGE_ERROR','RT_BUSY'].sort());
 assert.deepEqual(a.recordMIL({word:0x0001,parityBit:0,wordType:'DATA',responseDeadlineUs:100,responseTimeUs:101,manchesterValid:false,expectedSync:'DATA',actualSync:'CS'}).sort(),['SYNC_ERROR','MANCHESTER_ERROR','RESPONSE_TIMEOUT'].sort());
 assert.equal(a.summary('MIL-STD-1553B').checked,4);
 assert.equal(a.summary('MIL-STD-1553B').total,6);
 assert.throws(()=>a.recordMIL({word:0x10000,parityBit:1}),/INVALID_1553_WORD/);
});

test('clearing is explicit and source snapshots do not alter each other',()=>{
 const a=new DiagnosticRegistry();a.ingestCAN({sessionId:'A',frames:[{id:1,errors:[{type:'BIT_ERROR'}]}]});a.ingestCAN({sessionId:'B',frames:[{id:2,errors:[]}]});
 assert.equal(a.summary('CAN').checked,2);a.ingestCAN({sessionId:'A',frames:[]});assert.equal(a.summary('CAN').checked,1);assert.equal(a.summary('CAN').total,0);a.clear();assert.equal(a.summary().checked,0);
});
