// Training-only 1553 application. It never sends to a physical interface.
// CSV source flags are ground-truth annotations, NOT an independent detector.
export const RT_DEVICE = Object.freeze({
  1: { name: 'IRU', long: 'Inertial Reference Unit', ko: '관성기준장치' },
  2: { name: 'MFD', long: 'Multi-Function Display', ko: '다기능 표시장치' },
  3: { name: 'FCC', long: 'Flight Control Computer', ko: '비행제어컴퓨터' },
  4: { name: 'MCK', long: 'Mission Control Keyboard', ko: '임무제어 입력장치' }
});
export const SCENARIOS = Object.freeze({
  NORMAL: {
    label: '정상 통신',
    rt: 1,
    fault: 'NONE',
    impact: '모든 장비의 정보 갱신 정상',
    classification: '정상'
  },
  IRU_CONTENT: {
    label: 'RT1 · 관성값 변조',
    rt: 1,
    fault: 'CONTENT',
    impact: '자세 정보 신뢰 불가 · 기준값 불일치',
    classification: '기준값 비교 검출'
  },
  MFD_TIMEOUT: {
    label: 'RT2 · 응답 지연',
    rt: 2,
    fault: 'TIMEOUT',
    impact: 'MFD 데이터 갱신 중단 · STALE 표시',
    classification: '응답 누락 검출'
  },
  FCC_TERMINAL: {
    label: 'RT3 · 단말 이상',
    rt: 3,
    fault: 'TERMINAL',
    impact: 'FCC 단말 플래그 경고 · 상태 확인 필요',
    classification: 'STATUS FLAG'
  },
  MCK_REJECT: {
    label: 'RT4 · 명령 거부',
    rt: 4,
    fault: 'PARITY',
    impact: '훈련용 임무 이벤트 차단 · WORD INVALID',
    classification: '패리티 오류 검출'
  },
  BUS_B_SHUT: {
    label: 'A/B · 송신기 전환',
    rt: 3,
    fault: 'BUS_B',
    impact: 'BUS B 송신기 비활성 · BUS A 유지',
    classification: 'Mode Code 교육 시나리오'
  }
});
export const DATASETS = Object.freeze({
  benign: '정상 (Benign)',
  dos1: 'Attack 1 · Basic DoS',
  dos2: 'Attack 2 · Broadcast DoS',
  injection3: 'Attack 3 · Subtle Injection',
  injection4: 'Attack 4 · Noisy Injection',
  logic5: 'Attack 5 · Logic',
  logic6: 'Attack 6 · Logic Injection'
});
const headerFields = [
  'msgId',
  'timestamp',
  'error',
  'modeCode',
  'channel',
  'connType',
  'sa',
  'ssa',
  'da',
  'dsa',
  'wc',
  'modeCodeVal',
  'txRsp',
  'txSts',
  'rxRsp',
  'rxSts',
  'dw0',
  'malicious',
  'injected'
];
export const bits16 = n => ((Number(n) || 0) & 0xffff).toString(2).padStart(16, '0');
export const hex16 = n =>
  '0x' + ((Number(n) || 0) & 0xffff).toString(16).padStart(4, '0').toUpperCase();
export function oddParity(word) {
  let n = (Number(word) || 0) & 0xffff,
    count = 0;
  while (n) {
    n &= n - 1;
    count++;
  }
  return count & 1 ? 0 : 1;
}
export const encodeCommand = (rt, tr = 0, sa = 1, count = 1) =>
  ((rt & 31) << 11) | ((tr & 1) << 10) | ((sa & 31) << 5) | (count & 31);
export const encodeStatus = (rt, flags = {}) =>
  ((rt & 31) << 11) |
  (flags.messageError ? 1 << 10 : 0) |
  (flags.busy ? 1 << 3 : 0) |
  (flags.subsystem ? 1 << 2 : 0) |
  (flags.terminal ? 1 : 0);
