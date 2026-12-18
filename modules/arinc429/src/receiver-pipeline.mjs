// ARINC 429 receiver rules: parity, label, SSM, range, rate of change, timing (RULES, receive).
import { decode429, getIcd, readIcdBnr } from './nasa429.mjs';
export const RULE_VERSION = 'receiver-3.0.0';
const rows = [
  ['PARITY_ERROR', '32비트 홀수 패리티', 'raw32', '비트 손상 위치나 고장 부품은 알 수 없음'],
  [
    'UNKNOWN_LABEL',
    '채널 ICD에 Label 없음',
    'bus,label,ICD',
    '미등록은 실제 장비의 오류라는 증거가 아님'
  ],
  [
    'UNMAPPED_ICD',
    '현재 SDI에 대응하는 ICD 없음',
    'bus,label,sdi,ICD',
    'SDI 라우팅 정책의 위반과 구분'
  ],
  [
    'SDI_POLICY_MISMATCH',
    '명시된 SDI 정책 위반',
    'SDI,declared routing policy',
    'SDI와 BNR 비트가 겹치면 평가 불가'
  ],
  [
    'SSM_FAILURE_WARNING',
    'BNR 송신 상태: Failure Warning',
    'BNR,SSM',
    '상태 표시만으로 물리 장비 고장을 확정하지 않음'
  ],
  ['SSM_NO_COMPUTED_DATA', 'BNR 송신 상태: No Computed Data', 'BNR,SSM', '링크 손상의 증거가 아님'],
  [
    'SSM_FUNCTIONAL_TEST',
    'BNR 송신 상태: Functional Test',
    'BNR,SSM',
    '항공기 소비자 사용 정책은 별도'
  ],
  [
    'ICD_RANGE_VIOLATION',
    '명시된 공학 단위 범위 밖',
    'value,unit,min,max,provenance',
    'USER_ASSUMPTION은 항공기 허용 한계가 아님'
  ],
  [
    'RATE_OF_CHANGE_ANOMALY',
    '명시된 단위/시간 변화율 초과',
    'accepted previous signal,clock,limit',
    '휴리스틱이며 seek 경계나 다른 신호를 비교하지 않음'
  ],
  [
    'STALE_OR_MISSING_UPDATE',
    '예정 갱신 시각에 수신 없음',
    'active arrival timeline,schedule',
    '워드 검사와 별도 사건; pause/seek/end는 누락 아님'
  ],
  [
    'DATA_FIELD_OR_FORMAT_INVALID',
    'ICD가 선언한 금지 데이터 패턴',
    'ICD.forbiddenDataPatterns',
    '선언이 없으면 특이 값만으로 오류라 하지 않음'
  ]
];
export const RULES = Object.freeze(
  rows.map(([code, explanation, inputs, limits], priority) =>
    Object.freeze({ code, explanation, inputs, limits, priority, version: RULE_VERSION })
  )
);
export function immutable(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(immutable);
    Object.freeze(value);
  }
  return value;
}
const clone = x => JSON.parse(JSON.stringify(x));
export const signalKey = (channel, word) =>
  [channel.bus, channel.equipment ?? '', word.label, word.sdi].join('|');
const provenance = p =>
  p &&
  typeof p.source === 'string' &&
  p.source.length > 0 &&
  typeof p.version === 'string' &&
  p.version.length > 0;
/** Inference receives only received bits, declared channel, clock, accepted prior verdict, policies and ICD.
 * All additional properties (including experiment annotations) are discarded. No source row/reference is accepted. */
