// RS-232 sentence rules and simulated recovery for the AIS CSV.
// Each RS-232 sentence carries one row of the Denmark AIS source (verification/fixtures/
// Denmark_AIS_Routes_2026_10_16_24H.csv): $AIS,<the 15 source fields in column order>*HH.
// seq N is source data row N (CSV line N+1). The receiver rejects a bad sentence and asks again; the
// sender still holds the source row and rebuilds the sentence from it. Every unmodified CSV sentence
// rebuilds byte-for-byte from its source row (see tests). Nothing here reads synthetic_case.

const xor = text => [...text].reduce((v, c) => v ^ c.charCodeAt(0), 0);
const hex = n => n.toString(16).toUpperCase().padStart(2, '0');
export const AIS_FIELDS = [
  'timestamp',
  'mmsi',
  'latitude',
  'longitude',
  'sog',
  'cog',
  'heading',
  'imo',
  'callsign',
  'vessel_name',
  'vessel_type',
  'length',
  'width',
  'destination',
  'eta'
];
export const AIS_SOURCE = 'Denmark_AIS_Routes_2026_10_16_24H.csv';

export function aisSentence(record) {
  const body = 'AIS,' + AIS_FIELDS.map(k => record[k] ?? '').join(',');
  return `$${body}*${hex(xor(body))}`;
}

// AIS value limits (ITU-R M.1371: SOG 102.3 and COG 360 mean "not available"; heading 511 likewise).
export const AIS_LIMITS = {
  latitude: [-90, 90],
  longitude: [-180, 180],
  sog: [0, 102.2],
  cog: [0, 359.9],
  heading: [0, 359]
};
export function aisRangeFaults(values) {
  const bad = [];
  if (!/^\d{9}$/.test(values.mmsi || '')) bad.push('mmsi');
  for (const [k, [lo, hi]] of Object.entries(AIS_LIMITS)) {
    const raw = values[k] ?? '';
    if (raw === '' && (k === 'sog' || k === 'cog')) continue; // blank = not reported by the ship
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < lo || n > hi) bad.push(k);
  }
  return bad;
}

// Same acceptance rules the receiver applies to a live sentence.
export function acceptSentence(sentence) {
  const m = /^\$([^*\r\n]*)\*([0-9A-Fa-f]{2})$/.exec(String(sentence));
  if (!m) return { ok: false, reason: 'SENTENCE_FORMAT_ERROR' };
  if (xor(m[1]) !== parseInt(m[2], 16)) return { ok: false, reason: 'CHECKSUM_ERROR' };
  const f = m[1].split(',');
  if (f[0] !== 'AIS' || f.length !== AIS_FIELDS.length + 1)
    return { ok: false, reason: 'FIELD_FORMAT_ERROR' };
  const values = Object.fromEntries(AIS_FIELDS.map((k, i) => [k, f[i + 1]]));
  if (aisRangeFaults(values).length) return { ok: false, reason: 'VALUE_OUT_OF_RANGE' };
  return { ok: true, values };
}

export function rs232Recovery({ row, previous, faults = [], records = [] }) {
  if (!faults.length) return null;
  const seq = Number(row?.seq),
    prevSeq = Number(previous?.seq);
  const gap =
    faults.some(f => f.type === 'SEQUENCE_GAP') &&
    Number.isInteger(prevSeq) &&
    Number.isInteger(seq) &&
    seq > prevSeq + 1;
  // A sequence gap alone leaves the current sentence valid; other faults also re-request it.
  const own = faults.some(f => f.type !== 'SEQUENCE_GAP');
  const requested = gap
    ? [
        ...Array.from({ length: seq - prevSeq - 1 }, (_, i) => prevSeq + 1 + i),
        ...(own ? [seq] : [])
      ]
    : [seq];
  const resent = requested.map(n => {
    const record = records[n - 1];
    if (!record)
      return { seq: n, sentence: null, accepted: false, reason: 'SENDER_RECORD_UNAVAILABLE' };
    const sentence = aisSentence(record),
      check = acceptSentence(sentence);
    return {
      seq: n,
      sentence,
      accepted: check.ok,
      reason: check.ok ? null : check.reason,
      sourceLine: n + 1
    };
  });
  return {
    action: gap ? 'MISSING_SEQUENCE_REQUEST' : 'NAK_RETRANSMIT',
    rejected: faults.map(f => f.type),
    requested,
    resent,
    recovered: resent.length > 0 && resent.every(r => r.accepted)
  };
}

// What the RS-232 receiver hands to the AIS Radar: every accepted sentence, plus each rejected or missing
// sentence after it was re-requested and rebuilt from the source row. Returns the rows as AIS CSV text.
export function aisReceive(rows, records) {
  const out = [],
    count = { accepted: 0, resent: 0, failed: 0 };
  let prev = null;
  const resend = n => {
    const c = records[n - 1] ? acceptSentence(aisSentence(records[n - 1])) : { ok: false };
    if (c.ok) {
      out.push(c.values);
      count.resent++;
    } else count.failed++;
  };
  for (const row of rows) {
    const seq = Number(row.seq);
    if (prev !== null) for (let n = prev + 1; n < seq; n++) resend(n);
    const c = acceptSentence(row.sentence);
    if (c.ok && String(row.rx_status || '').trim() === 'OK') {
      out.push(c.values);
      count.accepted++;
    } else resend(seq);
    prev = seq;
  }
  return {
    ...count,
    text:
      [AIS_FIELDS.join(','), ...out.map(v => AIS_FIELDS.map(k => v[k]).join(','))].join('\n') + '\n'
  };
}
