import test from 'node:test';
import assert from 'node:assert/strict';
import {MODELS,INJECTIONS,makeMessage,injectFault,receiveMessage} from '../core.mjs';
import {compareMessageFlow} from '../message-flow.mjs';
function scenario(model,fault='NONE',args={}){
 const options={rt:5,sourceRt:7,sa:1,data:[0x55AA],...args};
 const base=makeMessage(model,options),rx=injectFault(base,fault);
 const trace=compareMessageFlow(model,base.words,rx.words,options);
 return {trace,base,rx,verdict:receiveMessage(rx)};
}
test('BC→RT COMMAND/DATA/STATUS roles, no false changes',()=>{
 const {trace,verdict}=scenario(MODELS.BC_TO_RT);
 assert.deepEqual(trace.steps.map(x=>[x.kind,x.from,x.to,x.change]),[
  ['COMMAND','BC','RT5','MATCH'],['DATA','BC','RT5','MATCH'],['STATUS','RT5','BC','MATCH']]);
 assert.equal(verdict.verdict,'ACCEPT');
 assert.equal(trace.physicalTimingVerified,false);
});
test('RT→BC STATUS immediately before DATA',()=>{
 const {trace}=scenario(MODELS.RT_TO_BC);
 assert.deepEqual(trace.steps.map(x=>[x.kind,x.from,x.to]),[
  ['COMMAND','BC','RT5'],['STATUS','RT5','BC'],['DATA','RT5','BC']]);
});
test('RT→RT BC commands receiver then transmitter',()=>{
 const {trace}=scenario(MODELS.RT_TO_RT);
 assert.deepEqual(trace.steps.map(x=>[x.kind,x.from,x.to]),[
  ['COMMAND','BC','RT5'],['COMMAND','BC','RT7'],['STATUS','RT7','BC'],['DATA','RT7','RT5'],['STATUS','RT5','BC']]);
});
test('Broadcast has no RT status',()=>{
 const {trace,verdict}=scenario(MODELS.BROADCAST);
 assert.deepEqual(trace.steps.map(x=>x.kind),['COMMAND','DATA']);
 assert.equal(verdict.verdict,'ACCEPT');
});
test('Synchronize mode has command and RT status only',()=>{
 const {trace}=scenario(MODELS.MODE_SYNC);
 assert.deepEqual(trace.steps.map(x=>x.kind),['COMMAND','STATUS']);
});
test('Bit/odd-parity corruption: show changed reference without deciding the receiver verdict',()=>{
 const {trace,verdict}=scenario(MODELS.BC_TO_RT,'DATA_CORRUPT');
 assert.deepEqual(trace.steps.map(x=>x.change),['MATCH','CHANGED','MISSING']);
 assert.equal(verdict.verdict,'REJECT');
});
test('Valid-parity semantic corruption: still shows changed even if receiver accepts',()=>{
 const {trace,verdict}=scenario(MODELS.BC_TO_RT,'DATA_VALID_PARITY');
 assert.equal(trace.steps[1].change,'CHANGED');
 assert.equal(verdict.verdict,'ACCEPT');
});
test('Missing DATA aligns final STATUS to intended STATUS',()=>{
 const {trace,verdict}=scenario(MODELS.BC_TO_RT,'DATA_MISSING');
 assert.deepEqual(trace.steps.map(x=>x.change),['MATCH','MISSING','MISSING']);
 assert.equal(trace.steps[2].actualValue,null);
 assert.equal(verdict.verdict,'REJECT');
});
test('Missing STATUS is marked missing, not silently PASS',()=>{
 const {trace,verdict}=scenario(MODELS.RT_TO_BC,'STATUS_MISSING');
 assert.deepEqual(trace.steps.map(x=>x.change),['MATCH','MISSING','MATCH']);
 assert.equal(verdict.verdict,'REJECT');
});
test('STATUS_ERROR changes STATUS but does not itself claim an equipment root cause',()=>{
 const {trace,verdict}=scenario(MODELS.BC_TO_RT,'STATUS_ERROR');
 assert.equal(trace.steps[2].change,'CHANGED');
 assert.equal(verdict.verdict,'REJECT');
});
test('SYNC_ERROR shown as changed despite identical hex',()=>{
 const {trace}=scenario(MODELS.BC_TO_RT,'SYNC_ERROR');
 assert.equal(trace.steps[1].change,'CHANGED');
 assert.equal(trace.steps[1].expectedValue,trace.steps[1].actualValue);
});
test('Multiple DATA words supported without fabricated sender transitions',()=>{
 const {trace}=scenario(MODELS.RT_TO_RT,'NONE',{data:[1,2,3,4]});
 assert.equal(trace.steps.length,8);
 assert.equal(trace.steps.filter(x=>x.kind==='DATA'&&x.from==='RT7'&&x.to==='RT5').length,4);
});
test('Unknown model and invalid input fail clearly',()=>{
 assert.throws(()=>compareMessageFlow('BAD',[],[]),/UNKNOWN_MODEL/);
 assert.throws(()=>compareMessageFlow(MODELS.BC_TO_RT,[{kind:'BAD'}],[]),/INVALID_WORD/);
});
