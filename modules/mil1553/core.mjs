/** MIL-STD-1553B deterministic message-model emulator.
 * Scope: 16 information bits + parity, word/message ordering, modeled BC/RT/BM.
 * Excludes physical Manchester waveform, amplitude, analog timing, bus coupling.
 * Sources: MIL-STD-1553B 4.3.3.5/4.3.3.6; Holt IC 1553 tutorial chapter 4.
 */
const MASK16 = 0xffff;
const UINT16 = n => Number.isInteger(n) && n >= 0 && n <= MASK16;
function integer(name, n, min, max) {
  if (!Number.isInteger(n) || n < min || n > max)
    throw new RangeError(`${name}: ${min}..${max} 정수 필요`);
  return n;
}
export function hex16(n) {
  return `0x${integer('word', n, 0, MASK16).toString(16).toUpperCase().padStart(4, '0')}`;
}
export function countOnes16(value) {
  integer('word', value, 0, MASK16);
  let count = 0;
  for (let v = value; v; v >>>= 1) count += v & 1;
  return count;
}
export function oddParityBit(value) {
  return countOnes16(value) % 2 === 0 ? 1 : 0;
}
export function checkOddParity(value, bit) {
  return (countOnes16(value) + integer('parity', bit, 0, 1)) % 2 === 1;
}
export function encodeCommand({ rt, tr = 0, sa, count = 1 }) {
  integer('rt', rt, 0, 31);
  integer('tr', tr, 0, 1);
  integer('sa', sa, 0, 31);
  integer('count', count, 0, 32);
  const mode = sa === 0 || sa === 31;
  if (mode && count > 31) throw new RangeError('Mode Code는 0..31');
  if (!mode && count === 0) throw new RangeError('일반 명령의 데이터 워드 개수는 1..32');
  return ((rt << 11) | (tr << 10) | (sa << 5) | (!mode && count === 32 ? 0 : count)) & MASK16;
}
export function decodeCommand(value) {
  integer('command', value, 0, MASK16);
  const rt = (value >>> 11) & 31,
    tr = (value >>> 10) & 1,
    sa = (value >>> 5) & 31,
    rawCount = value & 31;
  const mode = sa === 0 || sa === 31;
  return Object.freeze({
    rt,
    tr,
    sa,
    rawCount,
    mode,
    count: mode ? null : rawCount || 32,
    modeCode: mode ? rawCount : null,
    broadcast: rt === 31
  });
}
const statusFlagMasks = Object.freeze({
  messageError: 1 << 10,
  instrumentation: 1 << 9,
  serviceRequest: 1 << 8,
  broadcastReceived: 1 << 4,
  busy: 1 << 3,
  subsystemFlag: 1 << 2,
  dynamicBusControl: 1 << 1,
  terminalFlag: 1
});
export function encodeStatus(rt, flags = {}) {
  integer('rt', rt, 0, 30);
  let value = rt << 11;
  for (const [flag, mask] of Object.entries(statusFlagMasks)) if (flags[flag]) value |= mask;
  return value & MASK16;
}
export function decodeStatus(value) {
  integer('status', value, 0, MASK16);
  const flags = Object.fromEntries(
    Object.entries(statusFlagMasks).map(([flag, mask]) => [flag, Boolean(value & mask)])
  );
  return Object.freeze({
    rt: (value >>> 11) & 31,
    reserved: (value >>> 5) & 7,
    flags: Object.freeze(flags)
  });
}
export const NO_DATA_MODE_CODES = Object.freeze({
  0: 'Dynamic Bus Control',
  1: 'Synchronize',
  2: 'Transmit Status Word',
  3: 'Initiate Self Test',
  4: 'Transmitter Shutdown',
  5: 'Override Transmitter Shutdown',
  6: 'Inhibit Terminal Flag Bit',
  7: 'Override Inhibit Terminal Flag Bit',
  8: 'Reset Remote Terminal'
});
export const BROADCAST_MODE_CODES = Object.freeze([1, 3, 4, 5, 6, 7, 8]);
export const MODELS = Object.freeze({
  BC_TO_RT: 'BC_TO_RT',
  RT_TO_BC: 'RT_TO_BC',
  RT_TO_RT: 'RT_TO_RT',
  RT_TO_ALL: 'RT_TO_ALL',
  BROADCAST: 'BROADCAST',
  MODE_SYNC: 'MODE_SYNC'
});
export const INJECTIONS = Object.freeze({
  NONE: 'NONE',
  COMMAND_PARITY: 'COMMAND_PARITY',
  DATA_CORRUPT: 'DATA_CORRUPT',
  DATA_VALID_PARITY: 'DATA_VALID_PARITY',
  DATA_MISSING: 'DATA_MISSING',
  STATUS_MISSING: 'STATUS_MISSING',
  STATUS_ERROR: 'STATUS_ERROR',
  SYNC_ERROR: 'SYNC_ERROR'
});
const SYNC = { COMMAND: 'CMD/STATUS', STATUS: 'CMD/STATUS', DATA: 'DATA' };

