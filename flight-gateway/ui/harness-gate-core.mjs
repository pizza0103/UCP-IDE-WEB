// Pure policy helpers. No DOM or hardware state is read here.
export const PROTOCOLS = Object.freeze(['RS-232', 'CAN', 'ARINC 429', 'MIL-STD-1553B']);
export const CAN_FIXTURE = 'CAN_FLIGHT_ERROR_MIX.csv';
export const CAN_FIXTURE_ROWS = 69252;
export const KOREAN_HARNESS_PROMPT = '가상 하네스가 연결되지 않았습니다.';

export function normalizeProtocol(value) {
  const s = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (s === 'RS232' || s === 'UART') return 'RS-232';
  if (s === 'CAN' || s === 'CANBUS') return 'CAN';
  if (s === 'ARINC429' || s === '429') return 'ARINC 429';
  if (s === 'MILSTD1553B' || s === 'MIL1553B' || s === '1553B') return 'MIL-STD-1553B';
  return null;
}

export function classifyDiagnosticCategory(category, type) {
  const cat = String(category ?? '')
    .trim()
    .toUpperCase();
  const kind = String(type ?? '')
    .trim()
    .toUpperCase();
  if (
    [
      'REFERENCE',
      'SOURCE_ANNOTATION',
      'MISSED',
      'EXPERIMENT_UNDETECTED',
      'NOT_VERIFIABLE',
      'UNKNOWN'
    ].includes(cat)
  )
    return cat === 'SOURCE_ANNOTATION' ? 'source' : 'unverified';
  if (['NORMAL', 'PASS', 'VALIDATED'].includes(cat)) return 'normal';
  if (['DETECTED', 'RECEIVER', 'ERROR'].includes(cat)) return 'detected';
  if (cat === '' && /(?:_ERROR|_MISMATCH|_TIMEOUT|_BUSY|CHECKSUM_ERROR|SEQUENCE_GAP)/.test(kind))
    return 'detected';
  return null;
}

export function harnessAllowed(state, protocol) {
  const name = normalizeProtocol(protocol);
  return Boolean(name && state?.[name] === true);
}

export function afterLoadCursorIsClean(replay) {
  return Boolean(
    replay &&
    replay.cursor === -1 &&
    Array.isArray(replay.rows) &&
    replay.rows.length > 0 &&
    replay.snapshot()?.checked === 0
  );
}