export function parseDelimited(line) {
  const cells = [];
  let text = '',
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        text += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      cells.push(text);
      text = '';
    } else text += c;
  }
  cells.push(text);
  return cells;
}
export function parseFlight(text) {
  const lines = String(text).trim().split(/\r?\n/);
  if (lines.length < 2) throw Error('FLIGHT_EMPTY');
  const keys = parseDelimited(lines.shift()).map(x => x.replace(/^\uFEFF/, ''));
  for (const required of [
    't_s',
    'roll_deg',
    'pitch_deg',
    'heading_deg',
    'airspeed_mps',
    'alt_msl_m'
  ])
    if (!keys.includes(required)) throw Error('FLIGHT_MISSING_' + required);
  return lines
    .filter(Boolean)
    .map(line => {
      const v = parseDelimited(line);
      return Object.fromEntries(keys.map((k, i) => [k, Number(v[i])]));
    })
    .filter(r => Number.isFinite(r.t_s));
}
export function parseIsot(text) {
  const lines = String(text).trim().split(/\r?\n/);
  if (lines.length < 2) throw Error('ISOT_EMPTY');
  const keys = parseDelimited(lines.shift()).map(x => x.replace(/^\uFEFF/, ''));
  if (headerFields.some(k => !keys.includes(k))) throw Error('NOT_ISOT_1553');
  const indices = Object.fromEntries(keys.map((k, i) => [k, i]));
  return lines.filter(Boolean).map((line, index) => {
    const v = parseDelimited(line);
    if (v.length !== keys.length) throw Error('CSV_COLUMNS_MISMATCH_ROW_' + (index + 2));
    const out = {};
    for (const k of headerFields) out[k] = v[indices[k]];
    out.gap = v[indices.gap];
    out.msgTime = v[indices.msgTime];
    return out;
  });
}
export function parseHexWord(s) {
  return /^0x[0-9a-fA-F]{1,4}$/.test(String(s)) ? Number.parseInt(s.slice(2), 16) : null;
}
export function decodeRt(row) {
  const target = row.connType === 'RT->BC' ? row.sa : row.da;
  const n = Number(target);
  return /^\d+$/.test(String(target)) && n >= 0 && n <= 31 ? n : null;
}
export function parseIsotEvent(row) {
  const rt = decodeRt(row);
  const data = parseHexWord(row.dw0),
    status = parseHexWord(row.rxSts) ?? parseHexWord(row.txSts);
  const word = data !== null ? data : status !== null ? status : null;
  const wordType = data !== null ? 'DATA' : status !== null ? 'STATUS' : 'NONE';
  return {
    id: row.msgId,
    timestamp: Number(row.timestamp),
    bus: row.channel === 'B' ? 'B' : 'A',
    route: row.connType,
    rt,
    word,
    wordType,
    source: 'ISOT',
    datasetError: row.error === 'true',
    malicious: row.malicious === 'true',
    injected: row.injected === 'true',
    mode: row.modeCode === 'true',
    status,
    missingRaw: word === null,
    referenceAvailable: false
  };
}
export function demoEvent(n, scenarioId = 'NORMAL', frame = {}) {
  const s = SCENARIOS[scenarioId] || SCENARIOS.NORMAL;
  const rt = scenarioId === 'NORMAL' ? [1, 2, 3, 4][n % 4] : s.rt;
  const baseline = Math.round(((Number(frame.roll_deg) || 0) + 180) * 40) & 0xffff;
  const fault = scenarioId === 'NORMAL' ? 'NONE' : s.fault;
  const reference = baseline;
  const data = fault === 'CONTENT' ? baseline ^ 0x0040 : baseline;
  const command = encodeCommand(rt, 0, 1, 1),
    status = encodeStatus(rt, { terminal: fault === 'TERMINAL' });
  const missing = fault === 'TIMEOUT',
    parityError = fault === 'PARITY';
  const word = fault === 'BUS_B' ? encodeCommand(rt, 1, 0, 4) : data;
  return {
    id: String(n + 1),
    timestamp: n * 0.18,
    bus: 'A',
    route: 'BC->RT',
    rt,
    word,
    wordType: fault === 'BUS_B' ? 'COMMAND' : 'DATA',
    source: 'SYNTHETIC',
    mode: fault === 'BUS_B',
    command,
    status: missing ? null : status,
    missingStatus: missing,
    reference,
    parity: parityError ? 1 - oddParity(data) : oddParity(data),
    parityError,
    contentMismatch: fault === 'CONTENT',
    fault,
    scenarioId,
    detected: parityError || missing || fault === 'TERMINAL',
    referenceDetected: fault === 'CONTENT',
    data,
    referenceAvailable: true
  };
}
export function manchesterLevels(word) {
  const bits = bits16(word);
  const arr = [];
  for (const b of bits) {
    if (b === '1') arr.push(1, -1);
    else arr.push(-1, 1);
  }
  return arr;
}
export function eventVerdict(ev) {
  if (ev.isEducationalCsv)
    return ev.detections?.length
      ? `DETECTED ${ev.detections.length} · ${ev.detections[0].type}`
      : 'CSV CHECKED · NO FINDING';
  if (ev.source === 'ISOT')
    return ev.datasetError
      ? 'DATASET ERROR TAG'
      : ev.malicious
        ? 'DATASET MALICIOUS TAG'
        : 'DATASET NO ERROR TAG';
  if (ev.contentMismatch) return 'REFERENCE COMPARISON';
  if (ev.parityError) return 'PARITY INVALID';
  if (ev.missingStatus) return 'RT TIMEOUT (SIM)';
  if (ev.fault === 'TERMINAL') return 'RT TERMINAL FLAG';
  if (ev.fault === 'BUS_B') return 'BUS B TX DISABLED (SIM)';
  return 'SIM VALID';
}
