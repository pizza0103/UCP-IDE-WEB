// ARINC 429: prepared fault scenarios used by the advanced tools.
import { decode429, getIcd } from './nasa429.mjs';
export const PACK = {
  version: 'field-timing-3.0.0',
  seed: 4290303,
  origin: 'SYNTHETIC_INJECTION',
  policy: '추가 시나리오 · 기존3550 불변',
  demos: [
    ['valid-label', '다른 유효 Label · 의미 재해석'],
    ['unknown-label', '미등록 Label'],
    ['data-low', 'Data 최하위 유효 비트'],
    ['data-high', 'Data 상위 비트'],
    ['data-sign', 'Data 부호 비트'],
    ['ssm-failure', 'SSM 고장 경고 (Failure Warning)'],
    ['ssm-ncd', 'SSM 계산값 없음'],
    ['ssm-test', 'SSM 기능 시험'],
    ['sdi-no-policy', 'SDI 변경 · 라우팅 정책 없음'],
    ['sdi-policy', 'SDI 변경 · USER_ASSUMPTION 정책'],
    ['parity', '패리티 비트만 손상'],
    ['even', '두 Data 비트 변경 · 패리티 통과'],
    ['even-range', '두 비트 변경 · 가정 범위로 검출'],
    ['gap', '누락 갱신 · 별도 시각 사건'],
    ['pause', '일시정지 음성 대조'],
    ['seek', '시간 이동 음성 대조'],
    ['end', '기록 종료 음성 대조']
  ]
};
export function demoRequest(row, id, icd) {
  const w = decode429(row.raw_hex),
    bus = Number(row.bus_index_0based),
    spec = getIcd(icd, bus, w.label, w.sdi),
    q = { mode: 'SEMANTIC', field: 'DATA', choice: 'low' },
    policies = {};
  if (id === 'valid-label') {
    const other = [...icd.values()].find(
      d => d.bus === bus && d.label !== w.label && (d.sdi === null || d.sdi === w.sdi)
    );
    if (!other) throw Error('OTHER_VALID_LABEL_UNAVAILABLE');
    Object.assign(q, { field: 'LABEL', value: other.label });
  } else if (id === 'unknown-label') {
    let v = 0;
    while ([...icd.values()].some(d => d.bus === bus && parseInt(d.label, 8) === v)) v++;
    Object.assign(q, { field: 'LABEL', value: v.toString(8).padStart(3, '0') });
  } else if (id.startsWith('data-')) q.choice = id.slice(5);
  else if (id.startsWith('ssm-'))
    Object.assign(q, { field: 'SSM', value: id === 'ssm-failure' ? 0 : id === 'ssm-ncd' ? 1 : 2 });
  else if (id.startsWith('sdi-')) {
    Object.assign(q, { field: 'SDI', value: (w.sdi + 1) % 4 });
    if (id === 'sdi-policy')
      policies.sdi = { source: 'USER_ASSUMPTION', version: PACK.version, allowed: [w.sdi] };
  } else if (id === 'parity')
    Object.assign(q, { field: 'PARITY', mode: 'TRANSMISSION', value: 'invalid' });
  else if (id.startsWith('even')) {
    Object.assign(q, { choice: 'even', mode: 'TRANSMISSION' });
    if (id === 'even-range') {
      if (!spec) throw Error('ICD_REQUIRED');
      const shift = spec.msb - spec.length + 1;
      let signed = (w.raw >>> shift) & (2 ** spec.length - 1);
      if (signed >= 2 ** (spec.length - 1)) signed -= 2 ** spec.length;
      const v = spec.coefficient0 + signed * spec.coefficient1;
      policies.range = {
        source: 'USER_ASSUMPTION',
        version: PACK.version,
        unit: spec.unit,
        min: v - Math.abs(spec.coefficient1) / 2,
        max: v + Math.abs(spec.coefficient1) / 2
      };
    }
  } else if (['gap', 'pause', 'seek', 'end'].includes(id))
    return {
      timing: id,
      policies: {
        schedule: {
          source: 'USER_ASSUMPTION',
          version: PACK.version,
          timebase: 'recording',
          periodSeconds: 1
        }
      }
    };
  else throw Error('DEMO_UNKNOWN');
  return { ...q, policies, demo: id };
}
