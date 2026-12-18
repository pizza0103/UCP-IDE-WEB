// Virtual CAN bus: nodes, arbitration, bit timing and error handling, using the frame format in frame.js. Deterministic teaching
// model: logical sampled bits and nominal voltages, not an ISO conformance model.
import { bitStuff } from './frame.js';
export const VOLTAGE_LEVELS = {
  DOMINANT: { can_h: 3.5, can_l: 1.5, diff: 2, bit: 0 },
  RECESSIVE: { can_h: 2.5, can_l: 2.5, diff: 0, bit: 1 }
};
export const NODE_STATE = {
  ERROR_ACTIVE: 'ERROR_ACTIVE',
  ERROR_PASSIVE: 'ERROR_PASSIVE',
  BUS_OFF: 'BUS_OFF'
};
export class CanNode {
  constructor(id, { isListenOnly = false, filter = () => true, recoveryPolicy = 'auto' } = {}) {
    Object.assign(this, {
      id,
      isListenOnly,
      filter,
      recoveryPolicy,
      tec: 0,
      rec: 0,
      state: NODE_STATE.ERROR_ACTIVE,
      errorWarning: false,
      transmitReadyUs: 0,
      recoverySequences: 0,
      recessiveRun: 0,
      recoveryRequested: false
    });
  }
  updateState() {
    this.errorWarning = this.tec >= 96 || this.rec >= 96;
    this.state =
      this.tec > 255
        ? NODE_STATE.BUS_OFF
        : this.tec >= 128 || this.rec >= 128
          ? NODE_STATE.ERROR_PASSIVE
          : NODE_STATE.ERROR_ACTIVE;
    return this.state;
  }
  recordTxSuccess() {
    this.tec = Math.max(0, this.tec - 1);
    this.updateState();
  }
  recordRxSuccess() {
    this.rec = this.rec > 127 ? 127 : Math.max(0, this.rec - 1);
    this.updateState();
  }
  recordTxError({
    type,
    dominantDuringPassiveError = false,
    arbitrationStuffError = false,
    dominantRun,
    afterPassiveErrorFlag = false
  } = {}) {
    if (dominantRun !== undefined)
      this.tec += dominantRunPenalty(dominantRun, afterPassiveErrorFlag);
    else if (
      !(type === 'STUFF_ERROR' && arbitrationStuffError) &&
      !(
        this.state === NODE_STATE.ERROR_PASSIVE &&
        type === 'ACK_ERROR' &&
        !dominantDuringPassiveError
      )
    )
      this.tec += 8;
    this.updateState();
  }
  recordRxError({
    type,
    duringActiveErrorFlag = false,
    firstDominantAfterFlag = false,
    dominantRun,
    afterPassiveErrorFlag = false
  } = {}) {
    if (dominantRun !== undefined)
      this.rec += dominantRunPenalty(dominantRun, afterPassiveErrorFlag);
    else
      this.rec += firstDominantAfterFlag || (type === 'BIT_ERROR' && duringActiveErrorFlag) ? 8 : 1;
    this.updateState();
  }
  // Compatibility method now requests recovery; it cannot bypass wire observation.
  resetBusOff() {
    this.recoveryRequested = true;
    return this.tryRecover();
  }
  tryRecover() {
    if (
      this.state === NODE_STATE.BUS_OFF &&
      this.recoverySequences >= 128 &&
      (this.recoveryPolicy === 'auto' || this.recoveryRequested)
    ) {
      this.tec = this.rec = 0;
      this.updateState();
      this.transmitReadyUs = 0;
      this.recoverySequences = this.recessiveRun = 0;
      this.recoveryRequested = false;
      return true;
    }
    return false;
  }
}
// Rule 6: first penalty at 14 dominant samples including an active flag,
// or at 8 dominant samples after a passive flag; another +8 every eight.
function dominantRunPenalty(run, passive) {
  const first = passive ? 8 : 14;
  return run < first ? 0 : (1 + Math.floor((run - first) / 8)) * 8;
}
// Independent receive CRC implementation; deliberately not the TX crc15 helper.
function receiverCrc(bits) {
  let register = 0;
  for (const bit of bits) {
    const feedback = ((register & 0x4000) !== 0) !== Boolean(bit);
    register = (register * 2) & 0x7fff;
    if (feedback) register ^= 0x4599;
  }
  return register;
}
const number = bits => bits.reduce((n, b) => n * 2 + b, 0);
export class CanBusEmulator {
  constructor({ bitrate = 500000, sessionId = 'MANUAL_CAN', captureWaveform = true } = {}) {
    if (!Number.isFinite(bitrate) || bitrate <= 0) throw Error('INVALID_BITRATE');
    Object.assign(this, {
      bitrate,
      bitTimeUs: 1e6 / bitrate,
      sessionId,
      captureWaveform,
      nodes: new Map(),
      events: [],
      attempts: [],
      busFreeUs: 0,
      sequence: 0,
      messageSequence: 0
    });
  }
  registerNode(id, options = {}) {
    const n = new CanNode(id, options);
    this.nodes.set(id, n);
    return n;
  }
  recordEvent(e) {
    const node = this.nodes.get(e.nodeId);
    const sessionId = e.sessionId || this.sessionId;
    const event = {
      ...e,
      sessionId,
      field: e.field || 'BUS',
      bitIndex: e.bitIndex ?? 0,
      session_id: sessionId,
      message_id: e.messageId ?? null,
      attempt_id: e.attemptId ?? null,
      node_id: e.nodeId,
      sim_time_ns: Math.round((e.timeUs ?? this.busFreeUs) * 1000),
      stage: e.type,
      outcome: e.type,
      frame_id: e.id ?? null,
      bit_index: e.bitIndex ?? 0,
      wire_bit: e.wireBit ?? null,
      tec: node?.tec ?? 0,
      rec: node?.rec ?? 0,
      parent_trace_ids: []
    };
    this.events.push(event);
    return event;
  }
  arbitrate(transmissions) {
    let contenders = transmissions.filter(t => {
        const n = this.nodes.get(t.nodeId);
        return !n || (n.state !== NODE_STATE.BUS_OFF && !n.isListenOnly);
      }),
      losers = [];
    if (!contenders.length) return null;
    let arbitrationBit = -1;
    // Only SOF, ID and RTR participate. Data disagreement is a bit error.
    const arb = t => t.frame.logical.filter(b => ['SOF', 'ID', 'RTR'].includes(b.field));
    for (let i = 0; i < 13 && contenders.length > 1; i++) {
      const bus = Math.min(...contenders.map(t => arb(t)[i]?.bit ?? 1));
      const lost = contenders.filter(t => (arb(t)[i]?.bit ?? 1) !== bus);
      for (const t of lost)
        losers.push({
          ...t,
          lostAtBit: t.frame.wire.findIndex(
            b => b.field === arb(t)[i]?.field && b.fieldIndex === arb(t)[i]?.fieldIndex
          ),
          reason: 'ARBITRATION_LOST'
        });
      contenders = contenders.filter(t => !lost.includes(t));
      if (lost.length) arbitrationBit = i;
    }
    return { winner: contenders[0], contenders, losers, arbitrationBit };
  }
  detectErrors(
    frame,
    {
      busAckBit = frame.wire.find(b => b.field === 'ACK')?.bit ?? 1,
      forceBitError = false,
      bitErrorIndex
    } = {}
  ) {
    const errors = [],
      wire = frame.wire;
    const add = (type, i, desc) =>
      errors.push({
        type,
        bitIndex: Math.max(0, i),
        field: wire[Math.max(0, i)]?.field || 'BUS',
        desc
      });
    if (forceBitError)
      add(
        'BIT_ERROR',
        bitErrorIndex ?? wire.findIndex(b => b.field.startsWith('DATA')),
        'Transmitter sampled a different bus bit outside arbitration'
      );
    const end = wire.findIndex(b => b.field === 'CRC_DELIM');
    const logical = [];
    let last = null,
      run = 0,
      stuffBad = false;
    for (let i = 0; i < end; i++) {
      const bit = wire[i].bit;
      if (run === 5) {
        if (bit === last) {
          add('STUFF_ERROR', i, 'Expected complementary stuff bit');
          stuffBad = true;
          break;
        }
        last = bit;
        run = 1;
        continue;
      }
      logical.push({ bit, index: i });
      if (bit === last) run++;
      else {
        last = bit;
        run = 1;
      }
    }
    if (!stuffBad && logical.length >= 34) {
      const bits = logical.map(b => b.bit),
        dlc = number(bits.slice(15, 19));
      const expected = 19 + dlc * 8 + 15;
      if (dlc > 8 || bits.length !== expected)
        add('FORM_ERROR', Math.max(0, end), 'Observed DLC/length is invalid');
      else if (receiverCrc(bits.slice(0, -15)) !== number(bits.slice(-15)))
        add('CRC_ERROR', logical.at(-1).index, 'Independent receive CRC differs from observed CRC');
    }
    if (
      end < 0 ||
      logical.length < 34 ||
      wire.filter(b => b.field === 'ACK').length !== 1 ||
      wire.filter(b => b.field === 'ACK_DELIM').length !== 1 ||
      wire.filter(b => b.field === 'EOF').length !== 7
    )
      add('FORM_ERROR', Math.max(0, end), 'Missing or truncated fixed frame fields');
    for (let i = 0; i < wire.length; i++)
      if (['CRC_DELIM', 'ACK_DELIM', 'EOF', 'IFS'].includes(wire[i].field) && wire[i].bit !== 1) {
        add('FORM_ERROR', i, 'Fixed recessive field sampled dominant');
        break;
      }
    if (busAckBit !== 0)
      add(
        'ACK_ERROR',
        wire.findIndex(b => b.field === 'ACK'),
        'No active receiver drove dominant ACK'
      );
    return errors;
  }
  generatePhysicalWaveform(frame, startUs = 0) {
    const samples = frame.wire.map((b, i) => ({
      timeUs: startUs + i * this.bitTimeUs,
      bitIndex: i,
      bit: b.bit,
      field: b.field,
      isStuff: !!b.stuff,
      ...(b.bit === 0 ? VOLTAGE_LEVELS.DOMINANT : VOLTAGE_LEVELS.RECESSIVE)
    }));
    if (samples.length)
      samples.push({
        ...samples.at(-1),
        timeUs: startUs + frame.wire.length * this.bitTimeUs,
        terminal: true
      });
    return samples;
  }
  // Resolve local controller outputs at every sampled bit. An error flag is a
  // per-node signal, not a replacement six-bit bus decoration: other controllers
  // detect its stuff/form violation and may extend the dominant bus interval.
  buildErrorResponse(
    frame,
    transmitters,
    receivers,
    primary,
    { dominantErrorBits = 0, transmitterWires = [] } = {}
  ) {
    if (!Number.isInteger(dominantErrorBits) || dominantErrorBits < 0 || dominantErrorBits > 1024)
      throw Error('INVALID_DOMINANT_ERROR_BITS');
    const original = frame.wire,
      crcDelimiter = original.findIndex(b => b.field === 'CRC_DELIM'),
      ackIndex = original.findIndex(b => b.field === 'ACK'),
      ackDelimiter = original.findIndex(b => b.field === 'ACK_DELIM');
    const states = [
      ...transmitters.map((n, i) => ({
        node: n,
        transmitter: true,
        intended: transmitterWires[i] || original
      })),
      ...receivers.filter(n => !n.isListenOnly).map(n => ({ node: n, transmitter: false }))
    ].map(s => ({ ...s, last: null, run: 0, signal: null, pending: null, error: null }));
    const schedule = (s, error, start = error.bitIndex + 1) => {
      if (s.signal) return;
      if (s.pending === null || start < s.pending) {
        s.error = error;
        s.pending = start;
      }
    };
    for (const s of states) {
      if (primary.type === 'CRC_ERROR') {
        if (s.transmitter) schedule(s, { type: 'ACK_ERROR', bitIndex: ackIndex });
        else schedule(s, primary, ackDelimiter + 1);
      } else if (
        primary.type !== 'BIT_ERROR' ||
        (s.transmitter && s.intended[primary.bitIndex]?.bit !== original[primary.bitIndex]?.bit)
      )
        schedule(s, primary);
    }
    if (!states.some(s => s.pending !== null))
      schedule(
        states.find(s => s.transmitter),
        primary
      );
    const firstStart = Math.min(...states.filter(s => s.pending !== null).map(s => s.pending)),
      wire = [],
      signals = [];
    for (let i = 0; i < original.length + dominantErrorBits + 64; i++) {
      if (
        i >= firstStart &&
        signals.length &&
        signals.every(s => s.endBitIndex !== null && s.endBitIndex <= i) &&
        states.every(s => s.pending === null) &&
        i >= firstStart + dominantErrorBits
      )
        break;
      for (const s of states)
        if (s.pending === i && !s.signal) {
          const dominant = s.node.state === NODE_STATE.ERROR_ACTIVE;
          s.signal = {
            nodeId: s.node.id,
            transmitter: s.transmitter,
            type: s.error.type,
            detectedBitIndex: s.error.bitIndex,
            startBitIndex: i,
            endBitIndex: dominant ? i + 6 : null,
            dominant,
            passive: !dominant,
            last: null,
            run: 0
          };
          signals.push(s.signal);
          s.pending = null;
        }
      const externalDominant = i >= firstStart && i < firstStart + dominantErrorBits;
      const drivers = states.map(s => {
        const flag =
          s.signal &&
          i >= s.signal.startBitIndex &&
          (s.signal.endBitIndex === null || i < s.signal.endBitIndex);
        const field = flag
          ? 'ERROR_FLAG'
          : s.signal
            ? 'ERROR_DELIM'
            : s.transmitter
              ? original[i]?.field || 'IDLE'
              : 'IDLE';
        const bit = flag
          ? s.signal.dominant
            ? 0
            : 1
          : s.signal
            ? 1
            : s.transmitter
              ? s.intended[i]?.field === 'ACK'
                ? 1
                : (s.intended[i]?.bit ?? 1)
              : original[i]?.field === 'ACK' && frame.ackObserved === 0
                ? 0
                : 1;
        return { nodeId: s.node.id, bit, field };
      });
      if (externalDominant)
        drivers.push({ nodeId: 'FAULT_INJECTION', bit: 0, field: 'DOMINANT_FAULT' });
      const bit =
        i < firstStart ? (original[i]?.bit ?? 1) : Math.min(1, ...drivers.map(d => d.bit));
      wire.push(
        i < firstStart
          ? { ...original[i], drivers }
          : { bit, field: 'ERROR_FLAG', fieldIndex: i - firstStart, drivers }
      );
      for (const s of states) {
        if (s.signal) {
          const f = s.signal;
          if (!f.dominant && f.endBitIndex === null) {
            if (f.last === bit) f.run++;
            else {
              f.last = bit;
              f.run = 1;
            }
            if (f.run === 6) f.endBitIndex = i + 1;
          }
          continue;
        }
        const fixed = ['CRC_DELIM', 'ACK_DELIM', 'EOF'].includes(original[i]?.field);
        if (i >= firstStart && fixed && bit === 0) schedule(s, { type: 'FORM_ERROR', bitIndex: i });
        if (i < crcDelimiter) {
          if (bit === s.last) s.run++;
          else {
            s.last = bit;
            s.run = 1;
          }
          if (i >= firstStart && s.run === 6) schedule(s, { type: 'STUFF_ERROR', bitIndex: i });
        }
        if (
          i >= firstStart &&
          s.transmitter &&
          s.intended[i] &&
          s.intended[i].field !== 'ACK' &&
          bit !== s.intended[i].bit
        )
          schedule(s, { type: 'BIT_ERROR', bitIndex: i });
      }
      if (
        i >= firstStart &&
        signals.length &&
        signals.every(s => s.endBitIndex !== null && s.endBitIndex <= i + 1) &&
        states.every(s => s.pending === null) &&
        !externalDominant
      )
        break;
    }
    const delimiterBitIndex = wire.length;
    for (let i = 0; i < 8; i++)
      wire.push({
        bit: 1,
        field: 'ERROR_DELIM',
        fieldIndex: i,
        drivers: states.map(s => ({ nodeId: s.node.id, bit: 1, field: 'ERROR_DELIM' }))
      });
    for (let i = 0; i < 3; i++) wire.push({ bit: 1, field: 'IFS', fieldIndex: i });
    for (const s of signals) {
      delete s.last;
      delete s.run;
      s.delimiterBitIndex = wire.findIndex((b, i) => i >= s.endBitIndex && b.bit === 1);
      s.dominantDuringPassiveError =
        !s.dominant && wire.slice(s.startBitIndex, s.endBitIndex).some(b => b.bit === 0);
    }
    return { wire, signals, delimiterBitIndex, firstStart };
  }
  transmit(transmission, { fault = null, startUs = this.busFreeUs, collisionFrames = [] } = {}) {
    const { nodeId, frame } = transmission;
    if (
      !frame ||
      !Number.isInteger(frame.id) ||
      frame.id < 0 ||
      frame.id > 0x7ff ||
      !Array.isArray(frame.data) ||
      frame.data.length > 8 ||
      frame.data.some(b => !Number.isInteger(b) || b < 0 || b > 255)
    )
      throw Error('INVALID_CAN_FRAME');
    const sessionId = transmission.sessionId || this.sessionId,
      node = this.nodes.get(nodeId) || this.registerNode(nodeId);
    const start = Math.max(startUs, this.busFreeUs, node.transmitReadyUs);
    if (start > this.busFreeUs)
      this.observeRecessiveBits(Math.floor((start - this.busFreeUs) / this.bitTimeUs));
    const offObservers = [...this.nodes.values()].filter(n => n.state === NODE_STATE.BUS_OFF);
    const attemptId = ++this.sequence,
      messageId = transmission.messageId ?? ++this.messageSequence;
    let observed = {
      ...frame,
      wire: frame.wire.map(b => ({ ...b })),
      stuffed: frame.stuffed.map(b => ({ ...b }))
    };
    if (node.state === NODE_STATE.BUS_OFF || node.isListenOnly) {
      const result = {
        attemptId,
        sessionId,
        nodeId,
        ok: false,
        acked: false,
        accepted: false,
        blocked: true,
        frame: observed,
        errors: [],
        events: [],
        receivers: [],
        startUs: start,
        endUs: start,
        waveform: []
      };
      this.attempts.push(result);
      return result;
    }
    const faultOptions = typeof fault === 'object' && fault ? fault : {};
    fault = typeof fault === 'string' ? fault.toUpperCase() : fault?.type || null;
    if (fault === 'CRC_ERROR') {
      const corrupt = frame.logical.map(b => ({ ...b }));
      corrupt[corrupt.length - 1].bit ^= 1;
      observed.wire = [
        ...bitStuff(corrupt),
        ...frame.wire
          .filter(b => ['CRC_DELIM', 'ACK', 'ACK_DELIM', 'EOF', 'IFS'].includes(b.field))
          .map(b => ({ ...b }))
      ];
    }
    if (fault === 'STUFF_ERROR') {
      let i = observed.wire.findIndex(b => b.stuff);
      if (i >= 0) observed.wire[i].bit = observed.wire[i - 1].bit;
    }
    if (fault === 'FORM_ERROR') observed.wire.find(b => b.field === 'CRC_DELIM').bit = 0;
    if (fault === 'BIT_ERROR') {
      const b =
        observed.wire.find(b => b.field.startsWith('DATA')) ||
        observed.wire.find(b => b.field === 'CRC');
      b.bit ^= 1;
    }
    const collision = collisionFrames.some(f =>
      f.wire.some((b, i) => b.bit !== frame.wire[i]?.bit)
    );
    if (collision)
      for (let i = 0; i < observed.wire.length; i++)
        observed.wire[i].bit = Math.min(
          observed.wire[i].bit,
          ...collisionFrames.map(f => f.wire[i]?.bit ?? 1)
        );
    const receivers = [...this.nodes.values()].filter(
      n =>
        n.id !== nodeId &&
        n.state !== NODE_STATE.BUS_OFF &&
        !transmission.coTransmitters?.includes(n.id)
    );
    const bitErrorIndex = observed.wire.findIndex(
      (b, i) =>
        (b.bit !== frame.wire[i]?.bit || collisionFrames.some(f => f.wire[i]?.bit !== b.bit)) &&
        !['SOF', 'ID', 'RTR', 'STUFF', 'ACK'].includes(b.field)
    );
    const preliminary = this.detectErrors(observed, {
      busAckBit: 0,
      forceBitError: fault === 'BIT_ERROR' || collision,
      bitErrorIndex
    });
    const valid = preliminary.length === 0;
    const acked = valid && fault !== 'ACK_ERROR' && receivers.some(n => !n.isListenOnly);
    const ack = observed.wire.find(b => b.field === 'ACK');
    ack.bit = acked ? 0 : 1;
    observed.ackObserved = ack.bit;
    let raw = this.detectErrors(observed, {
      busAckBit: ack.bit,
      forceBitError: fault === 'BIT_ERROR' || collision,
      bitErrorIndex
    });
    if (!receivers.length) raw = raw.filter(e => e.type !== 'CRC_ERROR');
    if (raw.some(e => e.type !== 'ACK_ERROR')) raw = raw.filter(e => e.type !== 'ACK_ERROR');
    const transmitters = [
      node,
      ...(transmission.coTransmitters || []).map(id => this.nodes.get(id)).filter(Boolean)
    ];
    let errorSignal = null,
      errorSignals = [],
      errorDelimiterBitIndex = null;
    if (raw.length) {
      const primary = raw.reduce((a, b) => (a.bitIndex <= b.bitIndex ? a : b));
      raw = [primary];
      const response = this.buildErrorResponse(observed, transmitters, receivers, primary, {
        ...faultOptions,
        transmitterWires: [frame.wire, ...collisionFrames.map(f => f.wire)]
      });
      observed.wire = response.wire;
      errorSignals = response.signals;
      errorDelimiterBitIndex = response.delimiterBitIndex;
      const dominant = errorSignals.some(s => s.dominant);
      errorSignal = {
        dominant,
        passive: !dominant,
        bitIndex: response.firstStart,
        type: primary.type
      };
    }
    const end = start + observed.wire.length * this.bitTimeUs;
    this.busFreeUs = end;
    const decorate = e => ({
      ...e,
      attemptId,
      messageId,
      sessionId,
      id: frame.id,
      nodeId: e.nodeId ?? nodeId,
      timeUs: start + e.bitIndex * this.bitTimeUs,
      session_id: sessionId,
      message_id: messageId,
      attempt_id: attemptId,
      node_id: e.nodeId ?? nodeId,
      sim_time_ns: Math.round((start + e.bitIndex * this.bitTimeUs) * 1000),
      stage: e.type,
      outcome: e.type === 'CAN_RX' ? 'ACCEPT' : e.type.endsWith('_ERROR') ? 'DROP' : e.type,
      frame_id: frame.id,
      field: e.field,
      bit_index: e.bitIndex,
      wire_bit: observed.wire[e.bitIndex]?.bit ?? null,
      tec: node.tec,
      rec: node.rec,
      parent_trace_ids: []
    });
    const errors = raw.map(e => {
      const detector = ['CRC_ERROR', 'FORM_ERROR', 'STUFF_ERROR'].includes(e.type)
        ? receivers.find(n => !n.isListenOnly) || receivers[0]
        : null;
      const out = decorate(e);
      if (detector) {
        out.nodeId = out.node_id = detector.id;
      }
      return out;
    });
    const ok = errors.length === 0;
    const rx = receivers.map(n => ({
      nodeId: n.id,
      valid,
      acked: acked && !n.isListenOnly,
      accepted: ok && n.filter(frame.id),
      listenOnly: n.isListenOnly
    }));
    const event = (type, bitIndex = 0, field = 'SOF', extra = {}) =>
      decorate({ type, bitIndex, field, ...extra });
    const events = [
      event('CAN_TX'),
      ...errors,
      event(ok ? 'CAN_RX' : 'CAN_DROP', observed.wire.length - 1, 'IFS')
    ];
    if (ok) {
      for (const n of transmitters) n.recordTxSuccess();
      for (const n of receivers) if (!n.isListenOnly) n.recordRxSuccess();
    } else {
      for (const signal of errorSignals) {
        const n = this.nodes.get(signal.nodeId);
        const bit = frame.wire[signal.detectedBitIndex],
          prior = frame.wire.slice(0, signal.detectedBitIndex).findLast(b => b.field !== 'STUFF');
        const arbitrationStuffError =
          signal.type === 'STUFF_ERROR' &&
          bit?.stuff &&
          bit.bit === 1 &&
          observed.wire[signal.detectedBitIndex]?.bit === 0 &&
          ['SOF', 'ID'].includes(prior?.field);
        const context = {
          type: signal.type,
          dominantDuringPassiveError: signal.dominantDuringPassiveError,
          arbitrationStuffError
        };
        signal.transmitter ? n.recordTxError(context) : n.recordRxError(context);
        if (!signal.transmitter && observed.wire[signal.endBitIndex]?.bit === 0)
          n.recordRxError({ firstDominantAfterFlag: true });
        const samples = observed.wire.slice(
          signal.dominant ? signal.startBitIndex : signal.endBitIndex,
          errorDelimiterBitIndex
        );
        let run = 0;
        for (const b of samples) {
          if (b.bit === 0) {
            run++;
            const first = signal.dominant ? 14 : 8;
            if (run >= first && (run - first) % 8 === 0) {
              const c = { dominantRun: first, afterPassiveErrorFlag: !signal.dominant };
              signal.transmitter ? n.recordTxError(c) : n.recordRxError(c);
            }
          } else run = 0;
        }
        events.push(
          event(
            signal.dominant ? 'ACTIVE_ERROR_FLAG' : 'PASSIVE_ERROR_FLAG',
            signal.startBitIndex,
            'ERROR_FLAG',
            {
              nodeId: signal.nodeId,
              node_id: signal.nodeId,
              errorType: signal.type,
              endBitIndex: signal.endBitIndex,
              delimiterBitIndex: signal.delimiterBitIndex
            }
          )
        );
      }
      // A passive ACK flag cannot corrupt a good receiver's data frame.
      for (const n of receivers)
        if (!n.isListenOnly && !errorSignals.some(s => s.nodeId === n.id) && valid)
          n.recordRxSuccess();
    }
    for (const n of transmitters)
      n.transmitReadyUs = n.state === NODE_STATE.ERROR_PASSIVE ? end + 8 * this.bitTimeUs : end;
    for (const n of receivers)
      if (!n.isListenOnly) n.transmitReadyUs = Math.min(n.transmitReadyUs, end);
    if (node.state === NODE_STATE.BUS_OFF) {
      node.recoverySequences = node.recessiveRun = 0;
      events.push(event('BUS_OFF'));
    }
    // Receive payload is decoded from sampled wire after de-stuff, never frame.data.
    let payload = [];
    if (valid) {
      const bits = [];
      let last = null,
        run = 0;
      for (const b of observed.wire.slice(
        0,
        observed.wire.findIndex(b => b.field === 'CRC_DELIM')
      )) {
        if (run === 5) {
          last = b.bit;
          run = 1;
          continue;
        }
        bits.push(b.bit);
        if (b.bit === last) run++;
        else {
          last = b.bit;
          run = 1;
        }
      }
      const count = number(bits.slice(15, 19));
      payload = Array.from({ length: count }, (_, i) => number(bits.slice(19 + i * 8, 27 + i * 8)));
    }
    for (const e of events) {
      const observer = this.nodes.get(e.nodeId) || node;
      e.tec = observer.tec;
      e.rec = observer.rec;
    }
    observed.bits = observed.wire.length;
    // Controllers already bus-off before this attempt still observe actual bus bits.
    for (const n of offObservers)
      for (let i = 0; i < observed.wire.length && n.state === NODE_STATE.BUS_OFF; i++) {
        if (observed.wire[i].bit === 0) n.recessiveRun = 0;
        else if (++n.recessiveRun === 11) {
          n.recoverySequences++;
          n.recessiveRun = 0;
          if (n.tryRecover())
            this.recordEvent({
              type: 'BUS_RECOVERED',
              nodeId: n.id,
              field: observed.wire[i].field,
              bitIndex: i,
              timeUs: start + (i + 1) * this.bitTimeUs
            });
        }
      }
    const result = {
      attemptId,
      messageId,
      sessionId,
      nodeId,
      id: frame.id,
      ok,
      acked,
      accepted: rx.some(n => n.accepted),
      payload,
      errorSignal,
      errorSignals,
      errorDelimiterBitIndex,
      suspendUntilUs: node.transmitReadyUs,
      frame: observed,
      errors,
      events,
      receivers: rx,
      startUs: start,
      endUs: end,
      waveform: this.captureWaveform ? this.generatePhysicalWaveform(observed, start) : []
    };
    this.events.push(...events);
    this.attempts.push(result);
    return result;
  }
  transmitBatch(transmissions, { retryLimit = 1, fault = null, startUs = this.busFreeUs } = {}) {
    let pending = transmissions.map(t => ({
        ...t,
        retries: 0,
        messageId: t.messageId ?? ++this.messageSequence
      })),
      results = [],
      first = true;
    while (pending.length) {
      const available = pending.filter(t => {
        const n = this.nodes.get(t.nodeId);
        return !n || (n.state !== NODE_STATE.BUS_OFF && !n.isListenOnly);
      });
      if (!available.length) break;
      const readyAt = Math.max(
        this.busFreeUs,
        startUs,
        Math.min(...available.map(t => this.nodes.get(t.nodeId)?.transmitReadyUs ?? 0))
      );
      const eligible = available.filter(
        t => (this.nodes.get(t.nodeId)?.transmitReadyUs ?? 0) <= readyAt
      );
      const ar = this.arbitrate(eligible);
      startUs = readyAt;
      if (!ar) break;
      for (const l of ar.losers)
        this.recordEvent({
          type: 'ARBITRATION_LOST',
          sessionId: l.sessionId || this.sessionId,
          nodeId: l.nodeId,
          id: l.frame.id,
          messageId: l.messageId,
          bitIndex: l.lostAtBit,
          field: 'ID',
          timeUs: Math.max(startUs, this.busFreeUs) + l.lostAtBit * this.bitTimeUs
        });
      const winner = ar.winner;
      const result = this.transmit(
        { ...winner, coTransmitters: ar.contenders.slice(1).map(t => t.nodeId) },
        {
          fault: first ? fault : null,
          startUs,
          collisionFrames: ar.contenders.slice(1).map(t => t.frame)
        }
      );
      first = false;
      results.push(result);
      pending = pending.filter(t => !ar.contenders.includes(t));
      if (!result.ok && !result.blocked)
        for (const t of ar.contenders)
          if (t.retries < retryLimit) {
            pending.push({ ...t, retries: t.retries + 1 });
            this.recordEvent({
              type: 'RETRY_SCHEDULED',
              sessionId: t.sessionId || this.sessionId,
              nodeId: t.nodeId,
              id: t.frame.id,
              messageId: t.messageId,
              timeUs: result.endUs,
              field: 'IFS',
              bitIndex: result.frame.wire.length - 1
            });
          }
      startUs = result.endUs;
    }
    return results;
  }
  observeRecessiveBits(count) {
    if (!Number.isInteger(count) || count < 0) throw Error('INVALID_BIT_COUNT');
    const startUs = this.busFreeUs,
      endUs = startUs + count * this.bitTimeUs;
    for (const n of this.nodes.values())
      if (n.state === NODE_STATE.BUS_OFF) {
        const remaining = Math.max(0, (128 - n.recoverySequences) * 11 - n.recessiveRun);
        n.recessiveRun += count;
        n.recoverySequences += Math.floor(n.recessiveRun / 11);
        n.recessiveRun %= 11;
        if (n.tryRecover())
          this.recordEvent({
            type: 'BUS_RECOVERED',
            sessionId: this.sessionId,
            nodeId: n.id,
            timeUs: startUs + Math.min(count, remaining) * this.bitTimeUs,
            field: 'IDLE',
            bitIndex: Math.min(count, remaining)
          });
      }
    this.busFreeUs = endUs;
  }
  observeBusBits(bits) {
    for (const bit of bits) {
      if (bit === 1) this.observeRecessiveBits(1);
      else {
        for (const n of this.nodes.values()) if (n.state === NODE_STATE.BUS_OFF) n.recessiveRun = 0;
        this.busFreeUs += this.bitTimeUs;
      }
    }
  }
  requestRecovery(nodeId) {
    const n = this.nodes.get(nodeId);
    if (!n) throw Error('UNKNOWN_NODE');
    const recovered = n.resetBusOff();
    if (recovered)
      this.recordEvent({ type: 'BUS_RECOVERED', nodeId, field: 'IDLE', timeUs: this.busFreeUs });
    return recovered;
  }
}
