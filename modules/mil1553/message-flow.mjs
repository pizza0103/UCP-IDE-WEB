/**
 * Software-only MIL-STD-1553B message transfer role trace.
 * The reference is a deliberate, known test message; actual receiver verdict
 * must be produced independently by receiveMessage(), NOT by this module.
 * No simulated propagation delay, bus contention, voltage, RT turnaround,
 * RT processing time, or physical BM capture is claimed.
 */
import { MODELS } from './core.mjs';
const allKinds = new Set(['COMMAND', 'DATA', 'STATUS']);

function route(model, index, word, opts) {
  const r = `RT${opts.rt}`,
    source = `RT${opts.sourceRt}`;
  switch (model) {
    case MODELS.BC_TO_RT:
      return word.kind === 'STATUS'
        ? { from: r, to: 'BC', why: 'RT 수신 결과 응답' }
        : { from: 'BC', to: r, why: word.kind === 'COMMAND' ? 'RT 수신 명령' : 'RT로 데이터 전송' };
    case MODELS.RT_TO_BC:
      return word.kind === 'COMMAND'
        ? { from: 'BC', to: r, why: 'RT 송신 명령' }
        : {
            from: r,
            to: 'BC',
            why: word.kind === 'STATUS' ? '송신 RT 상태 응답' : 'RT 데이터 송신'
          };
    case MODELS.RT_TO_RT:
      if (index === 0) return { from: 'BC', to: r, why: '수신 RT 명령' };
      if (index === 1) return { from: 'BC', to: source, why: '송신 RT 명령' };
      if (word.kind === 'DATA') return { from: source, to: r, why: 'RT 간 데이터 전송 (BC 감시)' };
      if (index === 2) return { from: source, to: 'BC', why: '송신 RT 상태 응답' };
      return { from: r, to: 'BC', why: '수신 RT 상태 응답' };
    case MODELS.RT_TO_ALL:
      if (index === 0)
        return { from: 'BC', to: '전체 RT (송신 RT 제외)', why: 'Broadcast RECEIVE · 주소 31' };
      if (index === 1) return { from: 'BC', to: source, why: '송신 RT에 TRANSMIT 명령' };
      if (word.kind === 'STATUS')
        return { from: source, to: 'BC / BM', why: '송신 RT의 유일한 STATUS 응답' };
      return {
        from: source,
        to: '나머지 RT 전체',
        why: '송신 RT의 Broadcast DATA · 수신 RT STATUS 없음'
      };
    case MODELS.BROADCAST:
      return {
        from: 'BC',
        to: '전체 RT',
        why: word.kind === 'COMMAND' ? '방송 명령' : '전체 RT로 데이터 전송'
      };
    case MODELS.MODE_SYNC:
      if (word.kind === 'COMMAND' && ((word.value >>> 11) & 31) === 31)
        return {
          from: 'BC',
          to: '전체 RT',
          why: 'Broadcast Synchronize 및 기타 Mode Code: STATUS 응답 없음'
        };
      return word.kind === 'COMMAND'
        ? { from: 'BC', to: r, why: 'Mode Code 제어 명령' }
        : { from: r, to: 'BC', why: 'Mode Code STATUS 응답' };
    default:
      throw new RangeError(`지원하지 않는 메시지: ${model}`);
  }
}
function sameFrame(a, b) {
  return (
    a?.kind === b?.kind && a?.value === b?.value && a?.parity === b?.parity && a?.sync === b?.sync
  );
}
/** Align by word class to distinguish lost DATA from a changed STATUS.
 * This is an expected-vs-observed test comparison, not receiver diagnosis.
 */
export function compareMessageFlow(model, intended, observed, options = {}) {
  if (!Object.values(MODELS).includes(model)) throw new RangeError('UNKNOWN_MODEL');
  if (
    !Array.isArray(intended) ||
    !Array.isArray(observed) ||
    intended.length > 80 ||
    observed.length > 80
  )
    throw new RangeError('INVALID_WORD_STREAM');
  const opts = { rt: options.rt ?? 5, sourceRt: options.sourceRt ?? 7 };
  if (![opts.rt, opts.sourceRt].every(n => Number.isInteger(n) && n >= 0 && n <= 30))
    throw new RangeError('INVALID_RT_ADDRESS');
  for (const w of [...intended, ...observed])
    if (!w || !allKinds.has(w.kind)) throw new TypeError('INVALID_WORD');
  const m = intended.length,
    n = observed.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m; i >= 0; i--)
    for (let j = n; j >= 0; j--) {
      if (i === m) {
        dp[i][j] = 2 * (n - j);
        continue;
      }
      if (j === n) {
        dp[i][j] = 2 * (m - i);
        continue;
      }
      const match = (intended[i].kind === observed[j].kind ? 0 : 5) + dp[i + 1][j + 1];
      dp[i][j] = Math.min(match, 2 + dp[i + 1][j], 2 + dp[i][j + 1]);
    }
  const steps = [];
  let i = 0,
    j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && intended[i].kind === observed[j].kind && dp[i][j] === dp[i + 1][j + 1]) {
      const ref = intended[i],
        actual = observed[j],
        r = route(model, i, ref, opts);
      steps.push({
        step: i + 1,
        kind: ref.kind,
        ...r,
        expectedValue: ref.value,
        actualValue: actual.value,
        expectedParity: ref.parity,
        actualParity: actual.parity,
        expectedSync: ref.sync,
        actualSync: actual.sync,
        actualIndex: j,
        change: sameFrame(ref, actual) ? 'MATCH' : 'CHANGED'
      });
      i++;
      j++;
      continue;
    }
    if (i < m && dp[i][j] === 2 + dp[i + 1][j]) {
      const ref = intended[i],
        r = route(model, i, ref, opts);
      steps.push({
        step: i + 1,
        kind: ref.kind,
        ...r,
        expectedValue: ref.value,
        actualValue: null,
        expectedParity: ref.parity,
        actualParity: null,
        expectedSync: ref.sync,
        actualSync: null,
        actualIndex: null,
        change: 'MISSING'
      });
      i++;
      continue;
    }
    if (j < n && dp[i][j] === 2 + dp[i][j + 1]) {
      const actual = observed[j];
      steps.push({
        step: null,
        kind: actual.kind,
        from: '확인 필요',
        to: '확인 필요',
        why: '예상하지 않은 수신 워드',
        expectedValue: null,
        actualValue: actual.value,
        actualIndex: j,
        change: 'EXTRA'
      });
      j++;
      continue;
    }
    throw new Error('MESSAGE_ALIGNMENT_FAILED');
  }
  return Object.freeze({
    model,
    steps: Object.freeze(steps.map(s => Object.freeze(s))),
    monitor: 'BM은 통신을 관찰하는 모델이며 송신하지 않습니다.',
    physicalTimingVerified: false
  });
}
