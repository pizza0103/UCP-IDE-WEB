// Read-only record inspectors: show evidence from the existing incremental scanner.
// No new diagnostic classifications and no mutation of replay state.
import {
  rs232Recovery,
  AIS_FIELDS,
  AIS_LIMITS,
  AIS_SOURCE,
  aisRangeFaults
} from '../core/uart-recovery.js';
import { parseCSV } from '../data/data-hub.js';
const esc = value =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export const binary = (num, width) =>
  Number.isInteger(Number(num)) && Number(num) >= 0
    ? Number(num).toString(2).padStart(width, '0')
    : '—';
export function canIdValue(text) {
  const s = String(text ?? '').trim();
  return /^(?:0x)?[0-9a-fA-F]{1,8}$/.test(s) ? parseInt(s.replace(/^0x/i, ''), 16) : null;
}
export const canIdBits = text => {
  const id = canIdValue(text);
  return id === null ? '해석 불가' : `0b${binary(id, 11)}${id > 0x7ff ? ' (11비트 초과)' : ''}`;
};
export const canDlcBits = value =>
  Number.isInteger(Number(value)) && Number(value) >= 0
    ? `0b${binary(Number(value), 4)}`
    : '해석 불가';
export function canDataBytes(text) {
  const s = String(text ?? '').replace(/\s/g, '');
  return /^(?:[A-Fa-f0-9]{2})*$/.test(s)
    ? (s.match(/.{2}/g) || []).map(x => parseInt(x, 16))
    : null;
}
export const byteBits = bytes =>
  bytes
    ?.map(
      (v, i) =>
        `<div class="csv-bit-row"><span>BYTE ${i + 1}</span><code>0b${binary(v, 8)}</code><span>bit7 → bit0</span></div>`
    )
    .join('') || '<span class="csv-muted">DATA 바이트 없음 (DLC=0 또는 미제공)</span>';
const names = {
  CHECKSUM_ERROR: '체크섬 불일치',
  SENTENCE_FORMAT_ERROR: '문장 구조 오류',
  FIELD_FORMAT_ERROR: '필드 개수/구조 오류',
  VALUE_OUT_OF_RANGE: '측정값 범위 이탈',
  SEQUENCE_GAP: '순번 불연속',
  FRAMING_ERROR: 'CSV 수신기가 보고한 프레이밍 오류',
  CAN_ID_INVALID: '11비트 ID 범위 오류',
  DLC_MISMATCH: 'DLC와 DATA 길이 불일치',
  COUNTER_SEQUENCE_ERROR: '애플리케이션 카운터 불연속',
  TIMING_GAP: '기대 주기 초과',
  CSV_STRUCTURE_ERROR: 'CSV 구조 오류'
};
const explanations = {
  CHECKSUM_ERROR:
    '송신 문장 XOR 또는 애플리케이션 체크섬의 계산값과 기록된 값이 다릅니다. CAN의 애플리케이션 체크섬은 물리 CAN CRC가 아닙니다.',
  SENTENCE_FORMAT_ERROR: '문장이 $로 시작하고 * 뒤에 2자리 체크섬이 있어야 합니다.',
  FIELD_FORMAT_ERROR: 'AIS 문장에는 원본 AIS CSV의 15개 열 값이 순서대로 필요합니다.',
  VALUE_OUT_OF_RANGE:
    '값이 AIS 정의 범위(위도 ±90°, 경도 ±180°, SOG 0~102.2 kn, COG 0~359.9°, Heading 0~359°, MMSI 9자리)를 벗어났습니다.',
  SEQUENCE_GAP: '이전 수신 순번에서 기대한 다음 번호와 실제 번호가 다릅니다.',
  FRAMING_ERROR:
    'CSV의 RX 상태 필드가 프레이밍 오류를 보고했으며 실제 UART 비트/전압을 측정한 결과는 아닙니다.',
  CAN_ID_INVALID: '선택한 Classical CAN 형식은 표준 11비트 ID만 허용합니다.',
  DLC_MISMATCH: 'DLC에 기록된 길이와 DATA의 바이트 수가 서로 다릅니다.',
  COUNTER_SEQUENCE_ERROR:
    'FLT_PWR(ID 0x050) DATA 바이트 6의 4비트 카운터가 직전 프레임에서 mod 16으로 1 증가하지 않았습니다. 프레임 손실 또는 카운터 손상입니다.',
  TIMING_GAP: '원본 타임스탬프 간격이 CSV에서 정의한 주기의 2.5배를 초과했습니다.',
  CSV_STRUCTURE_ERROR: 'CSV 구조 검사에서 오류가 보고됐습니다.'
};
// Scanner evidence is text; convert embedded hexadecimal tokens to binary for CAN.
export const binaryEvidence = text =>
  String(text ?? '').replace(
    /0x([0-9a-f]+)/gi,
    (_, hex) => '0b' + binary(parseInt(hex, 16), Math.max(4, hex.length * 4))
  );
