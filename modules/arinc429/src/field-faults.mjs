// ARINC 429: changes chosen bits of a word (fault injection) and re-checks it.
import { evaluate } from './evaluator.mjs';
import { decode429, reverseByte, getIcd } from './nasa429.mjs';
import { detectWord } from './receiver.mjs';
import { changedBits } from './diagnostics.mjs';
const hex = n => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
export function oddParity(raw) {
  let w = raw & 0x7fffffff,
    n = 0;
  for (let i = 0; i < 31; i++) n += (w >>> i) & 1;
  return (w | ((n % 2 === 0 ? 1 : 0) << 31)) >>> 0;
}
export function mutateWord(rawHex, q, icd, context) {
  const w = decode429(rawHex);
  let raw = w.raw;
  const spec = getIcd(icd, Number(context.bus), w.label, w.sdi);
  q = {
    ...q,
    mode:
      { TRANSMISSION_CORRUPTION: 'TRANSMISSION', VALID_PARITY_SEMANTIC_FAULT: 'SEMANTIC' }[
        q.mode
      ] ?? q.mode
  };
  if (!['TRANSMISSION', 'SEMANTIC'].includes(q.mode)) throw Error('INJECTION_MODE_INVALID');
  if (q.field === 'PARITY' && q.mode === 'SEMANTIC') throw Error('PARITY_MODE_INCOMPATIBLE');
  if (q.field === 'LABEL') {
    if (!/^[0-7]{1,3}$/.test(String(q.value)) || parseInt(q.value, 8) > 255)
      throw Error('OCTAL_LABEL_INVALID');
    raw = ((raw & 0xffffff00) | reverseByte(parseInt(q.value, 8))) >>> 0;
  } else if (q.field === 'SDI' || q.field === 'SSM') {
    const v = Number(q.value);
    if (!Number.isInteger(v) || v < 0 || v > 3) throw Error('FIELD_VALUE_OUT_OF_RANGE');
    const shift = q.field === 'SDI' ? 8 : 29;
    raw = ((raw & ~(3 << shift)) | (v << shift)) >>> 0;
  } else if (q.field === 'DATA') {
    if (!spec) throw Error('DATA_ICD_REQUIRED');
    const low = Math.max(11, spec.msb - spec.length + 2),
      high = Math.min(29, spec.msb + 1);
    const bit =
      q.choice === 'sign'
        ? high
        : q.choice === 'high'
          ? high - 1
          : q.choice === 'low' || q.choice === 'even'
            ? low
            : Number(q.bit);
    if (!Number.isInteger(bit) || bit < low || bit > high) throw Error('DATA_BIT_OUTSIDE_ICD');
    raw = (raw ^ (1 << (bit - 1))) >>> 0;
    if (q.choice === 'even') {
      if (bit + 1 > high) throw Error('TWO_DATA_BITS_REQUIRED');
      raw = (raw ^ (1 << bit)) >>> 0;
    }
  } else if (q.field === 'PARITY')
    raw = q.value === 'valid' ? oddParity(raw) : (oddParity(raw) ^ 0x80000000) >>> 0;
  else throw Error('UNKNOWN_FIELD');
  if (q.mode === 'SEMANTIC') raw = oddParity(raw);
  return {
    hex: hex(raw),
    bits: changedBits(rawHex, hex(raw)),
    field: q.field,
    mode: q.mode,
    groundTruth: { ...q }
  };
}
export function runExperiment(row, q, icd) {
  const context = {
      bus: Number(row.bus_index_0based),
      equipment: row.equipment_id,
      clock: {
        seconds: Number(row.time_seconds_relative),
        timebase: 'recording',
        epoch: String(q.epoch ?? '')
      },
      policies: q.policies ?? {}
    },
    mutation = mutateWord(row.raw_hex, q, icd, context);
  q = { ...q, mode: mutation.mode };
  const received = detectWord(mutation.hex, context, icd); // Freeze receiver before any reference comparison.
  const original = detectWord(row.raw_hex, { ...context, policies: {} }, icd);
  const same =
    original.definition &&
    received.definition &&
    original.definition.name === received.definition.name &&
    original.definition.equipment === received.definition.equipment &&
    original.unit === received.unit;
  const delta =
    same && Number.isFinite(original.value) && Number.isFinite(received.value)
      ? received.value - original.value
      : null;
  const changedWord = decode429(mutation.hex),
    oracleDefinition = getIcd(icd, context.bus, changedWord.label, changedWord.sdi),
    enabled = code => q.policies?.enabled?.[code] !== false;
  const oraclePolicy =
    q.policies?.signals?.[
      [context.bus, context.equipment, changedWord.label, changedWord.sdi].join('|')
    ] ??
    q.policies ??
    {};
  const expectedObservable =
    (q.mode === 'TRANSMISSION' && mutation.bits.length % 2 === 1 && enabled('PARITY_ERROR')) ||
    (!oracleDefinition && (enabled('UNKNOWN_LABEL') || enabled('UNMAPPED_ICD'))) ||
    (q.field === 'SSM' &&
      Number(q.value) !== 3 &&
      enabled(
        ['SSM_FAILURE_WARNING', 'SSM_NO_COMPUTED_DATA', 'SSM_FUNCTIONAL_TEST'][Number(q.value)]
      )) ||
    (Boolean(oraclePolicy.range) && enabled('ICD_RANGE_VIOLATION')) ||
    (q.field === 'SDI' &&
      oraclePolicy.sdi &&
      enabled('SDI_POLICY_MISMATCH') &&
      oracleDefinition &&
      oracleDefinition.msb - oracleDefinition.length + 1 >= 10);
  const evaluation = evaluate(received, {
    changed: mutation.bits.length > 0,
    detectability: expectedObservable ? 'DETECTABLE' : 'UNOBSERVABLE',
    field: q.field,
    mode: q.mode,
    originalHex: row.raw_hex,
    modifiedHex: mutation.hex,
    bits: mutation.bits,
    demo: q.demo ?? null
  });
  const outcome =
    mutation.bits.length === 0
      ? 'NO_CHANGE'
      : received.symptoms.length
        ? 'DETECTED'
        : 'NOT_DETECTED';
  const effect = !received.definition
    ? '신호 식별 불가'
    : !received.usable
      ? '수신 데이터 사용 차단'
      : delta !== null && delta !== 0
        ? '유효 형식으로 수치 변경 수용'
        : !same
          ? '파라미터 의미 변경'
          : '형식 수용 · 의미/할당 별도 확인';
  return {
    evaluation,
    policies: q.policies ?? {},
    sameParameter: Boolean(same),
    original,
    received,
    originalHex: row.raw_hex,
    injected: mutation.hex,
    bits: mutation.bits,
    field: q.field,
    mode: q.mode,
    outcome,
    delta,
    context,
    groundTruth: mutation.groundTruth,
    origin: 'SYNTHETIC_INJECTION',
    sourceRecord: Number(row.record_index),
    time: Number(row.time_seconds_relative),
    impact: effect,
    diagnosis: received.symptoms.includes('PARITY_ERROR')
      ? '홀수 패리티 위반은 검출했으나 손상 위치나 고장 부품을 확정할 수 없음'
      : received.accepted
        ? '독립 참조·허용 범위·SDI 할당이 없으면 잘못된 유효 워드를 검출하지 못할 수 있음'
        : '수신기 증상 확인 · 항공기 고장 원인은 확정하지 않음',
    risk: '운용 위험도 평가 자료 부족 · 소비자 로직/갱신율/허용 한계/중복성 미제공'
  };
}
