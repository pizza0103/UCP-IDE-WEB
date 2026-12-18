// Flight data -> UART sentences -> CAN frames on the virtual bus (the Flight GCS data path).
import { configureFlightBus, scheduledCanFault } from './can-session-controls.js';
import { createSentence, parseSentence, serialize8n1, receive8n1 } from '../uart/sentence.js';
import { encode, decode, fieldMap, messages } from '../gateway/dbc-codec.js';
import { createFrame } from '../can/frame.js';
import { CanBusEmulator } from '../can/bus.js';
const types = ['ATT', 'AIR', 'GPS', 'PWR'];
export class FlightSimulator {
  constructor(rows, { baud = 9600, bitrate = 500000, sessionId } = {}) {
    this.rows = rows;
    this.baud = baud;
    this.bitrate = bitrate;
    this.sessionId =
      sessionId ||
      (this.constructor.name === 'DirectDBCSimulator' ? 'DIRECT_DBC_CAN' : 'RS232_GATEWAY');
    this.reset();
  }
  reset() {
    const channels = this.channels,
      settings = this.canSettings;
    this.index = 0;
    this.simUs = 0;
    this.channels = Object.fromEntries(
      types.map(t => [
        t,
        {
          busyUntilUs: 0,
          queued: 0,
          received: 0,
          dropped: 0,
          last: '',
          lastFinishUs: 0,
          connected: channels?.[t]?.connected ?? true,
          baud: channels?.[t]?.baud ?? this.baud,
          rxBaud: channels?.[t]?.rxBaud ?? this.baud,
          rxFollowTx: channels?.[t]?.rxFollowTx ?? true
        }
      ])
    );
    this.state = {};
    this.signals = {};
    this.trace = [];
    this.frames = [];
    this.pending = [];
    this.busFreeUs = 0;
    this.counter = 0;
    this.nextPwr = 0;
    this.canRx = 0;
    this.canDrops = 0;
    this.awaitingGps = {};
    this.deliveries = [];
    this.lastUartWire = null;
    this.uartCaptures = [];
    this.gcsFilter = new Set([16, 32, 48, 64, 80]);
    this.bus = new CanBusEmulator({
      bitrate: this.bitrate,
      sessionId: this.sessionId,
      captureWaveform: false
    });
    this.bus.registerNode('GATEWAY');
    this.bus.registerNode('FLIGHT_GCS', { filter: id => this.gcsFilter.has(id) });
    this.canFault = null;
    this.canRetryLimit = 0;
    this.sourceRows = new Map(this.rows.map((row, i) => [Math.round(row.t_s * 1e6), i]));
    if (settings) configureFlightBus(this, settings);
  }
  // UART -> CAN handoff: CAN frames are created only from actual verified UART RX sentences,
  // never directly from source CSV records prior to the conversion boundary.
  adoptVerifiedUart(uart) {
    if (!uart || !Array.isArray(uart.receivedEvents)) throw Error('UART_EVIDENCE_REQUIRED');
    const controls = {
      fault: this.canFault,
      retry: this.canRetryLimit,
      filter: new Set(this.gcsFilter),
      listen: this.bus.nodes.get('FLIGHT_GCS')?.isListenOnly
    };
    this.reset();
    this.canFault = controls.fault;
    this.canRetryLimit = controls.retry;
    this.gcsFilter = controls.filter;
    this.bus.nodes.get('FLIGHT_GCS').isListenOnly = !!controls.listen;
    this.bus.busFreeUs = this.busFreeUs = uart.simUs;
    this.index = uart.index;
    this.nextPwr = uart.nextPwr;
    // Transfer only receiver-observed evidence, never regenerated CSV data.
    this.uartCaptures = (uart.uartCaptures || []).slice(-16);
    this.lastUartWire = this.uartCaptures.at(-1) || null;
    for (const type of types) {
      const a = uart.channels[type],
        b = this.channels[type];
      b.connected = a.connected;
      b.baud = a.baud;
      b.rxBaud = a.rxBaud;
      b.rxFollowTx = a.rxFollowTx;
      b.busyUntilUs = a.busyUntilUs;
      b.last = a.last;
      b.queued = a.queued;
      b.dropped = a.dropped;
      b.received = a.received;
      b.lastFinishUs = a.lastFinishUs;
    }
    for (const ev of uart.receivedEvents) {
      const decoded = parseSentence(ev.sentence);
      if (decoded.type !== ev.type) throw Error('UART_EVIDENCE_TYPE_MISMATCH');
      this.state[ev.type] = {
        ...decoded.values,
        receivedUs: ev.timeUs,
        sourceUs: ev.sourceUs,
        sourceRow: ev.sourceRow ?? this.sourceRows.get(ev.sourceUs) ?? null
      };
      this.trace.push({
        stage: 'UART_RX',
        type: ev.type,
        timeUs: ev.timeUs,
        outcome: 'ACCEPT',
        evidence: 'TRANSFERRED_VERIFIED_UART_RX'
      });
      this.makeCan(ev.type, ev.timeUs);
      if (ev.type === 'GPS')
        for (const type of ['AIR', 'PWR'])
          if (this.awaitingGps[type]) {
            this.makeCan(type, ev.timeUs);
            delete this.awaitingGps[type];
          }
    }
    this.pending = uart.pending.map(ev => ({
      time: ev.end,
      type: ev.type,
      bits: [...ev.bits],
      rowTime: ev.sourceUs,
      start: ev.start,
      txBaud: ev.txBaud,
      sourceRow: ev.sourceRow,
      uiFaultInjected: ev.uiFaultInjected
    }));
    this.processThrough(uart.simUs);
    return this;
  }
  // Time-driven independent UART queues: serial completion feeds Gateway; not the source row.
  inject(type, row, sourceUs) {
    let ch = this.channels[type];
    const sentence = createSentence(type, row),
      tx = serialize8n1(sentence, ch.baud);
    const start = Math.max(sourceUs, ch.busyUntilUs),
      end = start + tx.durationUs;
    ch.busyUntilUs = end;
    ch.queued = Math.max(0, Math.ceil(((end - sourceUs) * ch.baud) / 1e7));
    ch.last = sentence.trim();
    this.pending.push({
      time: end,
      type,
      sentence,
      bits: tx.bits,
      rowTime: sourceUs,
      start,
      txBaud: ch.baud,
      sourceRow: this.index - 1
    });
    this.trace.push({ stage: 'UART_TX', type, sourceUs, start, end, length: tx.bytes.length });
  }
  processThrough(untilUs) {
    untilUs = Math.max(this.simUs, untilUs);
    this.pending.sort((a, b) => a.time - b.time || types.indexOf(a.type) - types.indexOf(b.type));
    while (this.pending.length && this.pending[0].time <= untilUs) {
      let ev = this.pending.shift(),
        ch = this.channels[ev.type];
      ch.queued = Math.max(0, ch.queued - 1);
      if (!ch.connected) {
        ch.dropped++;
        this.trace.push({
          stage: 'UART_RX',
          type: ev.type,
          timeUs: ev.time,
          outcome: 'DROP',
          reason: 'DISCONNECTED'
        });
        continue;
      }
      try {
        const sampled = receive8n1(ev.bits, {
          txBaud: ev.txBaud ?? ch.baud,
          rxBaud: ch.rxFollowTx ? (ev.txBaud ?? ch.baud) : ch.rxBaud,
          startUs: ev.start ?? 0
        });
        ch.lastSamples = sampled.samples;
        const decoded = parseSentence(sampled.text);
        if (decoded.type !== ev.type) throw Error('UART_TYPE_MISMATCH');
        this.lastUartWire = {
          outcome: 'ACCEPT',
          type: ev.type,
          sourceRow: ev.sourceRow ?? this.sourceRows.get(ev.rowTime) ?? null,
          txBaud: ev.txBaud ?? ch.baud,
          rxBaud: sampled.rxBaud,
          startUs: ev.start ?? 0,
          endUs: ev.time,
          bits: [...ev.bits],
          samples: sampled.samples,
          rxText: sampled.text
        };
        this.uartCaptures.push(this.lastUartWire);
        if (this.uartCaptures.length > 16) this.uartCaptures.shift();
        this.state[decoded.type] = {
          ...decoded.values,
          receivedUs: ev.time,
          sourceUs: ev.rowTime,
          sourceRow: ev.sourceRow ?? this.sourceRows.get(ev.rowTime) ?? null
        };
        ch.received++;
        ch.lastFinishUs = ev.time;
        this.trace.push({ stage: 'UART_RX', type: ev.type, timeUs: ev.time, outcome: 'ACCEPT' });
        this.makeCan(decoded.type, ev.time);
        if (decoded.type === 'GPS') {
          for (const type of ['AIR', 'PWR']) {
            if (this.awaitingGps[type]) {
              this.makeCan(type, ev.time);
              delete this.awaitingGps[type];
            }
          }
        }
      } catch (e) {
        ch.lastSamples = e.samples || ch.lastSamples;
        ch.dropped++;
        this.trace.push({
          stage: 'UART_RX',
          type: ev.type,
          timeUs: ev.time,
          outcome: 'DROP',
          reason: e.message
        });
      }
    }
    this.deliverDue(untilUs);
    this.simUs = untilUs;
  }
  deliverDue(untilUs) {
    this.deliveries.sort((a, b) => a.end - b.end);
    while (this.deliveries.length && this.deliveries[0].end <= untilUs) {
      const d = this.deliveries.shift();
      const { entry, id, data, end } = d;
      entry.rxCompleted = true;
      entry.delivered = entry.deliveryEligible;
      if (entry.ok) this.canRx++;
      if (entry.delivered) {
        const values = decode(id, data);
        entry.values = values;
        this.signals[id] = {
          ...values,
          receivedUs: end,
          source: 'CAN RX',
          sessionId: this.sessionId,
          attemptId: entry.attemptId
        };
      } else this.canDrops++;
      this.trace.push({
        stage: 'CAN_RX',
        sessionId: this.sessionId,
        attemptId: entry.attemptId,
        timeUs: end,
        id,
        crc: entry.crc,
        outcome: entry.delivered ? 'DELIVERED' : entry.ok ? 'FILTERED' : 'DROP',
        errors: entry.errors
      });
    }
  }
  makeCan(type, time) {
    let ids = type === 'ATT' ? [16] : type === 'AIR' ? [32] : type === 'GPS' ? [48, 64] : [80];
    for (const id of ids) {
      if ((id === 32 || id === 80) && !this.state.GPS) {
        this.awaitingGps[type] = true;
        continue;
      }
      const values = {};
      for (const [name, key] of Object.entries(fieldMap[id])) {
        const origin =
          (id === 32 && name === 'GPS_FIX') || (id === 80 && name === 'GPS_SATS') ? 'GPS' : type;
        values[name] = this.state[origin]?.[key];
      }
      if (id === 32) values.AIRSPEED_VALID = values.AIRSPEED > 0 ? 1 : 0;
      if (id === 80) values.COUNTER = this.counter++ % 16;
      try {
        const data = encode(id, values);
        this.queueFrame(id, data, time, {
          sourceUs: this.state[type]?.sourceUs ?? time,
          sourceRow: this.state[type]?.sourceRow
        });
      } catch (e) {
        this.trace.push({ stage: 'GATEWAY', timeUs: time, id, outcome: 'DROP', reason: e.message });
      }
    }
  }
  queueFrame(
    id,
    data,
    time,
    { sourceUs = time, sourceRow = this.sourceRows.get(sourceUs) ?? null } = {}
  ) {
    const frame = createFrame(id, data),
      transmission = { nodeId: 'GATEWAY', frame, sessionId: this.sessionId };
    const fault = scheduledCanFault(this, sourceRow, id);
    const options = {
      startUs: time,
      fault,
      retryLimit: Math.max(0, Math.min(3, Number(this.canRetryLimit) || 0))
    };
    const results = options.retryLimit
      ? this.bus.transmitBatch([transmission], options)
      : [this.bus.transmit(transmission, options)];
    let entry;
    for (const result of results) {
      const start = result.startUs,
        end = result.endUs;
      this.busFreeUs = end;
      entry = {
        timeUs: start,
        endUs: end,
        id,
        sourceUs,
        sourceRow,
        scheduledFault: fault,
        sessionId: this.sessionId,
        attemptId: result.attemptId,
        attempt_id: result.attemptId,
        messageId: result.messageId,
        bitrate: this.bitrate,
        source: messages[id]?.node || 'CAN',
        crc: frame.crc,
        bytes: data,
        bits: result.frame.wire.length,
        stuffedBits: result.frame.wire.filter(b => b.stuff).length,
        ok: result.ok,
        acked: result.acked,
        blocked: !!result.blocked,
        rxCompleted: false,
        delivered: false,
        deliveryEligible:
          result.ok &&
          result.acked &&
          result.receivers.some(r => r.nodeId === 'FLIGHT_GCS' && r.accepted),
        errors: result.errors,
        events: result.events,
        frame: result.frame
      };
      this.frames.push(entry);
      if (this.frames.length > 10000) this.frames.shift();
      this.deliveries.push({ entry, id, data: result.payload, end });
    }
    return entry;
  }
  next() {
    if (this.index >= this.rows.length) {
      this.processThrough(Math.max(this.simUs, ...this.pending.map(e => e.time), this.busFreeUs));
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
  runAll() {
    while (this.next()) {}
    this.processThrough(Math.max(this.simUs, ...this.pending.map(e => e.time), this.busFreeUs));
    return this;
  }
}
