import test from 'node:test';
import assert from 'node:assert/strict';
import {MODELS,INJECTIONS,encodeCommand,createWord,encodeStatus,decodeCommand,decodeStatus,makeMessage,injectFault,receiveMessage,evaluateScenario} from '../core.mjs';
import {getMil1553InputState} from '../input-state.mjs';
import {compareMessageFlow} from '../message-flow.mjs';
const opts={rt:5,sourceRt:7,sa:1,data:[0x55AA,0x1234]};
const make=()=>makeMessage(MODELS.RT_TO_ALL,opts);

test('BC controlled RT7 -> all RT(s) includes broadcast RECEIVE then source TRANSMIT, one STATUS, N DATA',()=>{
 const m=make();
 assert.deepEqual(m.words.map(w=>w.kind),['COMMAND','COMMAND','STATUS','DATA','DATA']);
 assert.deepEqual(m.words.map(w=>w.sender),['BC','BC','RT7','RT7','RT7']);
 const rx=decodeCommand(m.words[0].value),tx=decodeCommand(m.words[1].value);
 assert.equal(rx.rt,31);assert.equal(rx.tr,0);assert.equal(rx.sa,1);assert.equal(rx.count,2);
 assert.equal(tx.rt,7);assert.equal(tx.tr,1);assert.equal(tx.sa,1);assert.equal(tx.count,2);
 assert.equal(decodeStatus(m.words[2].value).rt,7);
 assert.equal(receiveMessage(m).verdict,'ACCEPT');assert.equal(receiveMessage(m).layout,'RT_TO_ALL');
});
test('source RT STATUS missing is rejected, unlike receiving-RT status suppression',()=>{
 const m=make(),noStatus={words:[m.words[0],m.words[1],...m.words.slice(3)]};
 const rx=receiveMessage(noStatus);
 assert.equal(rx.verdict,'REJECT');assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
 assert.equal(injectFault(m,INJECTIONS.STATUS_MISSING).words.some(w=>w.kind==='STATUS'),false);
});
test('unexpected receiving RT STATUS is forbidden',()=>{
 const m=make();
 const wrong={words:[...m.words,createWord('STATUS',encodeStatus(5),'RT5')]};
 const rx=receiveMessage(wrong);assert.equal(rx.verdict,'REJECT');assert.ok(rx.errors.includes('MESSAGE_LENGTH_MISMATCH'));
});
test('source transmit command invalid count, direction, or addr 31 is rejected',()=>{
 const m=make();
 for(const value of [
  encodeCommand({rt:7,tr:1,sa:1,count:1}),
  encodeCommand({rt:7,tr:0,sa:1,count:2}),
  encodeCommand({rt:31,tr:1,sa:1,count:2}),
 ]){
  const rx=receiveMessage({words:m.words.map((w,i)=>i===1?createWord('COMMAND',value,'BC'):w)});
  assert.equal(rx.verdict,'REJECT');assert.ok(rx.errors.includes('RT_TO_ALL_COMMAND_MISMATCH'));
 }
});
test('corrupt broadcast receive command parity rejected; only source status appears',()=>{
 const m=make(),bad=injectFault(m,INJECTIONS.COMMAND_PARITY);
 assert.deepEqual(bad.words.map(w=>w.kind),['COMMAND','COMMAND','STATUS','DATA','DATA']);
 assert.equal(receiveMessage(bad).verdict,'REJECT');
 assert.ok(receiveMessage(bad).errors.includes('PARITY_ERROR'));
});
test('missing data and status flags are rejected by receiver, not by injection label',()=>{
 const m=make();
 for(const fault of [INJECTIONS.DATA_MISSING,INJECTIONS.DATA_CORRUPT,INJECTIONS.STATUS_ERROR]){
  const result=receiveMessage(injectFault(m,fault));
  assert.equal(result.verdict,'REJECT',fault);
 }
});
test('parity-valid data corruption passes receiver and test baseline comparison calls it missed',()=>{
 const m=make(),changed=injectFault(m,INJECTIONS.DATA_VALID_PARITY);
 assert.equal(receiveMessage(changed).verdict,'ACCEPT');
 assert.equal(evaluateScenario(m,changed).missed,true);
});
test('message-flow identifies BC broadcast, source command/status, broadcast data',()=>{
 const m=make(),trace=compareMessageFlow(MODELS.RT_TO_ALL,m.words,m.words,opts);
 assert.deepEqual(trace.steps.map(s=>s.change),Array(m.words.length).fill('MATCH'));
 assert.equal(trace.steps[0].from,'BC');assert.match(trace.steps[0].to,/전체 RT/);
 assert.equal(trace.steps[1].to,'RT7');assert.match(trace.steps[2].why,/STATUS/);
 assert.equal(trace.steps[3].from,'RT7');assert.match(trace.steps[3].to,/전체/);
});
test('RT→전체 RT UI hides irrelevant destination RT, keeps source RT and data inputs',()=>{
 const p=getMil1553InputState('RT_TO_ALL');
 assert.equal(p.showRt,false);assert.equal(p.showSourceRt,true);assert.equal(p.showData,true);
 assert.equal(p.showSa,true);assert.equal(p.showModeBroadcast,false);
});
test('RT→전체 RT accepts maximum 32 data words and rejects >32 words',()=>{
 const msg=makeMessage(MODELS.RT_TO_ALL,{...opts,data:Array(32).fill(0x55AA)});
 assert.equal(msg.words.length,35);assert.equal(receiveMessage(msg).verdict,'ACCEPT');
 assert.throws(()=>makeMessage(MODELS.RT_TO_ALL,{...opts,data:Array(33).fill(0x55AA)}),/data/);
});


test('pre-existing Broadcast Synchronize BM route is preserved by RT-to-all merge',()=>{
 const m=makeMessage(MODELS.MODE_SYNC,{rt:5,sa:1,data:[0x55AA],broadcast:true});
 assert.deepEqual(m.words.map(w=>w.kind),['COMMAND']);
 assert.equal(receiveMessage(m).verdict,'ACCEPT');
 const trace=compareMessageFlow(MODELS.MODE_SYNC,m.words,m.words,opts);
 assert.match(trace.steps[0].to,/전체 RT/);
 assert.match(trace.steps[0].why,/Broadcast Synchronize/);
});
