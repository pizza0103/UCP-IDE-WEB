import test from 'node:test';
import assert from 'node:assert/strict';
import {MODELS,makeMessage,injectFault,receiveMessage,createWord,encodeStatus,decodeStatus,oddParityBit} from '../core.mjs';
import {analyzeStatusWord,STATUS_FLAGS} from '../status-diagnostics.mjs';
const status=(flags={},rt=5)=>createWord('STATUS',encodeStatus(rt,flags),`RT${rt}`);
const inspect=flags=>analyzeStatusWord(status(flags));

test('STATUS bit map matches MIL-STD-1553B bit positions',()=>{
 assert.deepEqual(STATUS_FLAGS.map(d=>[d.key,d.bit]),[
  ['messageError',10],['instrumentation',9],['serviceRequest',8],['broadcastReceived',4],
  ['busy',3],['subsystemFlag',2],['dynamicBusControl',1],['terminalFlag',0]
 ]);
});
test('Baseline STATUS 0x2800 for RT5 is valid and no flags set',()=>{
 const result=inspect();assert.equal(result.raw,'0x2800');assert.equal(result.rt,5);
 assert.equal(result.wordValid,true);assert.equal(result.operationalAttention,false);
 assert.equal(result.classification,'NORMAL_OR_INFORMATION');
});
for(const [name,mask,classification] of [
 ['messageError',0x0400,'RT_FAULT_REPORTED'],
 ['serviceRequest',0x0100,'RT_SERVICE_REQUEST'],
 ['broadcastReceived',0x0010,'NORMAL_OR_INFORMATION'],
 ['busy',0x0008,'RT_BUSY_REPORTED'],
 ['subsystemFlag',0x0004,'RT_FAULT_REPORTED'],
 ['dynamicBusControl',0x0002,'NORMAL_OR_INFORMATION'],
 ['terminalFlag',0x0001,'RT_FAULT_REPORTED']
])test(`Flag ${name} mask, parity and classification`,()=>{
 const word=status({[name]:true});assert.equal(word.value,0x2800|mask);
 assert.equal(decodeStatus(word.value).flags[name],true);
 const result=analyzeStatusWord(word);assert.equal(result.classification,classification);
 assert.equal(result.wordValid,true);assert.equal(result.protocolWordAccepted,true);
 assert.equal(result.active.length,1);
});
test('Instrumentation bit 9 violates always-zero status requirement',()=>{
 const result=inspect({instrumentation:true});assert.equal(result.wordValid,false);
 assert.ok(result.invalidReasons.includes('STATUS_INSTRUMENTATION'));
 const m=makeMessage(MODELS.BC_TO_RT);
 const observed={words:m.words.map(w=>w.kind==='STATUS'?status({instrumentation:true}):w)};
 assert.ok(receiveMessage(observed).errors.includes('STATUS_INSTRUMENTATION'));
});
test('Reserved bits 7:5 are invalid even with correct odd parity',()=>{
 const raw=0x2800|(0b101<<5);
 const result=analyzeStatusWord({kind:'STATUS',value:raw,parity:oddParityBit(raw),sync:'CMD/STATUS',sender:'RT5'});
 assert.equal(result.reserved,5);assert.equal(result.wordValid,false);
 assert.ok(result.invalidReasons.includes('STATUS_RESERVED'));
});
test('Bad parity is invalid independently from RT flags',()=>{
 const w=status({serviceRequest:true});const bad={...w,parity:w.parity^1};
 const result=analyzeStatusWord(bad);assert.equal(result.parityValid,false);assert.equal(result.wordValid,false);
 assert.equal(result.classification,'INVALID_WORD');
});
test('Wrong sync invalid independent of status bits',()=>{
 const result=analyzeStatusWord({...status({busy:true}),sync:'DATA'});
 assert.equal(result.wordValid,false);assert.ok(result.invalidReasons.includes('STATUS_SYNC_ERROR'));
});
test('Service Request is a valid status indication and not a protocol rejection',()=>{
 const msg=makeMessage(MODELS.BC_TO_RT,{statusFlags:{serviceRequest:true}});
 assert.equal(msg.words[2].value,0x2900);
 const received=receiveMessage(msg);assert.equal(received.verdict,'ACCEPT');assert.deepEqual(received.errors,[]);
 const info=analyzeStatusWord(msg.words[2]);assert.equal(info.operationalAttention,true);
 assert.equal(info.classification,'RT_SERVICE_REQUEST');
});
test('Busy is a correctly encoded status but current model rejects operational readiness',()=>{
 const msg=makeMessage(MODELS.BC_TO_RT,{statusFlags:{busy:true}});
 assert.equal(msg.words[2].value,0x2808);
 assert.equal(analyzeStatusWord(msg.words[2]).wordValid,true);
 assert.ok(receiveMessage(msg).errors.includes('RT_BUSY'));
});
test('Subsystem and terminal flags are distinguished in diagnostic and receiver',()=>{
 for(const [flag,error] of [['subsystemFlag','RT_SUBSYSTEM_FLAG'],['terminalFlag','RT_TERMINAL_FLAG']]){
  const m=makeMessage(MODELS.BC_TO_RT,{statusFlags:{[flag]:true}});
  assert.equal(receiveMessage(m).verdict,'REJECT');
  assert.ok(receiveMessage(m).errors.includes(error));
  assert.equal(analyzeStatusWord(m.words[2]).classification,'RT_FAULT_REPORTED');
 }
});
test('Legacy STATUS_ERROR injection maps to Message Error, not damaged parity',()=>{
 const msg=makeMessage(MODELS.BC_TO_RT);
 const changed=injectFault(msg,'STATUS_ERROR');const st=changed.words.find(w=>w.kind==='STATUS');
 const report=analyzeStatusWord(st);
 assert.equal(report.wordValid,true);
 assert.equal(report.flags.messageError,true);
 assert.ok(receiveMessage(changed).errors.includes('RT_MESSAGE_ERROR'));
});
test('Unicast Mode Synchronize can report synthetic SR status without data',()=>{
 const msg=makeMessage(MODELS.MODE_SYNC,{rt:5,statusFlags:{serviceRequest:true}});
 assert.deepEqual(msg.words.map(w=>w.kind),['COMMAND','STATUS']);
 assert.equal(msg.words[1].value,0x2900);assert.equal(receiveMessage(msg).verdict,'ACCEPT');
});
test('Broadcast Sync and data Broadcast remain strictly STATUS-silent',()=>{
 for(const model of [MODELS.BROADCAST,MODELS.MODE_SYNC]){
  const options=model===MODELS.MODE_SYNC?{broadcast:true}:{data:[0x55aa]};
  const msg=makeMessage(model,options);
  assert.ok(!msg.words.some(w=>w.kind==='STATUS'));
  assert.throws(()=>makeMessage(model,{...options,statusFlags:{busy:true}}),/BROADCAST_HAS_NO_STATUS_WORD/);
 }
});
test('RT-to-BC and RT-to-RT Busy model is not invented without protocol handling',()=>{
 for(const model of [MODELS.RT_TO_BC,MODELS.RT_TO_RT])
  assert.throws(()=>makeMessage(model,{statusFlags:{busy:true}}),/MODELED_RT_STATUS_NOT_SUPPORTED_FOR_MODEL/);
});
test('Invalid synthetic flags rejected rather than silently misencoded',()=>{
 assert.throws(()=>makeMessage(MODELS.BC_TO_RT,{statusFlags:{unlisted:true}}),/INVALID_MODELED_RT_STATUS/);
 assert.throws(()=>makeMessage(MODELS.BC_TO_RT,{statusFlags:{busy:1}}),/INVALID_MODELED_RT_STATUS/);
 assert.throws(()=>makeMessage(MODELS.BC_TO_RT,{statusFlags:null}),/INVALID_MODELED_RT_STATUS/);
});
test('Synthetic service request and status fault must not erase prior BC->RT reference vectors',()=>{
 const normal=makeMessage(MODELS.BC_TO_RT);
 assert.deepEqual(normal.words.map(w=>w.value),[0x2821,0x55aa,0x2800]);
 assert.equal(receiveMessage(normal).verdict,'ACCEPT');
});
test('Analyzer is fail-closed on non-STATUS or invalid values',()=>{
 assert.throws(()=>analyzeStatusWord(null),/STATUS_WORD_REQUIRED/);
 assert.throws(()=>analyzeStatusWord({kind:'COMMAND',value:0x2800,parity:1}),/STATUS_WORD_REQUIRED/);
 assert.throws(()=>analyzeStatusWord({kind:'STATUS',value:65536,parity:1}),/INVALID_STATUS_WORD/);
});
