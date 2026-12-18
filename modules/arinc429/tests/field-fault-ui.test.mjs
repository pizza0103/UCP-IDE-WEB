import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {injectTargetFault} from '../src/field-fault-lab.mjs';
import {EXAMPLE_GROUND_SPEED_WORD} from '../src/word-input.mjs';
import {codeText} from '../../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const path=new URL('../',import.meta.url),read=rel=>codeText(readFileSync(new URL(rel,path),'utf8'),new URL(rel,path));
for(const html of ['workspace.html']){
 test(`${html}: targeted faults with live wave, optional second bit and legacy preservation`,()=>{
  const s=read(html);
  for(const id of ['arincTargetedFault','arincFaultRestore','arincFaultFieldA','arincFaultBitA','arincFaultFieldB','arincFaultBitB',
   'arincFaultAddSecond','arincFaultApply','arincFaultComparison','arincFaultWave','labFlip','labFlip2']){
   assert.equal([...s.matchAll(new RegExp(`id="${id}"`,'g'))].length,1,`unique ${id}`);
  }
  for(const name of ['LABEL','SDI','DATA','SSM','PARITY'])assert.ok(s.includes(`data-fault-field="${name}"`));
  assert.ok(s.indexOf('id="arincTargetedFault"')<s.indexOf('class="arinc-advanced-signal"'));
  assert.ok(s.indexOf('id="arincDecodeWord"')<s.indexOf('id="arincTargetedFault"'));
  assert.ok(s.indexOf('class="arinc-legacy-faults"')<s.indexOf('id="labHex"'));
 });
}
test('new controller calls pure helper and renders real value changes; legacy UI preserved',()=>{
 const script=read('src/training.mjs');
 assert.ok(script.includes("from './field-fault-lab.mjs'"));
 // The controller now passes the explicit parity-recalculation option. Verify
 // its actual behavior below rather than requiring the obsolete two-arg text.
 assert.ok(script.includes('injectTargetFault(reference,bits,'));
 assert.ok(script.includes("origin='FAULT_RX';tx=reference;compute(report.rx)"));
 assert.ok(script.includes('faultWaveform(report.reference,report.rx)'));
 assert.ok(script.includes('runTargetFault([TARGET_FIELDS[f].example])'));
});

for(const mode of ['PRESERVE','RECALCULATE'])test(`targeted-fault controller delivers actual RX and preserves selected parity mode: ${mode}`,()=>{
 const script=read('src/training.mjs'),start=script.indexOf('function runTargetFault(bits){'),end=script.indexOf('function restoreOriginal()',start);
 assert.ok(start>=0&&end>start);
 const computed=[],presented=[],elements={arincFaultMode:{value:mode},arincDecodeCalculation:{textContent:''}};
 const context={injectTargetFault,refreshWordInput:()=>EXAMPLE_GROUND_SPEED_WORD,el:id=>elements[id],compute:rx=>computed.push(rx),presentFaultReport:r=>presented.push(r),positions:[11],origin:'USER_RX',tx:null,faultSource:null};
 const state=vm.runInNewContext(script.slice(start,end)+';runTargetFault(positions);({origin,tx,faultSource});',context);
 assert.equal(presented.length,1);const report=presented[0];
 const expected=injectTargetFault(EXAMPLE_GROUND_SPEED_WORD,[11],{recomputeParity:mode==='RECALCULATE'});
 assert.equal(report.rx,expected.rx);assert.deepEqual(computed,[expected.rx]);
 assert.equal(state.origin,'FAULT_RX');assert.equal(state.tx,EXAMPLE_GROUND_SPEED_WORD);assert.equal(state.faultSource,EXAMPLE_GROUND_SPEED_WORD);
 assert.equal(report.received.word.parityValid,mode==='RECALCULATE');
 assert.equal(report.parityRecomputed,mode==='RECALCULATE');
 assert.notEqual(report.rx,EXAMPLE_GROUND_SPEED_WORD);assert.ok(elements.arincDecodeCalculation.textContent.includes(report.status));
});
