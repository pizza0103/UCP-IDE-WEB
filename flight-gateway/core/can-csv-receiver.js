// CAN CSV (FLIGHT_CAN_DBC profile, flight_can.dbc) -> virtual CAN bus -> Flight GCS receiver.
// The GCS applies the same frame rules as the CSV diagnosis. A rejected frame is discarded and the
// last valid value is held until the next periodic frame of that ID arrives: that is the recovery
// shown on screen (CAN has no application re-request; wire-level errors are retransmitted by the bus).
import { FlightSimulator } from './simulator.js';
import { messages } from '../gateway/dbc-codec.js';
import { parseCSV } from '../data/data-hub.js';
import { adaptCsv } from '../data/csv-adapter.js';

export function canCsvRows(text) {
  return parseCSV(adaptCsv(String(text).replace(/^﻿/, ''), 'CAN').text, { delimiter: 'auto' })
    .records.map((r, i) => ({ ...r, t_s: Number(r.timestamp), line: i + 2 }))
    .filter(r => Number.isFinite(r.t_s));
}

// Receiver verdict for one CSV frame. Never reads synthetic_case.
// A counter jump on a frame whose checksum is valid means frames went missing: the data is used and the
// receiver resynchronises (a counter cannot tell a corrupted counter from a lost frame).
export function checkCanFrame(row, last) {
  const idText = String(row.can_id || ''),
    raw = String(row.data_hex || '')
      .replace(/\s/g, '')
      .toUpperCase();
  const id = /^(?:0x)?[0-9A-F]{1,8}$/i.test(idText)
    ? parseInt(idText.replace(/^0x/i, ''), 16)
    : NaN;
  const bytes = /^(?:[0-9A-F]{2})*$/.test(raw)
    ? (raw.match(/../g)?.map(h => parseInt(h, 16)) ?? [])
    : null;
  if (!Number.isInteger(id) || id > 0x7ff || !messages[id])
    return { ok: false, id: null, reason: 'CAN_ID_INVALID' };
  if (!bytes || Number(row.dlc) !== bytes.length || bytes.length !== 8)
    return { ok: false, id, reason: 'DLC_MISMATCH' };
  const out = { ok: true, id, bytes, gap: false };
  if (id === 0x50) {
    if (bytes[7] !== bytes.slice(0, 7).reduce((x, b) => x ^ b, 0))
      return { ok: false, id, reason: 'CHECKSUM_ERROR' };
    const period = Number(row.expected_period_ms),
      counter = bytes[6] & 15;
    out.gap = !!last && period > 0 && (row.t_s - last.t) * 1000 > 2.5 * period;
    out.jump = !!last && !out.gap && counter !== (last.counter + 1) % 16;
    out.counter = counter;
  }
  return out;
}

export class CanCsvSimulator extends FlightSimulator {
  reset() {
    super.reset();
    this.recovery = [];
    this.lastPwr = null;
  }
  next() {
    if (this.index >= this.rows.length) {
      this.deliverDue(this.busFreeUs);
      this.simUs = Math.max(this.simUs, this.busFreeUs);
      this.settle();
      return false;
    }
    const row = this.rows[this.index++],
      t = Math.round(row.t_s * 1e6),
      v = checkCanFrame(row, this.lastPwr);
    if (v.ok) {
      if (v.id === 0x50) {
        if (v.gap || v.jump)
          this.recovery.push({
            timeUs: t,
            id: 0x50,
            line: row.line,
            reason: v.gap ? 'TIMING_GAP' : 'COUNTER_SEQUENCE_ERROR',
            action: 'RESYNC',
            heldUs: this.signals[0x50]?.receivedUs ?? null,
            recoveredUs: null
          });
        this.lastPwr = { t: row.t_s, counter: v.counter };
      }
      this.queueFrame(v.id, v.bytes, t, { sourceRow: this.index - 1 });
    } else {
      this.recovery.push({
        timeUs: t,
        id: v.id,
        line: row.line,
        reason: v.reason,
        action: 'DISCARD_HOLD_LAST',
        heldUs: v.id !== null ? (this.signals[v.id]?.receivedUs ?? null) : null,
        recoveredUs: null
      });
      this.trace.push({
        stage: 'CAN_CSV_RX',
        timeUs: t,
        id: v.id,
        outcome: 'DISCARD',
        reason: v.reason
      });
    }
    this.deliverDue(t);
    this.simUs = t;
    this.settle();
    return true;
  }
  // A held value is recovered once a newer frame of the same ID (any ID if the ID was unreadable) is delivered.
  settle() {
    for (const r of this.recovery)
      if (r.recoveredUs === null) {
        const newest =
          r.id === null
            ? Math.max(-1, ...Object.values(this.signals).map(s => s.receivedUs))
            : (this.signals[r.id]?.receivedUs ?? -1);
        if (newest >= r.timeUs) r.recoveredUs = newest;
      }
  }
  runAll() {
    while (this.next()) {}
    return this;
  }
}
