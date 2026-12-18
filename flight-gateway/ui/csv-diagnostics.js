// Offline CSV validation. All findings are derived from the actual fields, never from synthetic labels.
// No claim of electrical measurement, CAN wire CRC/ACK, or MIL Manchester/SYNC without captured metadata.
import { AIS_FIELDS, aisRangeFaults } from '../core/uart-recovery.js';
import { parseCSV } from '../data/data-hub.js';
import { adaptCsv } from '../data/csv-adapter.js';
import { decodeStatus } from '../../modules/mil1553/core.mjs';
const hex = n => Number(n).toString(16).toUpperCase().padStart(3, '0');
const isNum = v =>
  v !== undefined && v !== null && String(v).trim() !== '' && Number.isFinite(Number(v));
const finite = v => (isNum(v) ? Number(v) : null);
const xor = s => [...s].reduce((c, ch) => c ^ ch.charCodeAt(0), 0);
const word = v => (/^0x[0-9a-fA-F]{1,4}$/.test(String(v || '')) ? parseInt(v, 16) : null);
const boolTrue = x => String(x).toLowerCase() === 'true';
const errorRecord = (
  protocol,
  row,
  index,
  type,
  evidence,
  raw,
  source,
  provenance = 'CSV_DERIVED'
) => ({
  protocol,
  session: source,
  source: 'CSV_OFFLINE_REVIEW',
  time: String(row.timestamp ?? row.t_s ?? index),
  type,
  category: 'RECEIVER',
  severity: 'ERROR',
  entity:
    protocol === 'CAN'
      ? 'CAN ID ' + String(row.can_id ?? '—')
      : protocol === 'MIL-STD-1553B'
        ? 'MSG ' + String(row.msgId ?? index)
        : 'UART RX',
  raw: String(raw),
  evidence,
  provenance,
  meta: {
    row: index + 2,
    filename: source,
    rawRecord: Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'synthetic_case'))
  }
});
export function csvProtocol(parsed) {
  const h = new Set(parsed.headers);
  if (h.has('sentence') && h.has('seq')) return 'RS-232';
  if (h.has('can_id') && h.has('data_hex')) return 'CAN';
  if (['msgId', 'connType', 'txSts', 'rxSts', 'dw0'].every(k => h.has(k))) return 'MIL-STD-1553B';
  return null;
}
function scanUARTRow(r, i, emit, state) {
  const raw = String(r.sentence ?? '');
  const prefix = (type, note) => emit(r, i, type, note, raw);
  if (!isNmea(raw)) {
    /* plain serial text: no checksum rule applies; reported as reference (see untestable) */
  } else if (!/^[$!][^*\r\n]*\*[0-9A-Fa-f]{2}$/.test(raw))
    prefix('SENTENCE_FORMAT_ERROR', 'Expected $BODY*HH or !BODY*HH (NMEA 0183 sentence)');
  else {
    const cut = raw.lastIndexOf('*'),
      body = raw.slice(1, cut),
      expected = parseInt(raw.slice(cut + 1), 16),
      actual = xor(body);
    if (actual !== expected)
      prefix(
        'CHECKSUM_ERROR',
        `XOR received ${expected.toString(16).toUpperCase().padStart(2, '0')} / calculated ${actual.toString(16).toUpperCase().padStart(2, '0')}`
      );
    const fields = body.split(',');
    // The field layout is known only for this project's $AIS sentence; other talkers get checksum/sequence checks.
    if (fields[0] !== 'AIS') {
    } else if (fields.length !== AIS_FIELDS.length + 1)
      prefix(
        'FIELD_FORMAT_ERROR',
        `Expected AIS and ${AIS_FIELDS.length} values; got ${fields.length - 1} values`
      );
    else {
      const bad = aisRangeFaults(Object.fromEntries(AIS_FIELDS.map((k, j) => [k, fields[j + 1]])));
      if (bad.length)
        prefix('VALUE_OUT_OF_RANGE', `AIS field outside its defined range: ${bad.join(', ')}`);
    }
  }
  // A receiver report is not independently derived from a decoded ASCII sentence.
  if (String(r.rx_status || '').trim() === 'FRAMING_ERROR')
    emit(
      r,
      i,
      'FRAMING_ERROR',
      'Receiver framing condition reported by CSV metadata, not verified from ASCII bytes',
      raw,
      'LOG_REPORTED'
    );
  const seq = finite(r.seq);
  if (seq !== null) {
    if (state.previous !== null && seq !== state.previous + 1)
      prefix('SEQUENCE_GAP', `Sequence expected ${state.previous + 1}, received ${seq}`);
    state.previous = seq;
  }
}
const FLIGHT_PROFILE = 'FLIGHT_CAN_DBC',
  CAN_PROFILES = new Set([FLIGHT_PROFILE]);
