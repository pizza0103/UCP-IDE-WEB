import test from 'node:test';
import assert from 'node:assert/strict';
import {EXAMPLE_GROUND_SPEED_WORD,decodeTeachingWord} from '../src/word-input.mjs';
import {TARGET_FIELDS,fieldBits,injectTargetFault,wireCompare,wireBitNumbers} from '../src/field-fault-lab.mjs';
import {decodeWord} from '../src/training-engine.mjs';
const baseline=EXAMPLE_GROUND_SPEED_WORD;
test('each of five field quick actions changes exactly one bit in its own bit range',()=>{
 for(const [field,spec] of Object.entries(TARGET_FIELDS)){
  const r=injectTargetFault(baseline,[spec.example]);
  assert.equal(r.positions.length,1);assert.deepEqual(r.fields,[field]);
  assert.equal(r.received.word.parityValid,false);
  assert.equal(r.receiverVerdict,'PARITY_ERROR');assert.equal(r.received.reading.accepted,false);
  assert.equal(r.comparison.filter(b=>b.changed).length,1);
  assert.equal(r.comparison.find(b=>b.changed).field,field);
  assert.ok(fieldBits(field).includes(spec.example));
 }
});
test('field-specific impacts: Label, SDI, DATA, SSM, parity',()=>{
 const refs=['LABEL','SDI','DATA','SSM','PARITY'].map(f=>injectTargetFault(baseline,[TARGET_FIELDS[f].example]));
 assert.notEqual(refs[0].original.word.label,refs[0].received.word.label);
 assert.notEqual(refs[1].original.word.sdi,refs[1].received.word.sdi);
 assert.notEqual(refs[2].original.word.data,refs[2].received.word.data);
 assert.ok(refs[2].hypothetical.reading.accepted);assert.notEqual(refs[2].hypothetical.reading.value,245.5);
 assert.notEqual(refs[3].original.word.ssm,refs[3].received.word.ssm);
 assert.equal(refs[4].received.word.data,refs[4].original.word.data);
});
test('two changes can span fields; parity can stay valid while source bits differ',()=>{
 const r=injectTargetFault(baseline,[11,30]);assert.deepEqual(r.fields,['DATA','SSM']);
 assert.equal(r.received.word.parityValid,true);assert.equal(r.missed,true);
 assert.notEqual(r.txBits,r.rxBits);assert.equal(r.comparison.filter(x=>x.changed).length,2);
});
test('two changed DATA bits preserve odd parity but alter numeric value with original SSM',()=>{
 const r=injectTargetFault(baseline,[11,12]);assert.equal(r.received.word.parityValid,true);
 assert.equal(r.received.reading.accepted,true);assert.notEqual(r.received.reading.value,245.5);
});
test('validate bit count, duplicates, and wire order',()=>{
 assert.throws(()=>injectTargetFault(baseline,[]));assert.throws(()=>injectTargetFault(baseline,[1,2,3]));
 assert.throws(()=>injectTargetFault(baseline,[11,11]));assert.throws(()=>injectTargetFault(baseline,[33]));
 assert.deepEqual(wireBitNumbers().slice(0,10),[1,2,3,4,5,6,7,8,9,10]); // ARINC 429: bit 1 (label MSB) is sent first
 assert.equal(wireBitNumbers().at(-1),32);
 assert.equal(wireCompare(baseline,baseline).filter(x=>x.changed).length,0);
});
test('no fault injection modifies original binary value or auto-fixes corrupt received parity',()=>{
 const original=decodeTeachingWord(baseline),r=injectTargetFault(baseline,[32]);
 assert.equal(decodeWord(baseline).parityValid,true);assert.equal(r.original.rawBits,original.rawBits);
 assert.equal(r.received.word.parityValid,false);assert.equal(r.rx>>>0,(baseline^0x80000000)>>>0);
});
