// Flight UART receiver: never calls Gateway/DBC/CAN.
// Values are exposed only after 8N1 bit sampling and sentence XOR/field verification.
import { createSentence, parseSentence, serialize8n1, receive8n1 } from '../uart/sentence.js';
const TYPES = ['ATT', 'AIR', 'GPS', 'PWR'];
const map = {
  ATT: [
    [
      16,
      ['ROLL', 'roll_deg'],
      ['PITCH', 'pitch_deg'],
      ['YAW', 'yaw_deg'],
      ['HEADING', 'heading_deg']
    ]
  ],
  AIR: [
    [
      32,
      ['AIRSPEED', 'airspeed_mps'],
      ['GROUNDSPEED', 'groundspeed_mps'],
      ['CLIMB', 'climb_mps'],
      ['THROTTLE', 'throttle_pct']
    ]
  ],
  GPS: [
    [48, ['ALT_MSL', 'alt_msl_m'], ['ALT_REL', 'alt_rel_m']],
    [64, ['LAT', 'lat_deg'], ['LON', 'lon_deg']]
  ],
  PWR: [[80, ['BATT_V', 'batt_v'], ['BATT_A', 'batt_a'], ['BATT_PCT', 'batt_pct']]]
};
export class FlightUartOnly {
  constructor(rows, { baud = 9600 } = {}) {
    this.rows = rows;
    this.baud = baud;
    this.reset();
  }
  reset() {
    const settings = this.channels;
    this.index = 0;
    this.simUs = 0;
    this.signals = {};
    this.positions = [];
    this.trace = [];
    this.channels = Object.fromEntries(
      TYPES.map(t => [
        t,
        {
          connected: settings?.[t]?.connected ?? true,
          baud: settings?.[t]?.baud ?? this.baud,
          rxBaud: settings?.[t]?.rxBaud ?? this.baud,
          rxFollowTx: settings?.[t]?.rxFollowTx ?? true,
          busyUntilUs: 0,
          received: 0,
          dropped: 0,
          queued: 0,
          last: '',
          lastFinishUs: 0
        }
      ])
    );
    this.pending = [];
    this.receivedEvents = [];
    this.lastUartWire = null;
    this.uartCaptures = [];
    this.nextPwr = 0;
    this.validRx = 0;
  }
  inject(type, row, time) {
    const c = this.channels[type];
    const text = createSentence(type, row);
    const tx = serialize8n1(text, c.baud);
    const start = Math.max(time, c.busyUntilUs),
      end = start + tx.durationUs;
    c.busyUntilUs = end;
    c.queued++;
    c.last = text.trim();
    this.pending.push({
      type,
      start,
      end,
      bits: tx.bits,
      txBaud: c.baud,
      sourceUs: time,
      sourceRow: this.index - 1
    });
    this.trace.push({ stage: 'UART_TX', type, timeUs: start, endUs: end, length: tx.bytes.length });
  }
  processThrough(time) {
    this.pending.sort((a, b) => a.end - b.end || TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
    while (this.pending.length && this.pending[0].end <= time) {
      const ev = this.pending.shift(),
        c = this.channels[ev.type];
      c.queued = Math.max(0, c.queued - 1);
      if (!c.connected) {
        c.dropped++;
        this.trace.push({
          stage: 'UART_RX',
          type: ev.type,
          timeUs: ev.end,
          outcome: 'DROP',
          reason: 'DISCONNECTED'
        });
        continue;
      }
      try {
        const sampled = receive8n1(ev.bits, {
          txBaud: ev.txBaud ?? c.baud,
          rxBaud: c.rxFollowTx ? (ev.txBaud ?? c.baud) : c.rxBaud,
          startUs: ev.start
        });
        c.lastSamples = sampled.samples;
        const decoded = parseSentence(sampled.text);
        if (decoded.type !== ev.type) throw Error('UART_TYPE_MISMATCH');
        this.lastUartWire = {
          outcome: 'ACCEPT',
          type: ev.type,
          sourceRow: ev.sourceRow,
          txBaud: ev.txBaud ?? c.baud,
          rxBaud: sampled.rxBaud,
          startUs: ev.start,
          endUs: ev.end,
          bits: [...ev.bits],
          samples: sampled.samples,
          rxText: sampled.text
        };
        this.uartCaptures.push(this.lastUartWire);
        if (this.uartCaptures.length > 16) this.uartCaptures.shift();
        for (const [id, ...keys] of map[ev.type]) {
          const values = Object.fromEntries(
            keys.map(([label, key]) => [label, decoded.values[key]])
          );
          this.signals[id] = {
            ...this.signals[id],
            ...values,
            receivedUs: ev.end,
            source: 'UART RX'
          };
          if (id === 64)
            this.positions.push({
              id: 64,
              delivered: true,
              values: { ...values, ALT_MSL: decoded.values.alt_msl_m },
              timeUs: ev.end
            });
        }
        if (ev.type === 'GPS') {
          if (this.signals[32]) this.signals[32].GPS_FIX = decoded.values.gps_fix;
          if (this.signals[80]) this.signals[80].GPS_SATS = decoded.values.gps_sats;
        }
        if (ev.type === 'AIR' && this.signals[32])
          this.signals[32].AIRSPEED_VALID = decoded.values.airspeed_mps > 0 ? 1 : 0;
        this.receivedEvents.push({
          type: decoded.type,
          sentence: sampled.text,
          timeUs: ev.end,
          sourceUs: ev.sourceUs,
          sourceRow: ev.sourceRow,
          txBaud: ev.txBaud,
          rxBaud: sampled.rxBaud,
          start: ev.start
        });
        c.received++;
        this.validRx++;
        c.lastFinishUs = ev.end;
        this.trace.push({ stage: 'UART_RX', type: ev.type, timeUs: ev.end, outcome: 'ACCEPT' });
      } catch (e) {
        c.lastSamples = e.samples || c.lastSamples;
        c.dropped++;
        this.trace.push({
          stage: 'UART_RX',
          type: ev.type,
          timeUs: ev.end,
          outcome: 'DROP',
          reason: e.message
        });
      }
    }
    this.simUs = Math.max(this.simUs, time);
  }
  next() {
    if (this.index >= this.rows.length) {
      this.flush();
      return false;
    }
    const row = this.rows[this.index++],
      time = Math.round(row.t_s * 1e6);
    for (const type of ['ATT', 'AIR', 'GPS']) this.inject(type, row, time);
    if (row.t_s >= this.nextPwr - 1e-9) {
      this.inject('PWR', row, time);
      this.nextPwr += 1;
    }
    this.processThrough(time);
    return true;
  }
  flush() {
    const until = Math.max(this.simUs, ...this.pending.map(e => e.end));
    this.processThrough(until);
  }
  runAll() {
    while (this.next()) {}
    this.flush();
    return this;
  }
}