function scanCANRow(r, i, emit, previous) {
  const id = /^(?:0x)?[0-9a-fA-F]{1,8}$/.test(String(r.can_id || ''))
    ? parseInt(String(r.can_id).replace(/^0x/i, ''), 16)
    : NaN;
  const raw = String(r.data_hex || '')
    .replace(/\s/g, '')
    .toUpperCase();
  const bytes = /^(?:[A-F0-9]{2})*$/.test(raw)
    ? Array.from(raw.matchAll(/../g), x => parseInt(x[0], 16))
    : null;
  const prefix = (type, note) => emit(r, i, type, note, `ID ${r.can_id} # ${raw}`);
  // 3 hex digits = 11-bit standard ID; 8 digits = 29-bit extended ID (never for the 11-bit flight DBC profile).
  const extended =
    String(r.can_id || '').replace(/^0x/i, '').length > 3 &&
    String(r.checksum_profile || '').toUpperCase() !== FLIGHT_PROFILE;
  if (!Number.isInteger(id) || id < 0 || id > (extended ? 0x1fffffff : 0x7ff)) {
    prefix(
      'CAN_ID_INVALID',
      extended
        ? '29-bit extended ID above 0x1FFFFFFF'
        : 'Classical CAN 11-bit ID (0x000-0x7FF) required; an extended ID is written with 8 hex digits'
    );
    return;
  }
  const dlc = finite(r.dlc);
  if (!bytes || dlc === null || dlc < 0 || dlc > 8 || bytes.length !== dlc) {
    prefix('DLC_MISMATCH', `DLC ${r.dlc} / parsed bytes ${bytes?.length ?? 'invalid'}`);
    return;
  }
  // flight_can.dbc FLT_PWR 0x050: byte 7 = XOR of bytes 0-6, byte 6 low nibble = 4-bit counter.
  if (
    String(r.checksum_profile || '').toUpperCase() === FLIGHT_PROFILE &&
    id === 0x50 &&
    bytes.length === 8
  ) {
    const expected = bytes.slice(0, 7).reduce((x, b) => x ^ b, 0),
      h2 = n => n.toString(16).toUpperCase().padStart(2, '0');
    if (bytes[7] !== expected)
      prefix(
        'CHECKSUM_ERROR',
        `FLT_PWR XOR checksum: expected 0x${h2(expected)} / captured 0x${h2(bytes[7])}`
      );
    const counter = bytes[6] & 15,
      last = previous.get(id);
    if (last && counter !== (last.counter + 1) % 16)
      prefix(
        'COUNTER_SEQUENCE_ERROR',
        `ID 0x050 expected ${(last.counter + 1) % 16}, received ${counter}`
      );
    previous.set(id, { counter, t: finite(r.timestamp) });
  }
  // Timing needs comparable timestamps and explicit period; never deduce timing from untimed logs.
  const p = finite(r.expected_period_ms),
    t = finite(r.timestamp),
    prior = previous.get(`TIME|${id}`);
  if (prior !== undefined && p !== null && p > 0 && t !== null && t > prior + (2.5 * p) / 1000)
    prefix(
      'TIMING_GAP',
      `Observed ${(1000 * (t - prior)).toFixed(2)}ms > expected ${(2.5 * p).toFixed(2)}ms`
    );
  // Logs without a declared period (ECU captures): compare with the median of this ID's last 16 observed intervals.
  else if (
    prior !== undefined &&
    p === null &&
    t !== null &&
    !CAN_PROFILES.has(String(r.checksum_profile || '').toUpperCase())
  ) {
    const h = previous.get(`HIST|${id}`) || [],
      dt = t - prior,
      med = [...h].sort((a, b) => a - b)[h.length >> 1];
    if (h.length >= 8 && med > 0 && dt > 2.5 * med)
      prefix(
        'TIMING_GAP',
        `Observed ${(1000 * dt).toFixed(2)}ms > 2.5 × median observed period ${(1000 * med).toFixed(2)}ms of this ID (estimated from the log, no declared period)`
      );
    h.push(dt);
    if (h.length > 16) h.shift();
    previous.set(`HIST|${id}`, h);
  }
  if (t !== null) previous.set(`TIME|${id}`, t);
}
function scanMILRow(r, i, emit) {
  const raw = `MSG ${r.msgId} ${r.connType} TX=${r.txSts} RX=${r.rxSts}`;
  const prefix = (type, note) => emit(r, i, type, note, raw);
  const mode = boolTrue(r.modeCode);
  const wc = finite(r.wc);
  const words = Array.from({ length: 32 }, (_, j) => String(r[`dw${j}`] ?? '')).filter(
    s => s !== '' && s !== 'N/A'
  );
  const valid = words.map(w => word(w));
  if (valid.some(w => w === null)) prefix('INVALID_DATA_WORD', 'DATA field is not 0x0000..0xFFFF');
  if (!mode && wc !== null && words.length !== wc)
    prefix('MESSAGE_LENGTH_MISMATCH', `Expected WC ${wc}, observed DATA ${words.length}`);
  if (!mode && (wc === null || !Number.isInteger(wc) || wc < 1 || wc > 32))
    prefix('WORD_COUNT_INVALID', `Word count ${r.wc}`);
  if (!['BC->RT', 'RT->BC', 'RT->RT'].includes(r.connType))
    prefix('CONNECTION_TYPE_INVALID', `Invalid connType ${r.connType}`);
  if (
    mode &&
    (r.modeCodeVal === '' ||
      !Number.isInteger(Number(r.modeCodeVal)) ||
      Number(r.modeCodeVal) > 31 ||
      Number(r.modeCodeVal) < 0)
  )
    prefix('MODE_CODE_INVALID', `Invalid modeCodeVal ${r.modeCodeVal}`);
  for (const [key, kind] of [
    ['txSts', 'TX'],
    ['rxSts', 'RX']
  ]) {
    const w = word(r[key]);
    if (w === null) continue;
    const s = decodeStatus(w);
    if (s.reserved !== 0 || s.flags.instrumentation)
      prefix(
        'STATUS_FORMAT_ERROR',
        `${kind} STATUS reserved/instrumentation bits invalid (0x${w.toString(16)})`
      );
    if (s.flags.messageError)
      prefix('RT_MESSAGE_ERROR', `${kind} STATUS message error flag (reported by RT)`);
    if (s.flags.busy) prefix('RT_BUSY', `${kind} STATUS busy flag (reported by RT)`);
    if (s.flags.subsystemFlag)
      prefix('RT_SUBSYSTEM_FLAG', `${kind} STATUS subsystem flag (reported by RT)`);
    if (s.flags.terminalFlag)
      prefix('RT_TERMINAL_FLAG', `${kind} STATUS terminal flag (reported by RT)`);
  }
  // Parity/timeout are valid only if actual observed metadata is supplied in the CSV.
  if (r.rxStsParity === '0' || r.rxStsParity === '1') {
    const w = word(r.rxSts);
    if (w !== null) {
      let bitcount = 0;
      for (let v = w; v; v >>>= 1) bitcount += v & 1;
      if ((bitcount + Number(r.rxStsParity)) % 2 !== 1)
        prefix('PARITY_ERROR', 'Observed RX STATUS parity bit disagrees with odd parity');
    }
  }
  const deadline = finite(r.responseDeadlineUs),
    response = finite(r.rxRsp);
  if (deadline !== null && deadline > 0 && response !== null && response > deadline)
    prefix(
      'RESPONSE_TIMEOUT',
      `CSV response ${response}µs exceeds recorded deadline ${deadline}µs`
    );
}
const isNmea = s => /^[$!]/.test(String(s ?? '').trim());
// Rows with no rule to check against are references, not passes: CAN without a checksum profile, non-NMEA serial text.
const untestable = (protocol, r) =>
  protocol === 'CAN'
    ? !CAN_PROFILES.has(String(r.checksum_profile || '').toUpperCase())
    : protocol === 'RS-232' && !isNmea(r.sentence);