function validBusWord(w, kind) {
  return (
    !!w &&
    w.kind === kind &&
    w.sync === SYNC[kind] &&
    UINT16(w.value) &&
    (w.parity === 0 || w.parity === 1) &&
    checkOddParity(w.value, w.parity)
  );
}

/**
 * Construct the bus OBSERVATION after RT validity checks. The injection
 * changes a transmitted word; this step separately decides whether a modeled
 * RT may reply. It must not use the injection's name/ground truth.
 *
 * This is a limited deterministic response model, NOT a timed, electrical
 * 1553B implementation. A silent RT does not put a STATUS on the wire.
 */
function applyRtResponseRules(model, stream) {
  const words = [...stream];
  const initial = validBusWord(words[0], 'COMMAND');
  const sourceCommand = validBusWord(words[1], 'COMMAND');
  const dataOk = (first, count) => {
    const items = words.slice(first, first + count);
    return items.length === count && items.every(w => validBusWord(w, 'DATA'));
  };
  const removeStatus = rt => {
    for (let i = words.length - 1; i >= 0; i--) {
      const w = words[i];
      if (w.kind === 'STATUS' && w.sender === `RT${rt}`) words.splice(i, 1);
    }
  };
  switch (model) {
    case MODELS.BC_TO_RT: {
      const rt = decodeCommand(stream[0].value).rt;
      const cmd = decodeCommand(stream[0].value);
      if (!initial || !dataOk(1, cmd.count)) removeStatus(rt);
      break;
    }
    case MODELS.RT_TO_BC: {
      if (!initial) {
        // An invalid COMMAND does not cause this RT to transmit STATUS or DATA.
        for (let i = words.length - 1; i >= 1; i--)
          if (words[i].sender !== 'BC') words.splice(i, 1);
      }
      break;
    }
    case MODELS.RT_TO_RT: {
      const receiver = decodeCommand(stream[0].value).rt;
      const source = decodeCommand(stream[1].value).rt;
      if (!sourceCommand) {
        // The source RT never starts its response; destination also times out.
        for (let i = words.length - 1; i >= 2; i--)
          if (words[i].sender !== 'BC') words.splice(i, 1);
      } else {
        // Source RT responds to its valid transmit COMMAND, even if the
        // receiving RT rejected the earlier receive COMMAND.
        const count = decodeCommand(stream[0].value).count;
        if (!initial || !dataOk(3, count)) removeStatus(receiver);
      }
      break;
    }
    case MODELS.RT_TO_ALL: {
      // Broadcast receive COMMAND first, unicast transmit COMMAND second.
      // Only the transmitting RT produces STATUS/DATA; receiving RTs are silent.
      if (!sourceCommand) {
        for (let i = words.length - 1; i >= 2; i--)
          if (words[i].sender !== 'BC') words.splice(i, 1);
      }
      break;
    }
    case MODELS.MODE_SYNC: {
      // For a no-data broadcast mode command there is no RT STATUS to transmit.
      if (!initial && !decodeCommand(stream[0].value).broadcast)
        removeStatus(decodeCommand(stream[0].value).rt);
      break;
    }
    case MODELS.BROADCAST:
      // Broadcast RTs are silent by definition. BC-origin DATA remains on wire.
      break;
    default:
      throw new RangeError('UNKNOWN_MESSAGE_MODEL');
  }
  return words;
}

