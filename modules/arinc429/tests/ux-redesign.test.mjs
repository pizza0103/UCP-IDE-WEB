import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {timingPlan} from '../src/training-engine.mjs';
import {codeText} from '../../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const read=p=>codeText(readFileSync(new URL('../'+p,import.meta.url),'utf8'),new URL('../'+p,import.meta.url));
for(const file of ['workspace.html']){
  test(`${file}: advanced/NASA/diagnostics modes and one set of ARINC controls`,()=>{
    const html=read(file);
    for(const id of ['arincShowLab','arincShowAdvanced','arincShowNasa','arincShowDiagnostics','arincAdvancedPanel','arincTargetedFault','arincFaultWave','labRate','arincDecodeWord']){
      assert.equal((html.match(new RegExp(`id="${id}"`,'g'))||[]).length,1,`${file}: unique ${id}`);
    }
    assert.ok(html.includes('arinc-legacy-encode'));
    if(file==='workspace.html')assert.ok(html.includes('arincNasaFieldTests'));
  });
}
test('visibility root cause removed; no forced display on hidden ARINC lab',()=>{
 const css=read('field-ui.css');assert.doesNotMatch(css,/\.lab-panel\s*\{display:block!important/);
 assert.match(read('integration.css'),/\[hidden\]\{display:none!important\}/);
 assert.match(read('src/learning-modes.mjs'),/lab\.hidden=diagnostics\|\|mode!=='LAB'/);
 assert.match(read('src/learning-modes.mjs'),/nasa\.hidden=diagnostics\|\|mode!=='NASA'/);
});
test('one simulated fault waveform uses selected speed, not fixed 320 µs',()=>{
 const src=read('src/training.mjs');
 assert.match(src,/const bitUs=timing\.bitUs,wordUs=timing\.wordUs/);
 assert.match(src,/el\('labRate'\)\.value/);
 assert.doesNotMatch(src,/시간축 320 µs/);
 assert.match(src,/svg\.dataset\.wordUs=String\(wordUs\)/);
 for(const rate of [100000,12500]){
  const p=timingPlan(0x603d60ca,{rate});
  assert.equal(p.wordUs,32e6/rate);
 }
});
test('draft edits clear stale accepted result and reset original/fault wave evidence',()=>{
 const src=read('src/training.mjs');
 assert.match(src,/teachingUI\.verdict\.textContent='입력 변경됨/);
 assert.match(src,/function resetFaultPanel\(/);
 assert.match(src,/teachingUI\.fast\.textContent='입력 변경됨/);
 assert.match(src,/origin='FAULT_RX';tx=reference;compute\(report\.rx\)/);
 assert.match(src,/const hasFault=reference>>>0!==rx>>>0/);
});
