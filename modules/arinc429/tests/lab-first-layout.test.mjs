import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of ['workspace.html']) {
  test(`ARINC ${file}: NASA field fault moved to optional NASA panel`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const nasaStart = source.indexOf('<section class="card nasa-panel"');
    const nasaEnd = source.indexOf('</section>', nasaStart);
    const labStart = source.indexOf('<section class="card lab-panel"');
    const labEnd = source.indexOf('</section>', labStart);
    const host = source.indexOf('<div id="fieldFaultHost"></div>');
    assert.ok(nasaStart > 0 && labStart > nasaEnd, 'NASA and lab panels must be separate');
    assert.match(source.slice(nasaStart, labStart), /<section class="card nasa-panel"[^>]+hidden/);
    assert.ok(!/<section class="card lab-panel"[^>]+hidden/.test(source.slice(labStart, labStart+140)), 'lab visible by default');
    assert.equal(source.match(/id="fieldFaultHost"/g)?.length,1, 'single mount point');
    assert.ok(host > nasaStart && host < labStart,'field error UI must live in NASA-only panel');
    assert.ok(source.indexOf('id="arincNasaFieldTests"') > nasaStart,'NASA field tests have dedicated details');
    assert.ok(source.indexOf('<summary>심화 · NASA 원본 필드 오류 주입 시험') > nasaStart);
    assert.ok(source.indexOf('id="labSend"') > labStart,'send control belongs to main lab');
    assert.ok(source.indexOf('id="arincWordGuide"') > labStart,'word guide belongs to main lab');
    assert.equal(source.match(/id="arincShowLab"/g)?.length,1);
    assert.equal(source.match(/id="arincShowNasa"/g)?.length,1);
    assert.equal(source.match(/id="traceRows"/g)?.length,1);
  });
}