const referenceNote = protocol =>
  protocol === 'CAN'
    ? 'Frame structure checked; no application checksum/counter profile or captured wire CRC supplied'
    : 'Not an NMEA sentence; no checksum rule applies, only sequence/status columns were checked';
const referenceRaw = (protocol, r) =>
  protocol === 'CAN' ? `${r.can_id}#${r.data_hex}` : String(r.sentence ?? '');
// Other log layouts are mapped onto this protocol's columns first; a file that cannot be is a profile mismatch.
function canonicalText(protocol, text) {
  try {
    return adaptCsv(text, protocol).text;
  } catch (e) {
    if (e.code === 'CSV_MAPPING_REQUIRED')
      throw Object.assign(Error(`CSV_PROFILE_MISMATCH: expected ${protocol} · ${e.message}`), {
        guess: e.guess
      });
    throw e;
  }
}
const makeScanState = protocol =>
  protocol === 'RS-232' ? { previous: null } : protocol === 'CAN' ? new Map() : null;
function scanRow(protocol, row, index, emit, state) {
  if (protocol === 'RS-232') scanUARTRow(row, index, emit, state);
  else if (protocol === 'CAN') scanCANRow(row, index, emit, state);
  else if (protocol === 'MIL-STD-1553B') scanMILRow(row, index, emit);
}
function scanUART(rows, emit) {
  const state = makeScanState('RS-232');
  rows.forEach((r, i) => scanUARTRow(r, i, emit, state));
}
function scanCAN(rows, emit) {
  const state = makeScanState('CAN');
  rows.forEach((r, i) => scanCANRow(r, i, emit, state));
}
function scanMIL(rows, emit) {
  rows.forEach((r, i) => scanMILRow(r, i, emit));
}
export function analyzeCsv(protocol, text, filename = 'LOCAL.csv') {
  text = canonicalText(protocol, text);
  const parsed = parseCSV(text, { delimiter: 'auto' });
  if (csvProtocol(parsed) !== protocol)
    throw Error(
      `CSV_PROFILE_MISMATCH: expected ${protocol}, detected ${csvProtocol(parsed) || 'UNSUPPORTED'}`
    );
  const rows = parsed.records,
    records = [],
    invalid = new Set(
      parsed.errors.flatMap(e => parsed.rowNumbers.flatMap((num, i) => (num === e.row ? [i] : [])))
    );
  const synthetic = parsed.headers.includes('synthetic_case');
  const emit = (row, i, type, evidence, raw, source = filename, provenance = 'CSV_DERIVED') => {
    // sixth positional arg can be provenance for UART reported status
    if (source === 'LOG_REPORTED') {
      provenance = 'LOG_REPORTED';
      source = filename;
    }
    invalid.add(i);
    records.push(
      errorRecord(
        protocol,
        row,
        (parsed.rowNumbers?.[i] ?? i + 2) - 2,
        type,
        evidence,
        raw,
        source,
        synthetic ? 'SYNTHETIC_' + provenance : provenance
      )
    );
  };
  for (const err of parsed.errors) {
    records.push(
      errorRecord(
        protocol,
        {},
        Math.max(0, err.row - 2),
        'CSV_STRUCTURE_ERROR',
        err.reason,
        '',
        filename,
        synthetic ? 'SYNTHETIC_CSV_DERIVED' : 'CSV_DERIVED'
      )
    );
  }
  if (protocol === 'RS-232') scanUART(rows, emit);
  if (protocol === 'CAN') scanCAN(rows, emit);
  if (protocol === 'MIL-STD-1553B') scanMIL(rows, emit);
  const pass = rows
    .map((r, i) =>
      invalid.has(i) || untestable(protocol, r)
        ? null
        : {
            protocol,
            session: filename,
            source: 'CSV_OFFLINE_REVIEW',
            time: r.timestamp ?? r.t_s ?? '—',
            type: 'NORMAL',
            category: 'NORMAL',
            entity: protocol === 'CAN' ? r.can_id : protocol === 'MIL-STD-1553B' ? r.msgId : r.seq,
            raw:
              protocol === 'RS-232'
                ? r.sentence
                : protocol === 'CAN'
                  ? `${r.can_id}#${r.data_hex}`
                  : `${r.msgId} ${r.txSts} ${r.rxSts}`,
            provenance: synthetic ? 'SYNTHETIC_CSV_DERIVED' : 'CSV_DERIVED',
            evidence:
              'Configured checks passed; this does not verify unrecorded physical-layer conditions',
            meta: { filename, row: parsed.rowNumbers?.[i] ?? i + 2 }
          }
    )
    .filter(Boolean);
  const referenceRecords = rows.flatMap((r, i) =>
    !invalid.has(i) && untestable(protocol, r)
      ? [
          {
            ...errorRecord(
              protocol,
              r,
              (parsed.rowNumbers[i] ?? i + 2) - 2,
              'NOT_VERIFIABLE',
              referenceNote(protocol),
              referenceRaw(protocol, r),
              filename
            ),
            category: 'REFERENCE',
            severity: 'INFO'
          }
        ]
      : []
  );
  return {
    protocol,
    filename,
    checked: rows.length,
    normal: pass.length,
    records,
    normalRecords: pass,
    referenceRecords,
    unverified: referenceRecords.length,
    affected: invalid.size,
    parseErrors: parsed.errors.length,
    synthetic,
    notVerifiable:
      protocol === 'RS-232'
        ? 'Signal voltage, baud accuracy and UART framing without RX status metadata'
        : protocol === 'CAN'
          ? 'CAN physical CRC, ACK, stuffing and bus voltage absent from accepted-frame CSV'
          : 'Manchester sync and electrical characteristics absent from ISOT message CSV'
  };
}

