import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODELS, encodeCommand, decodeCommand, decodeStatus, makeMessage, createWord,
  receiveMessage, encodeStatus, checkOddParity, oddParityBit,
  injectFault, evaluateScenario
} from '../core.mjs';
import { encodeManchesterWord, decodeManchesterWord } from '../waveform.mjs';
import { compareMessageFlow } from '../message-flow.mjs';

// Normative references: MIL-STD-1553B 4.3.3.5.1.7 (T/R for no-data mode codes),
// 4.3.3.6.1-.7 (BC/RT transfer formats and broadcast status suppression).
// These are software-level conformance cases, not physical bus measurements.
const opts={rt:5,sourceRt:7,sa:1,data:[0x55AA]};

test('SYNCHRONIZE no-data Mode Code 00001 has T/R=1 and COMMAND=0x2C01',()=>{
 const msg=makeMessage(MODELS.MODE_SYNC,opts);
 assert.deepEqual(msg.words.map(w=>[w.kind,w.value]),[['COMMAND',0x2C01],['STATUS',0x2800]]);
 const cmd=decodeCommand(msg.words[0].value);
 assert.equal(cmd.tr,1); assert.equal(cmd.mode,true);assert.equal(cmd.modeCode,1);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
 assert.equal(checkOddParity(msg.words[0].value,msg.words[0].parity),true);
});

test('No-data Synchronize incorrectly encoded with T/R=0 is rejected even with valid parity',()=>{
 const good=makeMessage(MODELS.MODE_SYNC,opts);
 const bad={words:[createWord('COMMAND',encodeCommand({rt:5,tr:0,sa:0,count:1}),'BC'),good.words[1]]};
 assert.equal(checkOddParity(bad.words[0].value,bad.words[0].parity),true);
 const r=receiveMessage(bad);
 assert.equal(r.verdict,'REJECT');
 assert.ok(r.errors.includes('UNSUPPORTED_MODE_CODE'));
});

test('Mode Code 00001 is no-data: adding a DATA word is a message length error',()=>{
 const good=makeMessage(MODELS.MODE_SYNC,opts);
 const bad={words:[good.words[0],createWord('DATA',0x55AA,'BC'),good.words[1]]};
 const r=receiveMessage(bad);
 assert.equal(r.verdict,'REJECT');
 assert.ok(r.errors.includes('MESSAGE_LENGTH_MISMATCH'));
});

test('Corrected Mode COMMAND roundtrips through 20us Manchester software decoder',()=>{
 const w=makeMessage(MODELS.MODE_SYNC,opts).words[0];
 const enc=encodeManchesterWord(w); const decoded=decodeManchesterWord(enc.levels);
 assert.equal(enc.durationUs,20);assert.equal(decoded.ok,true);assert.equal(decoded.value,0x2C01);
 assert.equal(decoded.syncType,'CMD/STATUS');
});

test('BROADCAST BC->all RT has no RT STATUS on the bus',()=>{
 const msg=makeMessage(MODELS.BROADCAST,{...opts,data:[0x55AA,0x1234]});
 assert.deepEqual(msg.words.map(w=>w.kind),['COMMAND','DATA','DATA']);
 assert.equal(decodeCommand(msg.words[0].value).rt,31);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
 const trace=compareMessageFlow(MODELS.BROADCAST,msg.words,msg.words,opts);
 assert.ok(trace.steps.every(s=>s.from==='BC'&&s.to==='전체 RT'));
});

test('Extra receiving-RT STATUS after BROADCAST is rejected as unexpected',()=>{
 const msg=makeMessage(MODELS.BROADCAST,opts);
 const bad={words:[...msg.words,createWord('STATUS',encodeStatus(5),'RT5')]};
 const rx=receiveMessage(bad);
 assert.equal(rx.verdict,'REJECT');
 assert.ok(rx.errors.includes('MESSAGE_LENGTH_MISMATCH'));
});

test('RT7 -> RT5 has exactly two distinct BC COMMAND words and two RT STATUS words',()=>{
 const msg=makeMessage(MODELS.RT_TO_RT,opts);
 assert.deepEqual(msg.words.map(w=>w.kind),['COMMAND','COMMAND','STATUS','DATA','STATUS']);
 assert.equal(decodeCommand(msg.words[0].value).tr,0);
 assert.equal(decodeCommand(msg.words[1].value).tr,1);
 assert.equal(decodeCommand(msg.words[0].value).rt,5);
 assert.equal(decodeCommand(msg.words[1].value).rt,7);
 assert.equal(decodeStatus(msg.words[2].value).rt,7);
 assert.equal(decodeStatus(msg.words[4].value).rt,5);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
});

test('RT->RT second COMMAND with wrong word count is independently rejected',()=>{
 const msg=makeMessage(MODELS.RT_TO_RT,opts);
 const wrong=createWord('COMMAND',encodeCommand({rt:7,tr:1,sa:1,count:2}),'BC');
 const rx=receiveMessage({words:msg.words.map((w,i)=>i===1?wrong:w)});
 assert.equal(rx.verdict,'REJECT'); assert.ok(rx.errors.includes('RT_TO_RT_COMMAND_MISMATCH'));
});

test('RT->BC is COMMAND then STATUS then DATA, including valid sender address',()=>{
 const msg=makeMessage(MODELS.RT_TO_BC,opts);
 assert.deepEqual(msg.words.map(w=>w.kind),['COMMAND','STATUS','DATA']);
 assert.equal(decodeStatus(msg.words[1].value).rt,5);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
});

test('Missing STATUS in unicast is NOT treated like legal broadcast suppression',()=>{
 const msg=makeMessage(MODELS.BC_TO_RT,opts);
 const rx=receiveMessage({words:msg.words.slice(0,-1)});
 assert.equal(rx.verdict,'REJECT');
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
});

test('RT STATUS Message Error causes reject independently of injection metadata',()=>{
 const msg=makeMessage(MODELS.BC_TO_RT,opts);
 const bad={words:[...msg.words.slice(0,-1),createWord('STATUS',encodeStatus(5,{messageError:true}),'RT5')]};
 const rx=receiveMessage({...bad,groundTruth:'ACCEPT',injectedFault:'NONE'});
 assert.equal(rx.verdict,'REJECT'); assert.ok(rx.errors.includes('RT_MESSAGE_ERROR'));
});

test('Well-formed but wrong DATA may pass the receiver, and scenario evaluator marks missed',()=>{
 const msg=makeMessage(MODELS.BC_TO_RT,opts);
 const bad=injectFault(msg,'DATA_VALID_PARITY');
 const result=receiveMessage(bad),evalResult=evaluateScenario(msg,bad);
 assert.equal(result.verdict,'ACCEPT');
 assert.equal(evalResult.missed,true);
 assert.equal(evalResult.detected,false);
});

test('All 5 supported message models software-waveform roundtrip without physical claim',()=>{
 for(const model of Object.values(MODELS)){
  const msg=makeMessage(model,opts);
  assert.equal(receiveMessage(msg).verdict,'ACCEPT',model);
  for(const w of msg.words){
   const enc=encodeManchesterWord(w);
   assert.equal(enc.durationUs,20);
   const dec=decodeManchesterWord(enc.levels);
   assert.equal(dec.ok,true,model+' '+w.kind);
   assert.equal(dec.value,w.value);
  }
 }
});
