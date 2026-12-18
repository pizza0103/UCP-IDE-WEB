/** ARINC 429 educational field-targeted bit fault injection.
 * Baseline = user-entered receiver word chosen as synthetic reference.
 * Errors are injected into a separate RX copy. NASA source and physical hardware untouched.
 */
import {
  decodeWord,
  interpret,
  injectBitFlip,
  withOddParity,
  wireBits
} from './training-engine.mjs';
import { fieldOfBit } from './word-education.mjs';
import { decodeTeachingWord, bitsOf } from './word-input.mjs';

export const TARGET_FIELDS = Object.freeze({
  LABEL: {
    name: 'Label',
    start: 1,
    end: 8,
    example: 1,
    help: '메시지 종류(Label) 식별이 달라집니다.'
  },
  SDI: {
    name: 'SDI',
    start: 9,
    end: 10,
    example: 9,
    help: '출처·목적지 구분 비트가 달라집니다. 수신 대상 판단은 ICD/시스템 정책에 달려 있습니다.'
  },
  DATA: {
    name: 'DATA',
    start: 11,
    end: 29,
    example: 11,
    help: '수치 데이터 비트가 달라집니다. 원래 값과 다른 물리량으로 해석될 위험이 있습니다.'
  },
  SSM: {
    name: 'SSM',
    start: 30,
    end: 31,
    example: 30,
    help: '부호 또는 상태 의미가 바뀔 수 있습니다. BNR/BCD별 해석을 구분해야 합니다.'
  },
  PARITY: {
    name: 'Parity',
    start: 32,
    end: 32,
    example: 32,
    help: '정보 비트는 그대로지만 홀수 패리티 검사가 실패합니다.'
  }
});
export const FIELD_ORDER = Object.freeze(Object.keys(TARGET_FIELDS));
export function fieldBits(field) {
  const spec = TARGET_FIELDS[field];
  if (!spec) throw Error(`Unknown field: ${field}`);
  return Array.from({ length: spec.end - spec.start + 1 }, (_, i) => spec.start + i);
}
export function fieldAtBit(bit) {
  return fieldOfBit(bit);
}
export function wireBitNumbers() {
  return [
    ...Array.from({ length: 8 }, (_, i) => 8 - i),
    ...Array.from({ length: 24 }, (_, i) => 9 + i)
  ];
}
export function wireCompare(reference, corrupted) {
  decodeWord(reference);
  decodeWord(corrupted);
  const list = wireBitNumbers();
  return list.map((bit, i) => ({
    position: i,
    number: bit,
    field: fieldAtBit(bit),
    tx: (reference >>> (bit - 1)) & 1,
    rx: (corrupted >>> (bit - 1)) & 1,
    changed: (((reference ^ corrupted) >>> (bit - 1)) & 1) === 1
  }));
}
function descWord(w) {
  return `Label ${w.label}(8진수) · SDI ${w.sdi.toString(2).padStart(2, '0')} · DATA ${bitsOf(w.data, 19)} · SSM ${w.ssm.toString(2).padStart(2, '0')}`;
}
export function injectTargetFault(reference, positions, { recomputeParity = false } = {}) {
  decodeWord(reference);
  if (!Array.isArray(positions) || positions.length < 1 || positions.length > 2)
    throw Error('1개 또는 2개 비트를 선택하세요.');
  if (new Set(positions).size !== positions.length)
    throw Error('중복된 비트는 선택할 수 없습니다.');
  let rx = reference >>> 0;
  for (const bit of positions) {
    if (!Number.isInteger(bit) || bit < 1 || bit > 32) throw Error(`Invalid bit: ${bit}`);
    rx = injectBitFlip(rx, bit);
  }
  // Parity bit 32 is a deliberate exception: selecting it is always a parity fault.
  // A correctly rewritten word (not a physical one-bit line corruption) has odd parity recalculated.
  const requestedPositions = [...positions].sort((a, b) => a - b);
  const correctedMode = Boolean(recomputeParity) && !positions.includes(32);
  const beforeParity = (rx >>> 31) & 1;
  if (correctedMode) rx = withOddParity(rx & 0x7fffffff) >>> 0;
  const parityAdjusted = correctedMode && ((rx >>> 31) & 1) !== beforeParity;
  const actualPositions = Array.from({ length: 32 }, (_, i) => i + 1).filter(
    bit => ((reference ^ rx) >>> (bit - 1)) & 1
  );
  const original = decodeTeachingWord(reference),
    received = decodeTeachingWord(rx);
  const fields = Array.from(new Set(requestedPositions.map(fieldAtBit)));
  const comparison = wireCompare(reference, rx);
  const missed = received.word.parityValid && actualPositions.some(bit => bit <= 31);
  const receiverVerdict = !received.word.parityValid
    ? 'PARITY_ERROR'
    : received.reading.accepted
      ? 'PARITY_PASSED_CONTENT_CHANGED'
      : 'PARITY_PASSED_CONTENT_UNINTERPRETABLE';
  let hypothetical = null;
  if (!received.word.parityValid && positions.some(bit => bit !== 32)) {
    // Educational-only: repair ONLY the parity bit on a TEMPORARY COPY so learners
    // can observe the semantics of changed field bits. Never replace the actual RX.
    const parityCorrectedCopy = withOddParity(rx & 0x7fffffff);
    const hypotheticalReport = decodeTeachingWord(parityCorrectedCopy);
    hypothetical = {
      reading: hypotheticalReport.reading,
      word: hypotheticalReport.word,
      calculation: hypotheticalReport.calculation
    };
  }
  const affected = fields.map(f => TARGET_FIELDS[f].help).join(' ');
  const status = !received.word.parityValid
    ? '홀수 패리티 오류 검출 → 실제 수신 해석 거부'
    : correctedMode
      ? '내용 변경 후 홀수 패리티 정상 → 형식 검사 통과, 기준값 대조로만 변경 확인'
      : '홀수 패리티는 정상 → 송신 기준과 달라졌어도 단순 패리티만으로는 검출 불가';
  return {
    reference: reference >>> 0,
    rx,
    positions: actualPositions,
    requestedPositions,
    parityRecomputed: correctedMode,
    parityAdjusted,
    fields,
    original,
    received,
    comparison,
    status,
    receiverVerdict,
    missed,
    hypothetical,
    affected,
    txDescription: descWord(original.word),
    rxDescription: descWord(received.word),
    txBits: bitsOf(reference, 32),
    rxBits: bitsOf(rx, 32)
  };
}