export function createWord(kind, value, sender) {
  if (!Object.hasOwn(SYNC, kind)) throw new Error('UNKNOWN_WORD_KIND');
  integer('value', value, 0, MASK16);
  return Object.freeze({ kind, value, parity: oddParityBit(value), sync: SYNC[kind], sender });
}
export function makeMessage(model, options = {}) {
  const rt = integer('rt', options.rt ?? 5, 0, 30),
    sa = integer('sa', options.sa ?? 1, 1, 30);
  const words = Array.isArray(options.data) ? options.data : [0x55aa];
  if (!words.length || words.length > 32 || words.some(v => !UINT16(v)))
    throw new RangeError('data: 1..32개의 16비트 워드 필요');
  // Synthetic RT state is distinct from wire fault injection. Allow only
  // supported diagnostic indicators; do not fabricate BCR/DBCA/history state.
  const statusFlags = options.statusFlags === undefined ? {} : options.statusFlags;
  const allowedStatusFlags = new Set(['serviceRequest', 'busy', 'subsystemFlag', 'terminalFlag']);
  if (
    !statusFlags ||
    typeof statusFlags !== 'object' ||
    Array.isArray(statusFlags) ||
    Object.entries(statusFlags).some(
      ([key, value]) => !allowedStatusFlags.has(key) || typeof value !== 'boolean'
    )
  )
    throw new RangeError('INVALID_MODELED_RT_STATUS');
  if (Object.values(statusFlags).some(Boolean)) {
    if (model === MODELS.BROADCAST || (model === MODELS.MODE_SYNC && options.broadcast === true))
      throw new RangeError('BROADCAST_HAS_NO_STATUS_WORD');
    if (model !== MODELS.BC_TO_RT && model !== MODELS.MODE_SYNC)
      throw new RangeError('MODELED_RT_STATUS_NOT_SUPPORTED_FOR_MODEL');
  }
  const c = (tr, addr = rt, subaddr = sa, wordCount = words.length) =>
    createWord('COMMAND', encodeCommand({ rt: addr, tr, sa: subaddr, count: wordCount }), 'BC');
  const d = (v, who) => createWord('DATA', v, who);
  const s = (who, flags = {}) =>
    createWord(
      'STATUS',
      encodeStatus(who, { ...(who === rt ? statusFlags : {}), ...flags }),
      `RT${who}`
    );
  let out;
  switch (model) {
    case MODELS.BC_TO_RT:
      out = [c(0), ...words.map(v => d(v, 'BC')), s(rt)];
      break;
    case MODELS.RT_TO_BC:
      out = [c(1), s(rt), ...words.map(v => d(v, `RT${rt}`))];
      break;
    case MODELS.RT_TO_RT: {
      const src = integer('sourceRt', options.sourceRt ?? 7, 0, 30);
      if (src === rt) throw new Error('SOURCE_EQUALS_DESTINATION');
      out = [c(0), c(1, src, sa), s(src), ...words.map(v => d(v, `RT${src}`)), s(rt)];
      break;
    }
    case MODELS.RT_TO_ALL: {
      const src = integer('sourceRt', options.sourceRt ?? 7, 0, 30);
      // MIL-STD-1553B 4.3.3.6.7.2: BC broadcast RECEIVE (RT=31), BC
      // unicast TRANSMIT to source RT, source STATUS, then source DATA.
      // No receiving RT STATUS words are placed on the shared bus.
      out = [c(0, 31, sa), c(1, src, sa), s(src), ...words.map(v => d(v, `RT${src}`))];
      break;
    }
    case MODELS.BROADCAST:
      out = [
        createWord('COMMAND', encodeCommand({ rt: 31, tr: 0, sa, count: words.length }), 'BC'),
        ...words.map(v => d(v, 'BC'))
      ];
      break;
    /** No-data mode commands 0..8 (MIL-STD-1553B Table I), 5-bit code and T/R=1.
     * Command and STATUS are bus observations. RT state effects live in mode-lab.mjs.
     */
    case MODELS.MODE_SYNC: {
      const modeCode = integer('modeCode', options.modeCode ?? 1, 0, 31);
      if (!Object.hasOwn(NO_DATA_MODE_CODES, modeCode))
        throw new RangeError('UNSUPPORTED_MODE_CODE');
      const broadcast = options.broadcast === true;
      if (broadcast && !BROADCAST_MODE_CODES.includes(modeCode))
        throw new RangeError('MODE_BROADCAST_FORBIDDEN');
      out = [
        createWord(
          'COMMAND',
          encodeCommand({ rt: broadcast ? 31 : rt, tr: 1, sa: 0, count: modeCode }),
          'BC'
        )
      ];
      if (!broadcast && !options.omitModeStatus) {
        const provided = options.modeStatusValue;
        if (provided !== undefined && (!UINT16(provided) || decodeStatus(provided).rt !== rt))
          throw new RangeError('MODE_STATUS_ADDRESS_INVALID');
        out.push(createWord('STATUS', provided ?? encodeStatus(rt, { ...statusFlags }), `RT${rt}`));
      }
      break;
    }
    default:
      throw new Error('UNSUPPORTED_MESSAGE_MODEL');
  }
  return Object.freeze({ words: Object.freeze(out), model });
}
/** Fault generator knows requested fault, receiver below does not. */
export function injectFault(message, fault) {
  if (!Object.values(INJECTIONS).includes(fault)) throw new Error('UNKNOWN_INJECTION');
  const words = message.words.map(w => ({ ...w }));
  let index;
  switch (fault) {
    case 'NONE':
      break;
    case 'COMMAND_PARITY':
      words[0].parity ^= 1;
      break;
    case 'DATA_CORRUPT':
    case 'DATA_VALID_PARITY':
      index = words.findIndex(w => w.kind === 'DATA');
      if (index === -1) throw new Error('NO_DATA_WORD_IN_MODEL');
      words[index].value ^= 1;
      if (fault === 'DATA_VALID_PARITY') words[index].parity = oddParityBit(words[index].value);
      break;
    case 'DATA_MISSING':
      index = words.findIndex(w => w.kind === 'DATA');
      if (index === -1) throw new Error('NO_DATA_WORD_IN_MODEL');
      words.splice(index, 1);
      break;
    case 'STATUS_MISSING':
      index = words.findIndex(w => w.kind === 'STATUS');
      if (index === -1) throw new Error('NO_STATUS_WORD_IN_MODEL');
      words.splice(index, 1);
      break;
    case 'STATUS_ERROR':
      index = words.findIndex(w => w.kind === 'STATUS');
      if (index === -1) throw new Error('NO_STATUS_WORD_IN_MODEL');
      words[index].value ^= 1 << 10;
      words[index].parity = oddParityBit(words[index].value);
      break;
    case 'SYNC_ERROR':
      index = words.findIndex(w => w.kind === 'DATA');
      if (index === -1) throw new Error('NO_DATA_WORD_IN_MODEL');
      words[index].sync = 'CMD/STATUS';
      break;
  }
  const observed = applyRtResponseRules(message.model, words);
  return Object.freeze({ words: Object.freeze(observed.map(w => Object.freeze(w))) });
}

