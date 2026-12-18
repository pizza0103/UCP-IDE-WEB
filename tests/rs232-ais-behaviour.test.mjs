// RS-232 실습과 AIS Radar가 정리 전과 똑같이 동작하는지 본다 (기록기: tests/rs232-ais-behaviour.mjs).
// 실패하면: 두 기록을 비교해 처음 달라진 줄을 찾는다.
//   git stash; node tests/rs232-ais-behaviour.mjs --dump <시나리오> > before.txt; git stash pop
//   node tests/rs232-ais-behaviour.mjs --dump <시나리오> > after.txt
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GOLDEN, runScenario, scenarioNames } from './rs232-ais-behaviour.mjs';

const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
test('every scenario has a recorded result', () => assert.deepEqual(scenarioNames, Object.keys(golden)));
for (const name of scenarioNames) {
  test(`same behaviour as before cleanup: ${name}`, () => {
    const { log, ...now } = runScenario(name);
    assert.equal(now.errors, golden[name].errors, 'step errors');
    assert.equal(now.operations, golden[name].operations, 'number of recorded operations');
    assert.equal(now.sha256, golden[name].sha256, `recorded operations differ; last ones now: ${now.tail.join(' | ')}`);
  });
}