const verdict = (faults, reference) =>
  faults?.length
    ? '<strong class="csv-inspect-error">DETECTED · 검사 규칙에서 오류 검출</strong>'
    : reference?.length
      ? '<strong class="csv-inspect-unknown">NOT_VERIFIABLE · 일부 검사 근거 없음</strong>'
      : '<strong class="csv-inspect-ok">CSV 필드 검사 통과 · 물리층 미검증</strong>';
// Educational, read-only *explanations* based on scanner evidence and recorded fields.
// This is NOT a second detector. Never infer wire-level CRC, UART framing or timing
// if the original capture does not provide them.
const proofLine = (label, value, { bad = false } = {}) =>
  `<span>${esc(label)}</span><code class="${bad ? 'csv-inspect-error' : ''}">${esc(value)}</code>`;
const proofBlock = (title, lines, note = '') =>
  `<section class="csv-proof"><b>${esc(title)}</b><div class="csv-proof-grid">${lines.join('')}</div>${note ? `<p class="csv-muted">${esc(note)}</p>` : ''}</section>`;
function compareBits(expected, captured, width) {
  if (!Number.isInteger(expected) || !Number.isInteger(captured)) return '';
  return proofLine('다른 비트 · XOR 차이', `0b${binary(expected ^ captured, width)}`, {
    bad: expected !== captured
  });
}
export function faultProof(f, protocol, row) {
  const note = String(f?.evidence || '');
  if (protocol === 'RS-232') {
    if (f.type === 'CHECKSUM_ERROR') {
      const m = String(row?.sentence || '').match(/^\$([^*\r\n]*)\*([0-9a-fA-F]{2})$/);
      if (!m) return '';
      const captured = parseInt(m[2], 16),
        expected = [...m[1]].reduce((v, c) => v ^ c.charCodeAt(0), 0);
      return proofBlock(
        'AIS 문장 XOR 계산 비교',
        [
          proofLine('기록된 체크섬 (*HH)', `0b${binary(captured, 8)}`, {
            bad: captured !== expected
          }),
          proofLine('계산한 체크섬 ($…* 사이 ASCII XOR)', `0b${binary(expected, 8)}`),
          compareBits(expected, captured, 8)
        ],
        '계산 대상은 $와 * 사이의 원문 문자입니다. 실제 UART 물리 계층에서 측정한 값이 아닙니다.'
      );
    }
    if (f.type === 'SEQUENCE_GAP') {
      const m = note.match(/Sequence expected\s+(-?\d+),\s*received\s+(-?\d+)/i);
      if (m)
        return proofBlock(
          '수신 순번 연속성 비교',
          [proofLine('기대 순번', m[1]), proofLine('관측 순번', m[2], { bad: m[1] !== m[2] })],
          '같은 CSV 스트림에서 앞서 검사한 유효 seq를 기준으로 계산했습니다.'
        );
    }
    if (f.type === 'FRAMING_ERROR')
      return proofBlock(
        'CSV 보고 상태 확인',
        [
          proofLine('CSV RX 상태', row?.rx_status || '미제공', { bad: true }),
          proofLine('근거 구분', 'LOG_REPORTED (데이터 필드 보고)')
        ],
        'UART 시작/정지 비트를 캡처한 것이 아니므로 파형에서 프레이밍 오류를 검증했다고 볼 수 없습니다.'
      );
    if (f.type === 'SENTENCE_FORMAT_ERROR')
      return proofBlock(
        '문장 구조 비교',
        [
          proofLine('필요한 구조', '$BODY*HH'),
          proofLine('기록된 문장', row?.sentence ?? '없음', { bad: true })
        ],
        '체크섬 계산에 필요한 * 뒤 2자리 HEX의 존재부터 확인해야 합니다.'
      );
    if (f.type === 'VALUE_OUT_OF_RANGE')
      return '<p class="csv-proof-hint">아래 MMSI / 위도 / 경도 / SOG / COG / Heading 비교에서 빨간색으로 표시된 값과 허용 범위를 직접 확인하세요.</p>';
  }
  if (protocol === 'CAN') {
    if (f.type === 'CHECKSUM_ERROR') {
      const m = note.match(/expected 0x([0-9a-f]+)\s*\/\s*captured 0x([0-9a-f]+)/i);
      if (m) {
        const expected = parseInt(m[1], 16),
          captured = parseInt(m[2], 16);
        return proofBlock(
          'FLT_PWR 애플리케이션 체크섬 (DATA 바이트 7 = 바이트 0~6의 XOR, flight_can.dbc)',
          [
            proofLine('기대 체크섬', `0b${binary(expected, 8)}`),
            proofLine('기록된 체크섬', `0b${binary(captured, 8)}`, { bad: expected !== captured }),
            compareBits(expected, captured, 8)
          ],
          'DBC에 정의된 응용 계층 체크섬입니다. 물리 CAN 프레임의 CRC-15와는 다른 필드입니다.'
        );
      }
    }
    if (f.type === 'COUNTER_SEQUENCE_ERROR') {
      const m = note.match(/expected\s+(\d+),\s*received\s+(\d+)/i);
      const bytes = canDataBytes(row?.data_hex);
      if (m) {
        const expected = Number(m[1]),
          observed = Number(m[2]);
        const captured = bytes?.length === 8 ? bytes[6] & 15 : null;
        return proofBlock(
          'FLT_PWR 카운터 연속성 (DATA 바이트 6 bit3~bit0, flight_can.dbc COUNTER)',
          [
            proofLine('기대 카운터', `0b${binary(expected, 4)}`),
            proofLine('관측 카운터', `0b${binary(observed, 4)}`, { bad: expected !== observed }),
            proofLine(
              '원본 DATA 바이트 6 bit3~bit0',
              captured === null ? '바이트 미제공' : `0b${binary(captured, 4)}`
            ),
            compareBits(expected, observed, 4)
          ],
          '직전 0x050 프레임의 카운터에서 (이전값 + 1) mod 16을 기대합니다.'
        );
      }
    }
    if (f.type === 'CAN_ID_INVALID') {
      const id = canIdValue(row?.can_id);
      return proofBlock(
        '표준 CAN 11비트 허용 범위',
        [
          proofLine('최대 허용 ID', '0b11111111111 (11비트)'),
          proofLine(
            '기록된 ID',
            id === null ? '인코딩 불가' : `0b${binary(id, Math.max(11, id.toString(2).length))}`,
            { bad: true }
          )
        ],
        '현재 CSV 프로파일은 11비트 ID만 허용합니다. 확장 CAN ID로 재해석하지 않습니다.'
      );
    }
    if (f.type === 'DLC_MISMATCH') {
      const dlc = Number(row?.dlc),
        bytes = canDataBytes(row?.data_hex);
      return proofBlock(
        'DLC와 실제 DATA 길이 비교',
        [
          proofLine(
            'DLC 기록 값',
            Number.isInteger(dlc) && dlc >= 0 ? `0b${binary(dlc, 4)}` : '해석 불가',
            { bad: !Number.isInteger(dlc) || dlc < 0 || dlc > 8 }
          ),
          proofLine('DATA 실제 바이트 수', bytes ? `0b${binary(bytes.length, 4)}` : '해석 불가', {
            bad: !bytes || bytes.length !== dlc
          })
        ],
        'DLC는 DATA 바이트 개수 필드입니다. 현재 Classical CAN 프로파일에서는 0~8바이트만 유효합니다.'
      );
    }
    if (f.type === 'TIMING_GAP') {
      const m = note.match(/Observed\s+([0-9.]+)ms\s*>\s*expected\s+([0-9.]+)ms/i);
      if (m)
        return proofBlock(
          '동일 CAN ID의 메시지 주기 검사',
          [
            proofLine('기록된 시간 간격', `${m[1]} ms`, { bad: true }),
            proofLine('검출 기준 상한', `${m[2]} ms`),
            proofLine('CSV 설정 주기', `${esc(row?.expected_period_ms ?? '—')} ms`)
          ],
          '이전 동일 ID 레코드와의 차이이며, CSV가 제공한 주기의 2.5배를 검출 임계값으로 사용합니다.'
        );
    }
  }
  return '';
}
export function faultEvidence(faults = [], reference = [], protocol = 'RS-232', row = null) {
  const observations = [
    ...faults.map(f => ({ ...f, _style: 'error' })),
    ...reference.map(f => ({ ...f, _style: 'unknown' }))
  ];
  return `<h4>① 검사 판정 및 계산 근거</h4>${verdict(faults, reference)}${observations.length ? observations.map(f => `<div class="csv-fault ${f._style}"><b>${esc(f.type)} · ${esc(names[f.type] || f.type)}</b><p>${esc(explanations[f.type] || '검사 엔진이 기록한 원인 근거를 확인하세요.')}</p>${faultProof(f, protocol, row)}<p><strong>원래 검사 근거:</strong> ${esc(protocol === 'CAN' ? binaryEvidence(f.evidence) : f.evidence)}</p><small>근거 출처: ${esc(f.provenance || 'CSV_DERIVED')} · 원본 행 ${esc(f.meta?.row ?? '—')}</small></div>`).join('') : '<p class="csv-muted">현재 설정된 검사 규칙으로 검출된 이벤트는 없습니다. 검출하지 못한 물리적 오류까지 없다는 의미는 아닙니다.</p>'}`;
}
// The sender's telemetry record, needed to show what a retransmission would carry. Loaded once, on first need.
let senderRecords = null,
  senderLoad = null;