/** Receiver/Bus Monitor: input is only a received word stream. Never reads model or injected fault. */
export function receiveMessage(received) {
  const stream = received.words;
  if (!Array.isArray(stream) || stream.length > 80)
    return Object.freeze({
      verdict: 'REJECT',
      errors: Object.freeze(['INVALID_STREAM']),
      layout: 'UNKNOWN',
      details: null,
      words: []
    });
  const errors = [];
  const err = code => {
    if (!errors.includes(code)) errors.push(code);
  };
  for (const w of stream) {
    if (
      !w ||
      !Object.hasOwn(SYNC, w.kind) ||
      !UINT16(w.value) ||
      !(w.parity === 0 || w.parity === 1)
    ) {
      err('INVALID_WORD');
      continue;
    }
    if (!checkOddParity(w.value, w.parity)) err('PARITY_ERROR');
    if (w.sync !== SYNC[w.kind]) err('SYNC_ERROR');
    if (w.kind === 'STATUS') {
      const s = decodeStatus(w.value);
      if (s.reserved) err('STATUS_RESERVED');
      if (s.flags.instrumentation) err('STATUS_INSTRUMENTATION');
      if (s.flags.messageError) err('RT_MESSAGE_ERROR');
      if (s.flags.busy) err('RT_BUSY');
      if (s.flags.subsystemFlag) err('RT_SUBSYSTEM_FLAG');
      if (s.flags.terminalFlag) err('RT_TERMINAL_FLAG');
    }
  }
  if (stream[0]?.kind !== 'COMMAND' || !UINT16(stream[0]?.value))
    return Object.freeze({
      verdict: 'REJECT',
      errors: Object.freeze([...errors, 'NO_BC_COMMAND']),
      layout: 'UNKNOWN',
      details: null,
      words: stream
    });
  const cmd = decodeCommand(stream[0].value);
  let layout = 'UNKNOWN',
    expected = [];
  const expect = (kind, rt = null) => expected.push({ kind, rt });
  const data = n => {
    for (let i = 0; i < n; i++) expect('DATA');
  };
  expect('COMMAND');
  if (cmd.mode) {
    layout = cmd.broadcast ? 'MODE_CODE_BROADCAST' : 'MODE_CODE';
    // Mode Codes 0..8 (no data word) are implemented; others are reported as unsupported.
    if (!Object.hasOwn(NO_DATA_MODE_CODES, cmd.modeCode) || cmd.tr !== 1)
      err('UNSUPPORTED_MODE_CODE');
    if (cmd.broadcast && !BROADCAST_MODE_CODES.includes(cmd.modeCode))
      err('MODE_BROADCAST_FORBIDDEN');
    if (!cmd.broadcast) expect('STATUS', cmd.rt);
  } else if (cmd.broadcast) {
    if (stream[1]?.kind === 'COMMAND') {
      layout = 'RT_TO_ALL';
      const tx = decodeCommand(stream[1].value);
      if (cmd.tr !== 0) err('INVALID_BROADCAST_DIRECTION');
      if (tx.tr !== 1 || tx.broadcast || tx.mode || tx.sa !== cmd.sa || tx.count !== cmd.count)
        err('RT_TO_ALL_COMMAND_MISMATCH');
      expect('COMMAND');
      expect('STATUS', tx.rt);
      data(cmd.count);
    } else {
      layout = 'BROADCAST';
      if (cmd.tr !== 0) err('INVALID_BROADCAST_DIRECTION');
      data(cmd.count);
    }
  } else if (cmd.tr === 1) {
    layout = 'RT_TO_BC';
    expect('STATUS', cmd.rt);
    data(cmd.count);
  } else if (stream[1]?.kind === 'COMMAND') {
    layout = 'RT_TO_RT';
    const tx = decodeCommand(stream[1].value);
    if (
      tx.tr !== 1 ||
      tx.rt === 31 ||
      tx.rt === cmd.rt ||
      tx.sa !== cmd.sa ||
      tx.count !== cmd.count ||
      tx.mode
    )
      err('RT_TO_RT_COMMAND_MISMATCH');
    expect('COMMAND');
    expect('STATUS', tx.rt);
    data(cmd.count);
    expect('STATUS', cmd.rt);
  } else {
    layout = 'BC_TO_RT';
    data(cmd.count);
    expect('STATUS', cmd.rt);
  }
  if (stream.length !== expected.length) err('MESSAGE_LENGTH_MISMATCH');
  for (let i = 0; i < Math.min(stream.length, expected.length); i++) {
    const w = stream[i],
      e = expected[i];
    if (w?.kind !== e.kind) {
      err('WORD_SEQUENCE_ERROR');
      continue;
    }
    if (
      e.kind === 'STATUS' &&
      e.rt !== null &&
      UINT16(w.value) &&
      decodeStatus(w.value).rt !== e.rt
    )
      err('RT_STATUS_ADDRESS_MISMATCH');
  }
  if (
    expected.some(
      e =>
        e.kind === 'STATUS' &&
        e.rt !== null &&
        !stream.some(
          w => w?.kind === 'STATUS' && UINT16(w.value) && decodeStatus(w.value).rt === e.rt
        )
    )
  )
    err('SIMULATED_RT_NO_RESPONSE');
  const actuator =
    layout === 'BC_TO_RT' &&
    cmd.rt === 5 &&
    cmd.sa === 1 &&
    stream[1]?.kind === 'DATA' &&
    stream[1].value === 0x55aa;
  const verdict = errors.length ? 'REJECT' : 'ACCEPT';
  return Object.freeze({
    verdict,
    errors: Object.freeze(errors),
    layout,
    details: Object.freeze({ ...cmd, actuatorActivated: verdict === 'ACCEPT' && actuator }),
    words: stream
  });
}

export function evaluateScenario(base, changed) {
  const original = receiveMessage(base),
    result = receiveMessage(changed);
  const mutated =
    base.words.length !== changed.words.length ||
    base.words.some(
      (w, i) =>
        !changed.words[i] ||
        ['value', 'parity', 'sync', 'kind'].some(key => w[key] !== changed.words[i][key])
    );
  return Object.freeze({
    original,
    result,
    mutated,
    detected: mutated && result.verdict === 'REJECT',
    missed: mutated && result.verdict === 'ACCEPT'
  });
}
