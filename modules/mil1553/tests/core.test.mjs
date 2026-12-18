import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeCommand,decodeCommand,encodeStatus,decodeStatus,createWord,oddParityBit,checkOddParity,makeMessage,injectFault,receiveMessage,evaluateScenario,MODELS,INJECTIONS} from '../core.mjs';
test('Command layout: 5 + 1 + 5 + 5 bits, known hex and parity',()=>{
 assert.equal(encodeCommand({rt:5,tr:0,sa:1,count:1}),0x2821);
 assert.equal(encodeCommand({rt:5,tr:1,sa:2,count:2}),0x2c42);
 assert.equal(decodeCommand(0x2821).count,1);
 assert.equal(decodeCommand(encodeCommand({rt:5,tr:0,sa:1,count:32})).count,32);
 assert.equal(decodeCommand(encodeCommand({rt:5,tr:0,sa:0,count:1})).modeCode,1);
 assert.equal(checkOddParity(0x2821,oddParityBit(0x2821)),true);
 assert.equal(checkOddParity(0x2821,oddParityBit(0x2821)^1),false);
});
test('Status bit meaning and reserved space',()=>{
 const v=encodeStatus(5,{messageError:true,broadcastReceived:true,terminalFlag:true});
 assert.equal(decodeStatus(v).rt,5);assert.equal(decodeStatus(v).flags.messageError,true);
 assert.equal(decodeStatus(v).flags.broadcastReceived,true);
 assert.equal(decodeStatus(v).flags.terminalFlag,true);
});
for(const model of Object.values(MODELS))test(`${model}: correct word order and valid response`,()=>{
 const msg=makeMessage(model);const r=receiveMessage(msg);
 assert.equal(r.verdict,'ACCEPT');assert.equal(r.errors.length,0);
 assert.equal(r.details.actuatorActivated,model==='BC_TO_RT');
});
for(const fault of Object.values(INJECTIONS)){
 if(fault==='NONE')continue;
 test(`fault ${fault}: independent receiver judges observable frame`,()=>{
  const base=makeMessage(MODELS.BC_TO_RT);
  const changed=injectFault(base,fault),ev=evaluateScenario(base,changed);
  assert.equal(ev.mutated,true);
  if(fault==='DATA_VALID_PARITY'){
   assert.equal(ev.result.verdict,'ACCEPT');assert.equal(ev.missed,true);
  }else{
   assert.equal(ev.result.verdict,'REJECT');assert.equal(ev.detected,true);
  }
  assert.equal(receiveMessage({...changed,model:'TRUST_ME',fault:'PARITY_ERROR',groundTruth:'ACCEPT'}).verdict,ev.result.verdict);
 });
}
test('RT->RT source and target addresses, 2 words',()=>{
 const m=makeMessage(MODELS.RT_TO_RT,{rt:6,sourceRt:8,sa:3,data:[0x1234,0xabcd]});
 assert.equal(m.words.length,6);assert.equal(receiveMessage(m).verdict,'ACCEPT');
 const bad={words:m.words.map((w,i)=>i===2?createWord('STATUS',encodeStatus(9),'RT9'):w)};
 assert.ok(receiveMessage(bad).errors.includes('RT_STATUS_ADDRESS_MISMATCH'));
});
test('Broadcast does not produce an RT status',()=>{
 const m=makeMessage(MODELS.BROADCAST,{data:[1,2]});assert.equal(m.words.length,3);
 assert.equal(m.words.some(w=>w.kind==='STATUS'),false);assert.equal(receiveMessage(m).verdict,'ACCEPT');
});
test('Mode is no-data sync and rejects unknown code',()=>{
 const m=makeMessage(MODELS.MODE_SYNC);assert.equal(m.words.length,2);
 assert.equal(decodeCommand(m.words[0].value).modeCode,1);
 const bad={words:[createWord('COMMAND',encodeCommand({rt:5,tr:0,sa:0,count:9}),'BC'),m.words[1]]};
 assert.ok(receiveMessage(bad).errors.includes('UNSUPPORTED_MODE_CODE'));
});
test('Reject illegal parameters rather than silently truncate',()=>{
 for(const value of [-1,33,3.2])assert.throws(()=>encodeCommand({rt:5,tr:0,sa:1,count:value}));
 assert.throws(()=>makeMessage(MODELS.BC_TO_RT,{data:[]}));
 assert.throws(()=>makeMessage(MODELS.RT_TO_RT,{rt:5,sourceRt:5}));
});
test('Data 16 bits, parity independent of sync',()=>{
 const w=createWord('DATA',0x55aa,'RT5');assert.equal(w.value,0x55aa);assert.equal(w.sync,'DATA');assert.equal(checkOddParity(w.value,w.parity),true);
});