export function receive({ rawHex, channel = {}, clock = {}, previous = null, policies = {} }, icd) {
  const c = { bus: Number(channel.bus), equipment: String(channel.equipment ?? '') };
  const time = {
    seconds: Number.isFinite(clock.seconds) ? clock.seconds : null,
    timebase: String(clock.timebase ?? 'unknown'),
    epoch: String(clock.epoch ?? '')
  };
  let word;
  try {
    word = decode429(
      Number.isInteger(rawHex) && rawHex >= 0 && rawHex <= 0xffffffff
        ? rawHex.toString(16).padStart(8, '0')
        : rawHex
    );
  } catch {
    return immutable({
      version: RULE_VERSION,
      channel: c,
      clock: time,
      word: null,
      rules: [],
      symptoms: ['RAW_HEX_INVALID'],
      verdict: 'REJECTED',
      accepted: false,
      usable: false,
      status: 'RAW_HEX_INVALID',
      value: null,
      unit: null
    });
  }
  const candidate = getIcd(icd, c.bus, word.label, word.sdi) ?? null;
  const definition =
    candidate && (!c.equipment || candidate.equipment === c.equipment) ? candidate : null;
  const known = [...icd.values()].some(
    d =>
      Number(d.bus) === c.bus &&
      d.label === word.label &&
      (!c.equipment || d.equipment === c.equipment)
  );
  const reading = definition?.format === 'BNR' ? readIcdBnr(word.raw, definition) : null,
    key = signalKey(c, word);
  const configured = policies.signals?.[key] ?? policies;
  const checks = new Map();
  const set = (code, state, evidence = {}, source = 'ARINC_ODD_PARITY_OR_PUBLISHER_ICD') =>
    checks.set(code, { code, state, evidence, source });
  set('PARITY_ERROR', word.oddParity ? 'PASS' : 'VIOLATION', {
    oddParity: word.oddParity,
    hex: word.hex
  });
  set('UNKNOWN_LABEL', known ? 'PASS' : 'VIOLATION', { bus: c.bus, label: word.label });
  set('UNMAPPED_ICD', definition ? 'PASS' : known ? 'VIOLATION' : 'NOT_ASSESSABLE', {
    sdi: word.sdi,
    icdFile: definition?.icdFile ?? null
  });
  const sdi = configured.sdi,
    overlap = definition && definition.msb - definition.length + 1 < 10;
  if (provenance(sdi) && Array.isArray(sdi.allowed) && definition && !overlap)
    set(
      'SDI_POLICY_MISMATCH',
      sdi.allowed.includes(word.sdi) ? 'PASS' : 'VIOLATION',
      { actual: word.sdi, allowed: sdi.allowed, policyVersion: sdi.version },
      sdi.source
    );
  else
    set('SDI_POLICY_MISMATCH', 'NOT_ASSESSABLE', {
      reason: overlap ? 'BNR/SDI 영역 중첩' : '명시된 SDI 정책 또는 매핑 없음'
    });
  for (const [n, code] of [
    'SSM_FAILURE_WARNING',
    'SSM_NO_COMPUTED_DATA',
    'SSM_FUNCTIONAL_TEST'
  ].entries())
    set(
      code,
      definition?.format !== 'BNR' ? 'NOT_ASSESSABLE' : word.ssm === n ? 'VIOLATION' : 'PASS',
      { ssm: word.ssm, format: definition?.format ?? 'unknown' }
    );
  const range = configured.range;
  if (
    reading &&
    provenance(range) &&
    range.unit === definition.unit &&
    Number.isFinite(range.min) &&
    Number.isFinite(range.max) &&
    range.min <= range.max
  )
    set(
      'ICD_RANGE_VIOLATION',
      reading.value < range.min || reading.value > range.max ? 'VIOLATION' : 'PASS',
      {
        value: reading.value,
        min: range.min,
        max: range.max,
        unit: range.unit,
        policyVersion: range.version
      },
      range.source
    );
  else set('ICD_RANGE_VIOLATION', 'NOT_ASSESSABLE', { reason: '단위와 출처가 확인된 범위 없음' });
  const rate = configured.rate,
    dt = time.seconds - previous?.clock?.seconds;
  if (
    reading &&
    previous?.accepted &&
    previous.key === key &&
    previous.unit === definition.unit &&
    previous.clock?.epoch === time.epoch &&
    previous.clock?.timebase === time.timebase &&
    time.seconds !== null &&
    previous.clock.seconds !== null &&
    dt > 0 &&
    provenance(rate) &&
    rate.unit === definition.unit &&
    rate.timebase === time.timebase &&
    Number.isFinite(rate.maxPerSecond) &&
    rate.maxPerSecond >= 0
  ) {
    const actual = Math.abs(reading.value - previous.value) / dt;
    set(
      'RATE_OF_CHANGE_ANOMALY',
      actual > rate.maxPerSecond ? 'VIOLATION' : 'PASS',
      {
        actual,
        maxPerSecond: rate.maxPerSecond,
        dt,
        unit: rate.unit,
        previousValue: previous.value,
        value: reading.value,
        policyVersion: rate.version
      },
      rate.source
    );
  } else
    set('RATE_OF_CHANGE_ANOMALY', 'NOT_ASSESSABLE', {
      reason: '동일 신호의 실제 수용값/시간 기준/정책 부족'
    });
  set('STALE_OR_MISSING_UPDATE', 'NOT_ASSESSABLE', { reason: '별도 수신 시각 사건으로 검사' });
  const patterns = definition?.forbiddenDataPatterns;
  if (Array.isArray(patterns) && patterns.length)
    set(
      'DATA_FIELD_OR_FORMAT_INVALID',
      patterns.some(p => ((word.raw >>> 0) & (p.mask >>> 0)) >>> 0 === p.value >>> 0)
        ? 'VIOLATION'
        : 'PASS',
      { patterns, icdFile: definition.icdFile }
    );
  else set('DATA_FIELD_OR_FORMAT_INVALID', 'NOT_ASSESSABLE', { reason: 'ICD에 금지 패턴 미선언' });
  const rules = RULES.map(r => ({
    ...r,
    ...checks.get(r.code),
    ...(policies.enabled?.[r.code] === false ? { state: 'DISABLED' } : {})
  }));
  const symptoms = rules.filter(r => r.state === 'VIOLATION').map(r => r.code),
    hard = symptoms.some(s => !['ICD_RANGE_VIOLATION', 'RATE_OF_CHANGE_ANOMALY'].includes(s));
  const assessed = rules.some(r => r.state === 'PASS' || r.state === 'VIOLATION'),
    verdict = hard
      ? 'REJECTED'
      : symptoms.length
        ? 'ACCEPTED_WITH_WARNING'
        : assessed
          ? 'ACCEPTED'
          : 'NOT_ASSESSABLE';
  return immutable({
    previousEvidence:
      previous?.accepted && previous.word
        ? { rawHex: previous.word.hex, channel: previous.channel, clock: previous.clock }
        : null,
    version: RULE_VERSION,
    key,
    channel: c,
    clock: time,
    word: clone(word),
    definition: definition ? clone(definition) : null,
    reading,
    value: reading?.value ?? null,
    unit: definition?.unit ?? null,
    rules,
    symptoms,
    verdict,
    accepted: verdict === 'ACCEPTED' || verdict === 'ACCEPTED_WITH_WARNING',
    usable: verdict === 'ACCEPTED',
    status: symptoms[0] ?? 'ACCEPT',
    sdiRole: overlap ? 'ICD BNR/SDI 중첩 · 라우팅 미확인' : '명시 정책만 적용',
    icdLayout: overlap ? '출판 ICD 원본 중첩 할당 보존' : '출판 ICD BNR 할당',
    limits: '현재 검사에 의한 수용이며 실제 값의 정확성·하드웨어 원인·항공기 위험도를 증명하지 않음'
  });
}
