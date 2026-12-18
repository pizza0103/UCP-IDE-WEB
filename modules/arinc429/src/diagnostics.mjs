/** Diagnostic presentation helpers — no source data is modified. */
export const NORMAL_WINDOW_LIMIT = 5000;
export const HEX = /^[0-9A-Fa-f]{8}$/;
export function changedBits(before, after) {
  if (!HEX.test(String(before ?? '')) || !HEX.test(String(after ?? ''))) return [];
  const a = parseInt(before, 16) >>> 0,
    b = parseInt(after, 16) >>> 0;
  const xor = (a ^ b) >>> 0;
  return Array.from({ length: 32 }, (_, i) => 32 - i).filter(bit =>
    Boolean((xor >>> (bit - 1)) & 1)
  );
}
export function renderBitString(hex) {
  return HEX.test(String(hex ?? ''))
    ? (parseInt(hex, 16) >>> 0).toString(2).padStart(32, '0')
    : null;
}
export function toDiagnosticEvent(row, verifyResult, ordinal) {
  return {
    ordinal,
    kind: 'NORMAL',
    origin: row.reference_source === 'LOCAL_CSV' ? 'LOCAL_CSV' : 'NASA_DERIVED',
    time: Number(row.time_seconds_relative),
    record: Number(row.record_index),
    equipment_id: row.equipment_id,
    equipment_name: row.equipment_name,
    label: row.label_octal,
    parameter: row.parameter_name,
    scenario: '',
    detected: verifyResult.status,
    expected: '',
    original: row.raw_hex,
    received: row.raw_hex,
    success: verifyResult.accepted
  };
}
export function selectDiagnosticEvents(
  events,
  { view = 'FAULT', text = '', equipment = 'ALL', status = 'ALL' } = {}
) {
  const q = String(text).trim().toLocaleLowerCase();
  return events.filter(
    e =>
      (view === 'ALL' ||
        (view === 'LAYER' && e.layer && e.layer !== 'WORD_LAYER') ||
        (view === 'MISSED' &&
          e.kind !== 'NORMAL' &&
          e.layer === 'WORD_LAYER' &&
          !e.receiver?.symptoms?.length) ||
        (view === 'FAULT'
          ? e.receiver
            ? e.layer === 'WORD_LAYER' && e.receiver.symptoms.length > 0
            : e.kind !== 'NORMAL'
          : view === 'NORMAL' && e.kind === 'NORMAL')) &&
      (equipment === 'ALL' || e.equipment_id === equipment) &&
      (status === 'ALL' || e.detected.includes(status)) &&
      (!q ||
        [
          e.equipment_name,
          e.equipment_id,
          e.label,
          e.parameter,
          e.scenario,
          e.detected,
          e.received
        ].some(f =>
          String(f ?? '')
            .toLocaleLowerCase()
            .includes(q)
        ))
  );
}
export function diagnosticCsv(records) {
  const fields = [
    'time',
    'record',
    'kind',
    'origin',
    'equipment_id',
    'equipment_name',
    'label',
    'parameter',
    'scenario',
    'detected',
    'expected',
    'original',
    'received',
    'changed_bits',
    'success',
    'session_id',
    'source_timestamp',
    'injected_at',
    'field',
    'injection_mode',
    'original_label',
    'detected_symptoms',
    'outcome',
    'original_value',
    'received_value',
    'numeric_delta',
    'original_unit',
    'received_unit',
    'analysis',
    'layer',
    'receiver',
    'evaluation'
  ];
  const esc = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      fields.join(','),
      ...records.map(e =>
        fields
          .map(k =>
            esc(
              k === 'changed_bits'
                ? changedBits(e.original, e.received).join(' ')
                : ['analysis', 'receiver', 'evaluation'].includes(k) && e[k]
                  ? JSON.stringify(e[k])
                  : e[k]
            )
          )
          .join(',')
      )
    ].join('\r\n')
  );
}
export function equipmentSummary(events) {
  const counts = new Map();
  for (const e of events)
    counts.set(
      `${e.equipment_id}|${e.equipment_name}`,
      (counts.get(`${e.equipment_id}|${e.equipment_name}`) ?? 0) + 1
    );
  return [...counts]
    .map(([id, count]) => ({ id: id.split('|')[0], name: id.split('|')[1], count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}
