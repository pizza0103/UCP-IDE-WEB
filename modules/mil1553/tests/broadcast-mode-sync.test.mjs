/** Regression coverage for MIL-STD-1553B Table I mode code 00001.
 * Software message semantics only; neither RT internal latch nor physical bus
 * voltage, inter-message gap, turnaround time or cable are validated here.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODELS, createWord, encodeCommand, decodeCommand, checkOddParity, oddParityBit,
  makeMessage, injectFault, receiveMessage, encodeStatus
} from '../core.mjs';
import {compareMessageFlow} from '../message-flow.mjs';
import {encodeManchesterWord, decodeManchesterWord} from '../waveform.mjs';

const cmd=(rt,tr,sa,code)=>createWord('COMMAND',encodeCommand({rt,tr,sa,count:code}),'BC');
const rx=(...words)=>receiveMessage({words});

test('Broadcast Synchronize generates COMMAND 0xFC01 only, without DATA or STATUS',()=>{
 const msg=makeMessage(MODELS.MODE_SYNC,{rt:5,broadcast:true});
 assert.deepEqual(msg.words.map(w=>w.kind),['COMMAND']);
 assert.equal(msg.words[0].value,0xFC01);
 assert.equal(msg.words[0].sender,'BC');
 assert.equal(msg.words[0].parity,0);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
});

test('Default unicast Synchronize remains COMMAND 0x2C01 + RT5 STATUS 0x2800',()=>{
 const msg=makeMessage(MODELS.MODE_SYNC,{rt:5});
 assert.deepEqual(msg.words.map(w=>[w.kind,w.value]),[['COMMAND',0x2C01],['STATUS',0x2800]]);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
});

test('Received 0xFC01 is accepted without generator metadata',()=>{
 const word=cmd(31,1,0,1);
 const got=rx(word);
 assert.equal(got.layout,'MODE_CODE_BROADCAST');
 assert.equal(got.errors.length,0);
 assert.equal(got.verdict,'ACCEPT');
 assert.equal(got.details.broadcast,true);
 assert.equal(checkOddParity(word.value,word.parity),true);
});

test('Alternate mode subaddress 31 also permits broadcast Synchronize',()=>{
 const word=cmd(31,1,31,1);
 assert.equal(decodeCommand(word.value).modeCode,1);
 assert.equal(rx(word).verdict,'ACCEPT');
});

test('Broadcast Synchronize must reject unsolicited RT STATUS word',()=>{
 const got=rx(cmd(31,1,0,1),createWord('STATUS',encodeStatus(5),'RT5'));
 assert.equal(got.verdict,'REJECT');
 assert.ok(got.errors.includes('MESSAGE_LENGTH_MISMATCH'));
});

test('Broadcast Synchronize must reject unsolicited DATA word',()=>{
 const got=rx(cmd(31,1,0,1),createWord('DATA',0x55aa,'BC'));
 assert.equal(got.verdict,'REJECT');
 assert.ok(got.errors.includes('MESSAGE_LENGTH_MISMATCH'));
});

test('Broadcast Transmit Status Word (mode code 2) is disallowed / unsupported',()=>{
 const got=rx(cmd(31,1,0,2));
 assert.equal(got.verdict,'REJECT');
 assert.ok(got.errors.includes('MODE_BROADCAST_FORBIDDEN'));
});

test('No-data Synchronize with T/R=0 is rejected in broadcast',()=>{
 const got=rx(cmd(31,0,0,1));
 assert.equal(got.verdict,'REJECT');
 assert.ok(got.errors.includes('UNSUPPORTED_MODE_CODE'));
});

test('Unicast Synchronize with missing STATUS remains a failure',()=>{
 const got=rx(cmd(5,1,0,1));
 assert.equal(got.verdict,'REJECT');
 assert.ok(got.errors.includes('SIMULATED_RT_NO_RESPONSE'));
});

test('Broadcast command parity corruption is detected, without fabricating STATUS',()=>{
 const base=makeMessage(MODELS.MODE_SYNC,{broadcast:true});
 const observed=injectFault(base,'COMMAND_PARITY');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND']);
 assert.equal(observed.words[0].value,0xFC01);
 assert.equal(observed.words[0].parity,oddParityBit(0xFC01)^1);
 const got=receiveMessage(observed);
 assert.equal(got.verdict,'REJECT');
 assert.ok(got.errors.includes('PARITY_ERROR'));
});

test('Broadcast Synchronize message-flow route is BC to all RT, no RT reply',()=>{
 const base=makeMessage(MODELS.MODE_SYNC,{rt:5,broadcast:true});
 const trace=compareMessageFlow(MODELS.MODE_SYNC,base.words,base.words,{rt:5,sourceRt:7});
 assert.deepEqual(trace.steps.map(w=>[w.from,w.to,w.kind,w.change]),[['BC','전체 RT','COMMAND','MATCH']]);
 assert.equal(trace.physicalTimingVerified,false);
});

test('Broadcast Synchronize Manchester software roundtrip has 20us CMD sync',()=>{
 const w=makeMessage(MODELS.MODE_SYNC,{broadcast:true}).words[0];
 const waveform=encodeManchesterWord(w);
 const decoded=decodeManchesterWord(waveform.levels);
 assert.equal(decoded.ok,true);
 assert.equal(decoded.value,0xFC01);
 assert.equal(decoded.syncType,'CMD/STATUS');
 assert.equal(waveform.durationUs,20);
});

test('Regular broadcast with DATA remains unchanged',()=>{
 const m=makeMessage(MODELS.BROADCAST,{data:[0x55aa]});
 assert.deepEqual(m.words.map(w=>[w.kind,w.value]),[['COMMAND',0xF821],['DATA',0x55aa]]);
 assert.equal(receiveMessage(m).verdict,'ACCEPT');
});
