// Protocol-specific incident ledger. Data-source provenance is mandatory: it is
// never valid to call a software-model observation a physical-bus measurement.
export const PROTOCOLS = ['RS-232', 'CAN', 'MIL-STD-1553B'];
const TYPES = Object.freeze({
  UART_FRAMING: 'FRAMING_ERROR',
  UART_INCOMPLETE: 'INCOMPLETE_FRAME',
  UART_CHECKSUM: 'CHECKSUM_ERROR',
  UART_FIELDS: 'FIELD_FORMAT_ERROR',
  UART_VALUE: 'VALUE_ERROR',
  UART_SENTENCE_FORMAT: 'SENTENCE_FORMAT_ERROR',
  UART_TYPE_MISMATCH: 'TYPE_MISMATCH',
  DISCONNECTED: 'LINE_DISCONNECTED'
});
const isNum = n => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
const asText = v => (v == null ? '' : String(v));
const asHex = (n, len = 2) => Number(n).toString(16).toUpperCase().padStart(len, '0');
const bytesHex = a => (Array.isArray(a) ? a.map(v => asHex(v, 2)).join(' ') : '');

export class DiagnosticRegistry {
  constructor() {
    this.snapshots = new Map();
    this.manual = [];
    this.manualChecked = 0;
    this.milSeq = 0;
    this.milChecked = 0;
    this.archiveSeq = 0;
  }
  recordRS232(p) {
    this.manualChecked++;
    const types = [...new Set((p.types || []).filter(Boolean))];
    for (const type of types)
      this.manual.push({
        protocol: 'RS-232',
        session: p.session || 'RS232_MANUAL',
        source: p.source || 'TX_RX_SAMPLER',
        time: p.time || new Date().toISOString(),
        type,
        category: type.includes('CONFIG') ? 'CONFIGURATION' : 'RECEIVER',
        severity: type.includes('CONFIG') ? 'NOTICE' : 'ERROR',
        entity: 'UART TX / RX',
        raw: p.raw || '',
        evidence: asText(p.evidence),
        provenance: 'SOFTWARE_MODEL',
        bitIndex: p.bitIndex ?? null,
        meta: p.meta || {}
      });
  }
  ingestUART({ sessionId = 'UART', route = 'FLIGHT_UART', trace = [] } = {}) {
    const receives = trace.filter(t => t.stage === 'UART_RX');
    const records = receives
      .filter(t => t.outcome === 'DROP')
      .map((t, i) => ({
        protocol: 'RS-232',
        session: sessionId,
        source: route,
        time: isNum(t.timeUs) ? `${(t.timeUs / 1e6).toFixed(6)} s` : '—',
        type: TYPES[t.reason] || asText(t.reason || 'UART_RX_DROP'),
        category: 'RECEIVER',
        severity: 'ERROR',
        entity: t.type || 'UART',
        raw: t.reason || '',
        evidence: `UART RX DROP: ${asText(t.reason)} · ${asText(t.type)}`,
        provenance: 'SOFTWARE_MODEL',
        meta: { reason: t.reason, channel: t.type, originalStage: 'UART_RX' }
      }));
    this.snapshots.set(`RS-232|${sessionId}|UART`, {
      protocol: 'RS-232',
      checked: receives.length,
      records
    });
  }
  ingestCAN({ sessionId = 'CAN', route = 'MANUAL_CAN', frames = [], events = [] } = {}) {
    const records = [];
    for (const f of frames) {
      const rawId = f.id ?? f.frame?.id;
      const raw = `${isNum(rawId) ? '0x' + asHex(rawId, 3) : 'ID UNKNOWN'} # ${bytesHex(f.bytes ?? f.frame?.data ?? f.payload)}`;
      for (const err of f.errors || []) {
        records.push({
          protocol: 'CAN',
          session: sessionId,
          source: route,
          time: isNum(err.timeUs ?? f.startUs ?? f.timeUs)
            ? `${((err.timeUs ?? f.startUs ?? f.timeUs) / 1e6).toFixed(6)} s`
            : '—',
          type: asText(err.type || 'CAN_ERROR'),
          category: 'PROTOCOL',
          severity: 'ERROR',
          entity: isNum(rawId) ? `CAN ID 0x${asHex(rawId, 3)}` : 'CAN ID UNKNOWN',
          raw,
          evidence: `bit ${err.bitIndex ?? err.bit_index ?? '—'} / field ${err.field || '—'} / node ${err.nodeId ?? f.nodeId ?? '—'}`,
          provenance: 'SOFTWARE_MODEL',
          bitIndex: err.bitIndex ?? err.bit_index ?? null,
          meta: {
            attemptId: f.attemptId ?? f.attempt_id,
            messageId: f.messageId,
            tec: err.tec,
            rec: err.rec,
            field: err.field,
            bitIndex: err.bitIndex ?? err.bit_index
          }
        });
      }
      if (f.blocked)
        records.push({
          protocol: 'CAN',
          session: sessionId,
          source: route,
          time: isNum(f.startUs ?? f.timeUs)
            ? `${((f.startUs ?? f.timeUs) / 1e6).toFixed(6)} s`
            : '—',
          type: 'TX_BLOCKED',
          category: 'CONTROLLER',
          severity: 'ERROR',
          entity: isNum(rawId) ? `CAN ID 0x${asHex(rawId, 3)}` : 'CAN',
          raw,
          evidence: 'Controller blocked transmit (inspect node state)',
          provenance: 'SOFTWARE_MODEL',
          meta: { attemptId: f.attemptId }
        });
    }
    // Arbitration loss and application-filter reject are normal protocol behavior.
    for (const ev of events) {
      if (!['BUS_OFF', 'BUS_RECOVERED', 'ERROR_PASSIVE'].includes(ev.type)) continue;
      records.push({
        protocol: 'CAN',
        session: sessionId,
        source: route,
        time: isNum(ev.timeUs) ? `${(ev.timeUs / 1e6).toFixed(6)} s` : '—',
        type: ev.type,
        category: 'CONTROLLER',
        severity: ev.type === 'BUS_RECOVERED' ? 'RECOVERY' : 'ERROR',
        entity: ev.nodeId || ev.node_id || 'CAN NODE',
        raw: ev.frame_id != null ? `0x${asHex(ev.frame_id, 3)}` : '',
        evidence: `TEC ${ev.tec ?? '—'} / REC ${ev.rec ?? '—'} · ${ev.field || ''}`,
        provenance: 'SOFTWARE_MODEL',
        meta: { attemptId: ev.attemptId, bitIndex: ev.bitIndex }
      });
    }
    this.snapshots.set(`CAN|${sessionId}|BUS`, {
      protocol: 'CAN',
      checked: frames.length,
      records
    });
  }
  // Compatible with external 1553B BC/RT/BM decoder: register real metadata,
  // don't infer waveform errors from hex words or infer timeouts without deadlines.
  recordMIL(p) {
    if (!p || typeof p !== 'object') throw Error('MIL_RECORD_REQUIRED');
    this.milChecked++;
    const prov = p.provenance || 'SOFTWARE_MODEL';
    if (
      !['SOFTWARE_MODEL', 'CONTROLLER_REPORTED', 'PHYSICAL_MEASUREMENT', 'EXTERNAL_LOG'].includes(
        prov
      )
    )
      throw Error('PROVENANCE_REQUIRED');
    const found = new Set((p.errors || []).filter(Boolean));
    if (p.word != null && p.parityBit != null) {
      if (
        !Number.isInteger(p.word) ||
        p.word < 0 ||
        p.word > 65535 ||
        ![0, 1].includes(p.parityBit)
      )
        throw Error('INVALID_1553_WORD');
      let v = p.word,
        ones = 0;
      while (v) {
        ones += v & 1;
        v >>>= 1;
      }
      if ((ones + p.parityBit) % 2 !== 1) found.add('PARITY_ERROR');
    }
    if (p.expectedSync != null && p.actualSync != null && p.expectedSync !== p.actualSync)
      found.add('SYNC_ERROR');
    if (p.manchesterValid === false) found.add('MANCHESTER_ERROR');
    if (
      p.responseDeadlineUs != null &&
      ((p.responseTimeUs != null && p.responseTimeUs > p.responseDeadlineUs) ||
        (p.responseTimeUs == null && p.deadlineExpired === true))
    )
      found.add('RESPONSE_TIMEOUT');
    if (p.wordType === 'STATUS' && Number.isInteger(p.word)) {
      if (p.word & 0x0400) found.add('RT_MESSAGE_ERROR');
      if (p.word & 0x0008) found.add('RT_BUSY');
      if (p.word & 0x0004) found.add('RT_SUBSYSTEM_FLAG');
      if (p.word & 0x0001) found.add('RT_TERMINAL_FLAG');
    }
    const id = ++this.milSeq;
    const group = this.snapshots.get('MIL-STD-1553B|INPUT|WORDS') || {
      protocol: 'MIL-STD-1553B',
      checked: 0,
      records: []
    };
    group.checked++;
    for (const type of found) {
      group.records.push({
        protocol: 'MIL-STD-1553B',
        session: p.session || 'MIL_INPUT',
        source: p.source || 'BC_RT_BM',
        time: p.time || (p.timeUs != null ? `${(p.timeUs / 1e6).toFixed(6)} s` : '—'),
        type,
        category: type.startsWith('RT_') ? 'STATUS_WORD' : 'PROTOCOL',
        severity: type === 'RT_BUSY' ? 'NOTICE' : 'ERROR',
        entity: `RT ${p.rtAddress ?? '—'} · ${p.wordType || 'WORD'} · bus ${p.bus || '—'}`,
        raw: p.word == null ? '' : `0x${asHex(p.word, 4)}`,
        evidence: `${p.wordType || 'WORD'} · expectedSync=${p.expectedSync ?? '—'} actualSync=${p.actualSync ?? '—'} · deadline=${p.responseDeadlineUs ?? '—'}µs`,
        provenance: prov,
        meta: {
          recordId: id,
          parityBit: p.parityBit ?? null,
          rtAddress: p.rtAddress ?? null,
          subaddress: p.subaddress ?? null,
          commandWord: p.commandWord ?? null,
          actualSync: p.actualSync ?? null,
          deadlineExpired: p.deadlineExpired ?? false
        }
      });
    }
    this.snapshots.set('MIL-STD-1553B|INPUT|WORDS', group);
    return [...found];
  }
  // The 1553B UI passes receiver-computed rx.errors, never the requested injection
  // as detection evidence. A missed injection has a distinct experimental category.
  ingestMILResult(p) {
    if (!p || !Array.isArray(p.errors) || !Array.isArray(p.words))
      throw Error('INVALID_MIL_RESULT');
    const session = p.session || 'MIL1553_SOFTWARE_LAB';
    const key = `MIL-STD-1553B|${session}|ENGINE`;
    const group = this.snapshots.get(key) || { protocol: 'MIL-STD-1553B', checked: 0, records: [] };
    group.checked++;
    const raw = p.words
      .map(
        w =>
          `${w.kind || 'WORD'}:${Number.isInteger(w.value) ? '0x' + asHex(w.value, 4) : 'INVALID'}`
      )
      .join(' ');
    const base = {
      protocol: 'MIL-STD-1553B',
      session,
      source: 'BC_RT_BM_RECEIVER',
      time: p.time || '—',
      entity: `RT ${p.rt ?? '—'} · ${p.model || 'MESSAGE'}`,
      raw,
      provenance: 'SOFTWARE_MODEL',
      evidence: `receiver verdict=${p.verdict || 'UNKNOWN'} · ${asText(p.evidence)}`,
      meta: {
        sequence: p.sequence,
        model: p.model,
        rt: p.rt,
        sourceRt: p.sourceRt,
        requestedInjection: p.faultRequested,
        baseWords: p.baseWords?.map(w => w.value),
        observedWords: p.words.map(w => ({
          kind: w.kind,
          value: w.value,
          parity: w.parity,
          sync: w.sync
        }))
      }
    };
    const types = [...new Set(p.errors.filter(e => typeof e === 'string' && e.length))];
    for (const type of types)
      group.records.push({
        ...base,
        type,
        category: type.startsWith('RT_') ? 'STATUS_WORD' : 'RECEIVER',
        severity: type === 'RT_BUSY' || type === 'RT_SERVICE_REQUEST' ? 'NOTICE' : 'ERROR'
      });
    if (p.missed === true)
      group.records.push({
        ...base,
        type: 'INJECTION_NOT_DETECTED',
        category: 'EXPERIMENT_UNDETECTED',
        severity: 'NOTICE',
        evidence:
          'Source data changed, but receiver acceptance rules did not detect it. Not a detected bus error.'
      });
    // Retain recent lab findings in memory; export is needed for permanent archive.
    if (group.records.length > 20000) group.records.splice(0, group.records.length - 20000);
    this.snapshots.set(key, group);
    return types;
  }
  archiveSession(sessionId) {
    if (!sessionId) return 0;
    const sources = [...this.snapshots.entries()].filter(
      ([key]) => key.split('|')[1] === sessionId && !key.includes('|ARCHIVE|')
    );
    let count = 0;
    for (const [key, value] of sources) {
      if (!value.checked && !value.records.length) continue;
      const number = ++this.archiveSeq;
      this.snapshots.set(`${key}|ARCHIVE|${number}`, {
        protocol: value.protocol,
        checked: value.checked,
        records: value.records.map(record => ({
          ...record,
          session: `${record.session} (보관 #${number})`
        }))
      });
      count++;
    }
    return count;
  }
  getAll(protocol = null) {
    const chunks = [...this.snapshots.values()].flatMap(s => s.records);
    const out = [...this.manual, ...chunks];
    return protocol && protocol !== 'ALL' ? out.filter(r => r.protocol === protocol) : out;
  }
  summary(protocol = 'ALL') {
    const check =
      [...this.snapshots.values()]
        .filter(s => protocol === 'ALL' || s.protocol === protocol)
        .reduce((v, s) => v + s.checked, 0) +
      (protocol === 'ALL' || protocol === 'RS-232' ? this.manualChecked : 0);
    const arr = this.getAll(protocol),
      byType = {};
    for (const r of arr) byType[r.type] = (byType[r.type] || 0) + 1;
    return { checked: check, total: arr.length, byType };
  }
  clear() {
    this.snapshots.clear();
    this.manual = [];
    this.manualChecked = 0;
    this.milChecked = 0;
    this.milSeq = 0;
    this.archiveSeq = 0;
  }
}