/** A true replay-driven validator. Loading a file parses it but does not inspect any
 * message. Every advance processes source rows in order through the same stateful
 * receiver checks as analyzeCsv(). A backward seek rebuilds validation state.
 * synthetic_case is never read. This models OFFLINE replay, not physical reception.
 */
export function createCsvReplaySession(protocol, text, filename = 'LOCAL.csv') {
  const sessionId = globalThis.crypto.randomUUID();
  text = canonicalText(protocol, text);
  const parsed = parseCSV(text, { delimiter: 'auto' });
  if (csvProtocol(parsed) !== protocol)
    throw Error(
      `CSV_PROFILE_MISMATCH: expected ${protocol}, detected ${csvProtocol(parsed) || 'UNSUPPORTED'}`
    );
  const rows = parsed.records,
    synthetic = parsed.headers.includes('synthetic_case');
  const invalidRows = new Map();
  for (const error of parsed.errors) {
    if (!invalidRows.has(error.row)) invalidRows.set(error.row, []);
    invalidRows.get(error.row).push(error.reason);
  }
  const notVerifiable =
    protocol === 'RS-232'
      ? 'Voltage, baud accuracy, and UART framing without captured RX status'
      : protocol === 'CAN'
        ? 'CAN wire CRC, ACK, stuffing, and bus voltage are not represented'
        : 'Manchester sync and electrical characteristics are not captured by this CSV';
  let checked = 0,
    normal = 0,
    records = [],
    normalRecords = [],
    referenceRecords = [],
    scanState = makeScanState(protocol);
  const reset = () => {
    checked = 0;
    normal = 0;
    records = [];
    normalRecords = [];
    referenceRecords = [];
    scanState = makeScanState(protocol);
  };
  function advance(target) {
    if (!Number.isInteger(target) || target < -1 || target >= rows.length)
      throw Error('CSV_REPLAY_CURSOR_OUT_OF_RANGE');
    if (target < checked - 1) reset();
    for (let i = checked; i <= target; i++) {
      const row = rows[i],
        line = parsed.rowNumbers[i] ?? i + 2;
      let bad = false;
      function emit(r, index, type, evidence, raw, source = filename, provenance = 'CSV_DERIVED') {
        if (source === 'LOG_REPORTED') {
          provenance = 'LOG_REPORTED';
          source = filename;
        }
        bad = true;
        const finding = errorRecord(
          protocol,
          r,
          line - 2,
          type,
          evidence,
          raw,
          source,
          synthetic ? 'SYNTHETIC_' + provenance : provenance
        );
        finding.meta.sessionId = sessionId;
        records.push(finding);
      }
      for (const reason of invalidRows.get(line) || []) {
        emit(row, i, 'CSV_STRUCTURE_ERROR', reason, '');
      }
      // Even malformed rows are checked (and flagged). The detection must not use an oracle.
      scanRow(protocol, row, i, emit, scanState);
      if (!bad && untestable(protocol, row)) {
        referenceRecords.push({
          ...errorRecord(
            protocol,
            row,
            line - 2,
            'NOT_VERIFIABLE',
            referenceNote(protocol),
            referenceRaw(protocol, row),
            filename
          ),
          category: 'REFERENCE',
          severity: 'INFO'
        });
        referenceRecords.at(-1).meta.sessionId = sessionId;
      } else if (!bad) {
        normal++;
        normalRecords.push({
          protocol,
          session: filename,
          source: 'CSV_REPLAY',
          time: row.timestamp ?? row.t_s ?? String(i + 1),
          type: 'NORMAL',
          category: 'NORMAL',
          entity:
            protocol === 'CAN' ? row.can_id : protocol === 'MIL-STD-1553B' ? row.msgId : row.seq,
          raw:
            protocol === 'RS-232'
              ? row.sentence
              : protocol === 'CAN'
                ? `${row.can_id}#${row.data_hex}`
                : `${row.msgId} ${row.txSts} ${row.rxSts}`,
          provenance: synthetic ? 'SYNTHETIC_CSV_DERIVED' : 'CSV_DERIVED',
          evidence:
            'Configured checks passed in this replay step; unobserved physical layer not verified',
          meta: { filename, row: line }
        });
        normalRecords.at(-1).meta.sessionId = sessionId;
        normalRecords.at(-1).meta.rawRecord = Object.fromEntries(
          Object.entries(row).filter(([key]) => key !== 'synthetic_case')
        );
      }
    }
    checked = target + 1;
    return snapshot();
  }
  function snapshot() {
    return {
      protocol,
      filename,
      sessionId,
      checked,
      total: rows.length,
      normal,
      records,
      normalRecords,
      referenceRecords,
      unverified: referenceRecords.length,
      affected: new Set(records.map(r => r.meta.row)).size,
      parseErrors: records.filter(r => r.type === 'CSV_STRUCTURE_ERROR').length,
      synthetic,
      notVerifiable
    };
  }
  return {
    protocol,
    filename,
    text,
    rows,
    parsed,
    synthetic,
    reset,
    advance,
    snapshot,
    get cursor() {
      return checked - 1;
    }
  };
}