export function aisSenderRecords() {
  senderLoad ??= fetch('./verification/fixtures/' + AIS_SOURCE)
    .then(r => (r.ok ? r.text() : Promise.reject(Error('HTTP_' + r.status))))
    .then(t => {
      senderRecords = parseCSV(t.replace(/^﻿/, '')).records;
    })
    .catch(() => {
      senderRecords = [];
    });
  return senderLoad.then(() => senderRecords);
}
export function rs232RecoveryFor(row, previous, faults, onReady) {
  if (!faults?.length) return null;
  if (senderRecords) return rs232Recovery({ row, previous, faults, records: senderRecords });
  aisSenderRecords().then(onReady);
  return 'LOADING';
}
export function recoveryPanel(recovery) {
  if (!recovery) return '';
  if (recovery === 'LOADING')
    return '<h4>④ 복구 절차 · 모의</h4><p class="csv-muted">송신 측 원본 기록을 불러오는 중입니다.</p>';
  const ask =
    recovery.action === 'MISSING_SEQUENCE_REQUEST'
      ? `빠진 순번 ${recovery.requested.join(', ')} 재요청`
      : `NAK · 순번 ${recovery.requested.join(', ')} 재전송 요청`;
  const steps = recovery.resent
    .map(r =>
      r.sentence
        ? `<div class="csv-inspect-kv"><span>재전송 #${esc(r.seq)}</span><code>${esc(r.sentence)}</code><span>재검사</span><strong class="${r.accepted ? 'csv-inspect-ok' : 'csv-inspect-error'}">${r.accepted ? '체크섬·형식·범위 통과 · 수용' : esc(r.reason)}</strong><span>재전송 출처</span><b>송신 측 원본 ${AIS_SOURCE} ${esc(r.sourceLine)}행</b></div>`
        : `<p class="csv-inspect-error">순번 ${esc(r.seq)}: 송신 측 원본 기록이 없어 재전송할 수 없습니다.</p>`
    )
    .join('');
  return `<h4>④ 복구 절차 · 모의</h4><ol class="csv-recovery-steps"><li>수신 거부: ${esc(recovery.rejected.join(', '))} · 이 문장은 선박 위치로 쓰지 않음</li><li>${ask}</li><li>송신 측이 원본 기록에서 같은 문장을 다시 만들어 전송</li><li>수신 측이 같은 규칙으로 다시 검사</li></ol>${steps}<p class="csv-inspect-limits">${recovery.recovered ? '복구 완료(모의)' : '복구 실패'} · RS-232 자체에는 재전송 기능이 없으며, 이 NAK/재요청은 응용 계층 재전송 규약을 가정한 모의 절차입니다. 원본 CSV는 바꾸지 않습니다.</p>`;
}
export function uartInspector(
  row,
  previous,
  faults = [],
  reference = [],
  { index, line, recovery } = {}
) {
  if (!row) return '<h3>선택 기록 분석</h3><p>CSV 재생 후 검사한 기록을 선택하세요.</p>';
  const sentence = String(row.sentence ?? '');
  const m = sentence.match(/^\$([^*\r\n]*)\*([0-9a-fA-F]{2})$/);
  const body = m?.[1],
    fields = body?.split(',') || [];
  const actual = m ? parseInt(m[2], 16) : null;
  const computed = m ? [...body].reduce((v, c) => v ^ c.charCodeAt(0), 0) : null;
  const checksumOK = m && actual === computed;
  const formatOK = fields[0] === 'AIS' && fields.length === AIS_FIELDS.length + 1;
  const values = formatOK ? Object.fromEntries(AIS_FIELDS.map((k, i) => [k, fields[i + 1]])) : {},
    bad = formatOK ? aisRangeFaults(values) : [];
  const shown = ['mmsi', 'latitude', 'longitude', 'sog', 'cog', 'heading'],
    limitText = k =>
      k === 'mmsi'
        ? '9자리'
        : AIS_LIMITS[k].join(' ~ ') +
          (k === 'sog' ? ' kn' : k === 'latitude' || k === 'longitude' ? '°' : '°');
  const seq = Number(row.seq),
    prevSeq = previous && Number(previous.seq);
  const compare =
    previous && Number.isFinite(seq) && Number.isFinite(prevSeq)
      ? `이전 ${esc(prevSeq)} → 현재 ${esc(seq)} / 기대 ${esc(prevSeq + 1)} · ${seq === prevSeq + 1 ? '연속' : '불연속'}`
      : '이전 순번 비교 불가';
  return `<h3>선택 기록 분석 <small>#${esc((index ?? 0) + 1)} · CSV 행 ${esc(line)}</small></h3>
  <p class="csv-muted">원본 문장의 기록값과 검사 결과를 함께 읽습니다. 별도 오류 검사는 수행하지 않습니다.</p>
  ${faultEvidence(faults, reference, 'RS-232', row)}
  <h4>② 문장 구조와 값</h4>
  <div class="csv-source-raw"><code>${esc(sentence)}</code></div>
  <div class="csv-inspect-kv"><span>프레임</span><b>${m ? '$BODY*HH 형태' : '형식 해석 불가'}</b><span>문장 형식</span><b>${esc(fields[0] || 'UNKNOWN')}</b><span>필드 개수</span><b>${m ? fields.length - 1 : '—'} (AIS는 ${AIS_FIELDS.length}개 요구)</b></div>
  ${formatOK ? `<div class="csv-inspect-axes">${shown.map(k => `<div><span>${k} · ${limitText(k)}</span><strong class="${bad.includes(k) ? 'csv-inspect-error' : 'csv-inspect-ok'}">${esc(values[k] || '미보고')} · ${bad.includes(k) ? '범위 이탈' : '범위 내'}</strong></div>`).join('')}</div><p class="csv-muted">${esc(values.vessel_name)} · ${esc(values.vessel_type)} · 원본 시각 ${esc(values.timestamp)}</p>` : '<p class="csv-inspect-unknown">AIS 15필드 구조가 아니므로 값 해석을 중단합니다.</p>'}
  <h4>③ XOR 체크섬 직접 비교</h4>
  <div class="csv-inspect-kv"><span>문장에 기록된 *HH</span><code>${actual === null ? '해석 불가' : `0b${binary(actual, 8)}`}</code><span>$ 와 * 사이 문자 XOR</span><code>${computed === null ? '계산 불가' : `0b${binary(computed, 8)}`}</code><span>비교 결과</span><strong class="${checksumOK ? 'csv-inspect-ok' : 'csv-inspect-error'}">${m ? (checksumOK ? '일치' : '불일치') : '형식 오류로 계산 불가'}</strong><span>순번</span><span>${compare}</span><span>RX 상태</span><span>${esc(row.rx_status || '미제공')} · CSV 보고값(실측 검증 아님)</span></div>
  ${recoveryPanel(recovery)}
  <p class="csv-inspect-limits">검증 한계: UART 시작/정지 비트, 실제 전압과 통신 속도는 ASCII 문장 CSV만으로 검증할 수 없습니다. 파형은 기록된 문자로 다시 그린 그림입니다.</p>`;
}
export function canInspector(row, faults = [], reference = [], { index, line } = {}) {
  if (!row) return '<h3>선택 프레임 분석</h3><p>CSV 재생 후 검사한 기록을 선택하세요.</p>';
  const id = canIdValue(row.can_id),
    dlc = Number(row.dlc),
    bytes = canDataBytes(row.data_hex);
  const lengthValid = !!(
    bytes &&
    Number.isInteger(dlc) &&
    dlc >= 0 &&
    dlc <= 8 &&
    bytes.length === dlc
  );
  const showProfile =
    id === 0x50 &&
    String(row.checksum_profile || '').toUpperCase() === 'FLIGHT_CAN_DBC' &&
    bytes?.length === 8;
  return `<h3>선택 프레임 분석 <small>#${esc((index ?? 0) + 1)} · CSV 행 ${esc(line)}</small></h3>
  <p class="csv-muted">CAN 분석값은 2진수 표기로 통일. 행 번호·시간만 10진수이며 입력 원본의 HEX는 CSV에 보존합니다.</p>
  ${faultEvidence(faults, reference, 'CAN', row)}
  <h4>② 표준 프레임 필드 (bit7 → bit0)</h4>
  <div class="csv-inspect-kv"><span>CAN ID · 11비트</span><code class="${id === null || id > 0x7ff ? 'csv-inspect-error' : ''}">${esc(canIdBits(row.can_id))}</code><span>DLC · 4비트</span><code>${esc(canDlcBits(row.dlc))}</code><span>DATA 실제 바이트 수</span><b>${bytes ? bytes.length : '인코딩 오류'} / DLC ${esc(row.dlc)} · <span class="${lengthValid ? 'csv-inspect-ok' : 'csv-inspect-error'}">${lengthValid ? '일치' : '불일치'}</span></b><span>기록 시각</span><b>${esc(row.timestamp)} s</b></div>
  <div class="csv-inspect-bits">${bytes ? byteBits(bytes) : '<span class="csv-inspect-error">DATA 원본이 2자리 HEX 바이트로 해석되지 않습니다. 원본을 CSV에서 확인하세요.</span>'}</div>
  ${showProfile ? `<h4>FLT_PWR 체크섬/카운터 필드 (flight_can.dbc)</h4><div class="csv-inspect-kv"><span>바이트 6 · COUNTER(bit3~bit0)</span><code>0b${binary(bytes[6] & 15, 4)}</code><span>바이트 7 · CHECKSUM</span><code>0b${binary(bytes[7], 8)}</code></div><p class="csv-muted">응용 계층 필드입니다. CAN wire CRC-15와는 다른 필드입니다.</p>` : ''}
  <p class="csv-inspect-limits">CRC-15 / ACK / 비트 스터핑 / 전압은 원본 CSV에 캡처되지 않았으며, 아래 CAN 파형은 이상화된 교육용 재구성입니다. DBC 물리량도 신호 정의가 없는 행에서는 추정하지 않습니다.</p>`;
}
