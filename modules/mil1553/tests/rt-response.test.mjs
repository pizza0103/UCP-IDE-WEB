import test from 'node:test';
import assert from 'node:assert/strict';
import {MODELS,makeMessage,injectFault,receiveMessage,oddParityBit,checkOddParity} from '../core.mjs';
import {compareMessageFlow} from '../message-flow.mjs';
const opts={rt:5,sourceRt:7,sa:1,data:[0x55AA]};
const scenario=(model,fault)=>{
 const base=makeMessage(model,opts),observed=injectFault(base,fault);
 return {base,observed,rx:receiveMessage(observed),flow:compareMessageFlow(model,base.words,observed.words,opts)};
};
test('Invalid BC->RT COMMAND: BC sends command/data; RT5 does not emit STATUS',()=>{
 const {observed,rx,flow}=scenario(MODELS.BC_TO_RT,'COMMAND_PARITY');
 assert.deepEqual(observed.words.map(w=>[w.kind,w.sender]),[['COMMAND','BC'],['DATA','BC']]);
 assert.equal(observed.words[0].value,0x2821);
 assert.equal(checkOddParity(observed.words[0].value,observed.words[0].parity),false);
 assert.equal(rx.verdict,'REJECT');
 assert.ok(rx.errors.includes('PARITY_ERROR'));
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
 assert.equal(flow.steps.at(-1).kind,'STATUS');
 assert.equal(flow.steps.at(-1).change,'MISSING');
});
test('Invalid BC->RT DATA parity: receiver RT suppresses its STATUS',()=>{
 const {observed,rx,flow}=scenario(MODELS.BC_TO_RT,'DATA_CORRUPT');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND','DATA']);
 assert.ok(rx.errors.includes('PARITY_ERROR'));
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
 assert.equal(flow.steps.at(-1).change,'MISSING');
});
test('BC->RT missing DATA: RT suppresses STATUS rather than invent a normal reply',()=>{
 const {observed,rx,flow}=scenario(MODELS.BC_TO_RT,'DATA_MISSING');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND']);
 assert.equal(rx.verdict,'REJECT');
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
 assert.deepEqual(flow.steps.map(s=>s.change),['MATCH','MISSING','MISSING']);
});
test('BC->RT data sync error: no normal RT STATUS',()=>{
 const {observed,rx}=scenario(MODELS.BC_TO_RT,'SYNC_ERROR');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND','DATA']);
 assert.ok(rx.errors.includes('SYNC_ERROR'));
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
});
test('Well-formed wrong DATA + recalculated parity: the RT may still respond normally',()=>{
 const {observed,rx}=scenario(MODELS.BC_TO_RT,'DATA_VALID_PARITY');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND','DATA','STATUS']);
 assert.equal(rx.verdict,'ACCEPT');
 assert.equal(rx.errors.length,0);
 assert.equal(observed.words[1].value,0x55AB);
 assert.equal(observed.words[1].parity,oddParityBit(0x55AB));
});
test('RT->BC corrupted COMMAND: RT5 sends no STATUS and no DATA',()=>{
 const {observed,rx,flow}=scenario(MODELS.RT_TO_BC,'COMMAND_PARITY');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND']);
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
 assert.deepEqual(flow.steps.map(s=>s.change),['CHANGED','MISSING','MISSING']);
});
test('RT->RT corrupted receiving COMMAND: RT7 sends its reply, RT5 is silent',()=>{
 const {observed,rx,flow}=scenario(MODELS.RT_TO_RT,'COMMAND_PARITY');
 assert.deepEqual(observed.words.map(w=>[w.kind,w.sender]),[
  ['COMMAND','BC'],['COMMAND','BC'],['STATUS','RT7'],['DATA','RT7']
 ]);
 assert.equal(rx.verdict,'REJECT');
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
 assert.equal(flow.steps.at(-1).kind,'STATUS');
 assert.equal(flow.steps.at(-1).change,'MISSING');
});
test('RT->RT invalid DATA: sending RT has its STATUS but receiving RT has none',()=>{
 const {observed,rx}=scenario(MODELS.RT_TO_RT,'DATA_CORRUPT');
 assert.deepEqual(observed.words.map(w=>[w.kind,w.sender]),[
  ['COMMAND','BC'],['COMMAND','BC'],['STATUS','RT7'],['DATA','RT7']
 ]);
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
});
test('MODE_SYNC invalid COMMAND: targeted RT sends no STATUS',()=>{
 const {observed,rx}=scenario(MODELS.MODE_SYNC,'COMMAND_PARITY');
 assert.deepEqual(observed.words.map(w=>w.kind),['COMMAND']);
 assert.ok(rx.errors.includes('PARITY_ERROR'));
 assert.ok(rx.errors.includes('SIMULATED_RT_NO_RESPONSE'));
});
test('BROADCAST uses RT address 11111; no STATUS even in error scenario',()=>{
 const {base,observed,rx}=scenario(MODELS.BROADCAST,'COMMAND_PARITY');
 assert.equal((base.words[0].value>>>11)&31,31);
 assert.equal(observed.words.some(w=>w.kind==='STATUS'),false);
 assert.ok(rx.errors.includes('PARITY_ERROR'));
});
test('Ordinary valid modes still emit their original status sequences',()=>{
 for(const model of Object.values(MODELS)){
  const {base,observed,rx}=scenario(model,'NONE');
  assert.deepEqual(observed.words,base.words);
  assert.equal(rx.verdict,'ACCEPT');
 }
});
test('Independent receiver does not need the fault type nor reference ground truth',()=>{
 const {observed,rx}=scenario(MODELS.BC_TO_RT,'COMMAND_PARITY');
 const fake={words:observed.words,expected:'ACCEPT',fault:'NONE',cause:'NORMAL'};
 assert.deepEqual(receiveMessage(fake).errors,rx.errors);
});
