// Simulated BC recovery for a MIL-STD-1553B message with detected faults.
// The BC retries the same command, on the other bus for a bad/missing response (dual-redundant A/B),
// and reschedules a BUSY RT to a later minor frame. What the retry returns comes from the immutable
// source row (benign.csv) recorded in MIL_SOURCE_ROW_DIFF.json; without it nothing is claimed as recovered.
const RETRY_OTHER_BUS = new Set([
  'RESPONSE_TIMEOUT',
  'PARITY_ERROR',
  'MESSAGE_LENGTH_MISMATCH',
  'STATUS_FORMAT_ERROR',
  'RT_MESSAGE_ERROR'
]);

export function milRecovery({ types = [], channel = 'A', sourceRow, change = null }) {
  if (!types.length) return null;
  const busy = types.includes('RT_BUSY') && !types.some(t => RETRY_OTHER_BUS.has(t));
  const other = channel === 'B' ? 'A' : 'B';
  const action = busy
    ? `RT BUSY → BC가 같은 명령을 다음 소프레임에 재조회 (버스 ${channel})`
    : `BC가 같은 명령을 버스 ${other}로 재시도 (1회)`;
  const restored = change
    ? Object.entries(change.field_change).map(([field, { before, after }]) => ({
        field,
        received: after,
        retried: before === '' ? '원본에 없던 주입 조건 · 재시도 응답에는 없음' : before
      }))
    : [];
  return {
    types,
    action,
    bus: busy ? channel : other,
    sourceRow,
    restored,
    recovered: restored.length > 0,
    outcome: restored.length
      ? '재시도 응답이 원본 기록(benign.csv)과 일치 · 수용'
      : '재시도 응답 원본이 없어 복구를 단정하지 않음 · 다음 정상 메시지까지 마지막 정상값 유지'
  };
}

// The change list is used only when the replayed file is byte-identical to the fixture it describes.
let diff = null,
  load = null;
export function milSourceChange(sha, sourceRow, onReady) {
  if (diff)
    return diff.target_sha256 === sha
      ? (diff.changes.find(c => c.source_line === sourceRow) ?? null)
      : null;
  load ??= fetch('./diagnostic-fixtures/MIL_SOURCE_ROW_DIFF.json')
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null)
    .then(d => {
      diff = d || { changes: [] };
    });
  load.then(onReady);
  return null;
}
