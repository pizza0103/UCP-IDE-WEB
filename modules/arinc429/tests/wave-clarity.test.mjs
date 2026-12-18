import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EXAMPLE_GROUND_SPEED_WORD} from '../src/word-input.mjs';
import {TARGET_FIELDS,injectTargetFault,wireCompare} from '../src/field-fault-lab.mjs';
import {describeFieldFaultImpact} from '../src/field-fault-impact.mjs';
import {codeText} from '../../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const read=p=>codeText(readFileSync(new URL('../'+p,import.meta.url),'utf8'),new URL('../'+p,import.meta.url));
test('wave explicitly uses two 16-bit rows, actual transmitted wire order and selected rate',()=>{
 const s=read('src/training.mjs');
 assert.match(s,/rows\.slice\(line\*16,\(line\+1\)\*16\)/);
 assert.match(s,/svg\.dataset\.layout='two-rows-16'/);
 assert.match(s,/const timing=timingPlan\(reference,\{rate\}\)/);
 assert.match(s,/svg\.dataset\.wordUs=String\(wordUs\)/);
 assert.match(read('src/app.css'),/ARINC_WAVE_CLARITY_20261207/);
});
for(const [name,spec] of Object.entries(TARGET_FIELDS)){
 test(`${name}: individual flipped bit has correct impact explanation and rejected parity`,()=>{
  const report=injectTargetFault(EXAMPLE_GROUND_SPEED_WORD,[spec.example]);
  const desc=describeFieldFaultImpact(report);
  assert.equal(report.comparison.filter(b=>b.changed).length,1);
  assert.equal(report.positions[0],spec.example);
  assert.match(desc.change,/0→1|1→0/);
  assert.match(desc.change,new RegExp(`bit ${spec.example}:`));
  assert.ok(desc.meaning.length>15);
  assert.match(desc.verdict,/수신 거부/);
  assert.equal(report.received.word.parityValid,false);
 });
}
test('DATA example changes 245.5 to 245.5625 only as hypothetical',()=>{
 const d=describeFieldFaultImpact(injectTargetFault(EXAMPLE_GROUND_SPEED_WORD,[11]));
 assert.match(d.meaning,/3928→3929/);
 assert.match(d.meaning,/245\.5→245\.5625 kt/);
 assert.match(d.meaning,/수신 승인 아님/);
});
test('two bit corruption may leave odd parity valid; still not described as integrity PASS',()=>{
 const r=injectTargetFault(EXAMPLE_GROUND_SPEED_WORD,[11,32]);
 const d=describeFieldFaultImpact(r);
 assert.equal(r.received.word.parityValid,true);
 assert.match(d.verdict,/손상을 검출하지 못할 수/);
 assert.doesNotMatch(d.verdict,/무결성 정상/);
 assert.equal(wireCompare(r.reference,r.rx).filter(x=>x.changed).length,2);
});
