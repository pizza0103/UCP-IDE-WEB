// RX-only view. This module NEVER opens a transport or decodes source CSV directly.
import { parseSentence } from '../uart/sentence.js';
// For RS232_GATEWAY, simulator.state contains only parsed, verified UART RX sentences.
// For FLIGHT_UART, FlightUartOnly.signals contains only parsed, verified UART RX sentences.
const ids = ['ATT', 'AIR', 'GPS', 'PWR'];
const spec = [
  {
    type: 'ATT',
    title: 'ATTITUDE',
    fields: [
      ['ROLL', 'Roll', '°', 1],
      ['PITCH', 'Pitch', '°', 1],
      ['YAW', 'Yaw', '°', 1],
      ['HEADING', 'Heading', '°', 1]
    ]
  },
  {
    type: 'AIR',
    title: 'AIR / MOTION',
    fields: [
      ['AIRSPEED', 'Airspeed*', 'm/s', 2],
      ['GROUNDSPEED', 'Ground speed', 'm/s', 2],
      ['CLIMB', 'Vertical speed', 'm/s', 2],
      ['THROTTLE', 'Throttle', '%', 0]
    ]
  },
  {
    type: 'GPS',
    title: 'GNSS / POSITION',
    fields: [
      ['ALT_MSL', 'MSL altitude', 'm', 2],
      ['ALT_REL', 'Relative altitude', 'm', 2],
      ['LAT', 'Latitude', '°', 6],
      ['LON', 'Longitude', '°', 6],
      ['GPS_FIX', 'Fix', '', 0],
      ['GPS_SATS', 'Satellites', '', 0]
    ]
  },
  {
    type: 'PWR',
    title: 'POWER',
    fields: [
      ['BATT_V', 'Voltage', 'V', 2],
      ['BATT_A', 'Current', 'A', 2],
      ['BATT_PCT', 'Remaining', '%', 0]
    ]
  }
];
const map = {
  ATT: {
    ROLL: ['ATT', 'roll_deg', 16, 'ROLL'],
    PITCH: ['ATT', 'pitch_deg', 16, 'PITCH'],
    YAW: ['ATT', 'yaw_deg', 16, 'YAW'],
    HEADING: ['ATT', 'heading_deg', 16, 'HEADING']
  },
  AIR: {
    AIRSPEED: ['AIR', 'airspeed_mps', 32, 'AIRSPEED'],
    GROUNDSPEED: ['AIR', 'groundspeed_mps', 32, 'GROUNDSPEED'],
    CLIMB: ['AIR', 'climb_mps', 32, 'CLIMB'],
    THROTTLE: ['AIR', 'throttle_pct', 32, 'THROTTLE']
  },
  GPS: {
    ALT_MSL: ['GPS', 'alt_msl_m', 48, 'ALT_MSL'],
    ALT_REL: ['GPS', 'alt_rel_m', 48, 'ALT_REL'],
    LAT: ['GPS', 'lat_deg', 64, 'LAT'],
    LON: ['GPS', 'lon_deg', 64, 'LON'],
    GPS_FIX: ['GPS', 'gps_fix', 32, 'GPS_FIX'],
    GPS_SATS: ['GPS', 'gps_sats', 80, 'GPS_SATS']
  },
  PWR: {
    BATT_V: ['PWR', 'batt_v', 80, 'BATT_V'],
    BATT_A: ['PWR', 'batt_a', 80, 'BATT_A'],
    BATT_PCT: ['PWR', 'batt_pct', 80, 'BATT_PCT']
  }
};
const esc = x =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const num = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '—');
// The event log is append-only during replay; count new records instead of
// rescanning thousands of historic events every 50 ms. Truncation or replacement
// resets the cache. Only records actually present in trace contribute.
const traceSummaryCache = new WeakMap();
function traceSummary(trace) {
  let entry = traceSummaryCache.get(trace);
  if (
    !entry ||
    entry.length > trace.length ||
    (entry.length && entry.last !== trace[entry.length - 1])
  )
    entry = { length: 0, last: null, tx: 0, transferred: 0 };
  for (let i = entry.length; i < trace.length; i++) {
    const ev = trace[i];
    if (ev.stage === 'UART_TX') entry.tx++;
    if (ev.stage === 'UART_RX' && ev.evidence === 'TRANSFERRED_VERIFIED_UART_RX')
      entry.transferred++;
  }
  entry.length = trace.length;
  entry.last = trace.at(-1) || null;
  traceSummaryCache.set(trace, entry);
  return entry;
}

export function flightRxMonitorModel(
  engine,
  { route = 'FLIGHT_UART', session = '—', playing = false } = {}
) {
  if (!engine || !['FLIGHT_UART', 'RS232_GATEWAY'].includes(route)) return null;
  const channels = engine.channels || {};
  // The gateway adopts verified UART RX history without its original UART_TX trace.
  // Queue gauges in the gateway engine are timing estimates, NOT pending sentence counts.
  // Build session-scoped accounting exclusively from channel outcomes and the actual
  // uncompleted sentence list. Do not infer a transport fault or invent TX events.
  const pendingEvents = Array.isArray(engine.pending) ? engine.pending : [];
  const trace = Array.isArray(engine.trace) ? engine.trace : [];
  const counts = traceSummary(trace);
  const carriedRx = counts.transferred;
  const gpsSignals = engine.signals || {};
  const needsGpsSentence =
    !engine.state &&
    (!Number.isFinite(gpsSignals[32]?.GPS_FIX) || !Number.isFinite(gpsSignals[80]?.GPS_SATS));
  const lastAcceptedGps = needsGpsSentence
    ? engine.receivedEvents?.findLast?.(ev => ev.type === 'GPS' && typeof ev.sentence === 'string')
    : null;
  let verifiedGps = null;
  if (lastAcceptedGps) {
    try {
      verifiedGps = parseSentence(lastAcceptedGps.sentence).values;
    } catch {
      verifiedGps = null;
    }
  }
  const read = (type, key) => {
    const source = map[type]?.[key];
    if (!source) return undefined;
    const [family, stateKey, id, signalKey] = source;
    if (engine.state) {
      const record = engine.state[family];
      return Number.isFinite(record?.[stateKey]) ? record[stateKey] : undefined;
    }
    // GNSS metadata is emitted by the verified GPS sentence even if PWR is not yet received.
    if (type === 'GPS' && key === 'GPS_FIX')
      return engine.signals?.[32]?.GPS_FIX ?? verifiedGps?.gps_fix;
    if (type === 'GPS' && key === 'GPS_SATS')
      return engine.signals?.[80]?.GPS_SATS ?? verifiedGps?.gps_sats;
    return engine.signals?.[id]?.[signalKey];
  };
  const sections = spec.map(item => {
    const channel = channels[item.type] || {};
    const fields = item.fields.map(([key, label, unit, digits]) => ({
      key,
      label,
      unit,
      digits,
      value: read(item.type, key)
    }));
    const accepted = channel.received || 0,
      dropped = channel.dropped || 0;
    const queued = pendingEvents.filter(ev => ev.type === item.type).length;
    const age =
      Number.isFinite(channel.lastFinishUs) && channel.lastFinishUs > 0
        ? Math.max(0, (engine.simUs - channel.lastFinishUs) / 1e6)
        : null;
    const status = accepted
      ? age > 3
        ? 'STALE'
        : 'RX VALID'
      : dropped
        ? 'RX NOT ACCEPTED'
        : queued
          ? 'PENDING'
          : 'AWAITING RX';
    return {
      type: item.type,
      title: item.title,
      accepted,
      dropped,
      queued,
      age,
      status,
      fields,
      connected: channel.connected !== false,
      txBaud: channel.baud,
      rxBaud: channel.rxFollowTx ? channel.baud : channel.rxBaud
    };
  });
  const totalRx = sections.reduce((x, s) => x + s.accepted, 0);
  const dropped = sections.reduce((x, s) => x + s.dropped, 0);
  const populated = sections.flatMap(s => s.fields).filter(f => Number.isFinite(f.value)).length;
  const e = engine.lastUartWire?.outcome === 'ACCEPT' ? engine.lastUartWire : null;
  // Some verified Gateway RX events are retained as parsed receiver state, while
  // their original sampled wire is not retained. Show that evidence as such:
  // never claim a new raw UART capture, and never say NO VERIFIED RX when RX>0.
  const retained = Array.isArray(engine.receivedEvents) ? engine.receivedEvents.at(-1) : null;
  const lastState =
    Object.entries(engine.state || {})
      .map(([type, value]) => ({ type, ...value }))
      .filter(v => Number.isFinite(v.receivedUs))
      .sort((a, b) => b.receivedUs - a.receivedUs)[0] || null;
  const lastVerified = e
    ? null
    : retained && typeof retained.sentence === 'string'
      ? {
          kind: 'RETAINED_SENTENCE',
          type: retained.type,
          sourceRow: retained.sourceRow,
          timeUs: retained.timeUs,
          text: retained.sentence
        }
      : lastState
        ? {
            kind: 'VERIFIED_RECEIVER_STATE',
            type: lastState.type,
            sourceRow: lastState.sourceRow,
            timeUs: lastState.receivedUs,
            text: null
          }
        : null;
  // Accounted sentences are NOT claimed as a physical TX counter. The adopted
  // RX count and the actual pending list remain in the same session scope.
  const pending = pendingEvents.length;
  const accounted = totalRx + dropped + pending;
  const journalTx = counts.tx;
  const tx = accounted;
  // Only the last 12 relevant records are needed for the journal.
  const recent = [];
  for (let i = trace.length - 1; i >= 0 && recent.length < 12; i--) {
    const ev = trace[i];
    if (ev.stage === 'UART_TX' || ev.stage === 'UART_RX')
      recent.push({
        stage: ev.stage,
        type: ev.type,
        outcome: ev.outcome || 'TX',
        transferred: ev.evidence === 'TRANSFERRED_VERIFIED_UART_RX',
        timeUs: ev.timeUs ?? ev.endUs ?? ev.start ?? 0,
        length: ev.length
      });
  }
  const wire = e
    ? {
        type: e.type,
        sourceRow: e.sourceRow,
        baud: e.rxBaud ?? e.txBaud,
        txBaud: e.txBaud,
        rxBaud: e.rxBaud,
        startUs: e.startUs,
        endUs: e.endUs,
        bitCount: e.bits?.length ?? 0,
        text: e.rxText || ''
      }
    : null;
  return {
    route,
    session,
    playing,
    row: engine.index || 0,
    total: engine.rows?.length || 0,
    totalRx,
    dropped,
    tx,
    journalTx,
    carriedRx,
    pending,
    populated,
    clockUs: engine.simUs || 0,
    sections,
    recent,
    wire,
    lastVerified,
    last: wire ? { type: wire.type, row: wire.sourceRow, baud: wire.baud, text: wire.text } : null
  };
}
// Protocol observer only. Flight engineering values belong in the Flight GCS.
// The monitor intentionally exposes evidence without choosing an error cause.
const byteHex = text =>
  Array.from(String(text || ''), c =>
    c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')
  ).join(' ');
const elapsed = us => (Number.isFinite(us) ? (us / 1e6).toFixed(3) + ' s' : '—');
export function flightRxMonitorMarkup(model) {
  if (!model) return '';
  const phase =
    model.totalRx > 0
      ? model.playing
        ? 'RX ACTIVE'
        : 'RX HOLD / COMPLETE'
      : model.playing
        ? 'AWAITING VERIFIED UART RX'
        : 'NO VERIFIED RX YET';
  const w = model.wire;
  return `<div class="app-head"><div><h3>RS-232 / UART LINK OBSERVER</h3><span>${model.route === 'FLIGHT_UART' ? 'FLIGHT CSV → VIRTUAL UART RX' : 'FLIGHT CSV → VIRTUAL UART RX → CAN GATEWAY'} · RECEIVER EVIDENCE ONLY</span></div><strong class="${model.totalRx ? 'is-valid' : 'is-waiting'}">${phase}</strong></div>
 <div class="app-stats" aria-label="UART observed counters"><div><small>SOURCE PROGRESS</small><strong>${model.row.toLocaleString()} <em>/ ${model.total.toLocaleString()}</em></strong></div><div><small title="TX SENTENCES* / ACCOUNTED">SESSION ACCOUNTED*</small><strong>${model.tx.toLocaleString()}</strong></div><div><small>ACCEPTED SENTENCES</small><strong>${model.totalRx.toLocaleString()}</strong></div><div><small>RX NOT ACCEPTED</small><strong>${model.dropped.toLocaleString()}</strong></div><div><small>PENDING SENTENCES</small><strong>${model.pending.toLocaleString()}</strong></div></div>
 <div class="app-link-grid"><section class="app-link-table"><h4>CHANNEL / FRAME FLOW <small>VIRTUAL UART · INDEPENDENT RX</small></h4><div class="app-tablewrap"><table><thead><tr><th>CH</th><th>TX Bd</th><th>RX Bd</th><th>LINK</th><th>RX</th><th>NOT RX</th><th>PENDING</th><th>LAST RX</th></tr></thead><tbody>${model.sections.map(s => `<tr><th>${esc(s.type)}</th><td>${s.txBaud ?? '—'}</td><td>${s.rxBaud ?? '—'}</td><td><span class="${s.connected ? 'is-valid' : 'is-waiting'}">${s.connected ? 'ON' : 'OPEN'}</span></td><td>${s.accepted}</td><td>${s.dropped}</td><td>${s.queued}</td><td>${s.accepted ? num(s.age, 2) + ' s' : '—'}</td></tr>`).join('')}</tbody></table></div><p>8N1 · Start 0 / 8 data LSB first / Stop 1 · PENDING = actual uncompleted UART sentences; channel timing estimates are not used.</p></section>
 <section class="app-last"><h4>LAST OBSERVED RX <small>${w ? esc(w.type) + ' · ' + elapsed(w.endUs) : model.lastVerified ? esc(model.lastVerified.type) + ' · ' + elapsed(model.lastVerified.timeUs) : 'NO FRAME'}</small></h4>${w ? `<div class="app-wire-meta"><span>SOURCE ROW <b>${w.sourceRow == null ? '—' : w.sourceRow + 1}</b></span><span>RX <b>${w.rxBaud ?? '—'} Bd</b></span><span>WIRE <b>${w.bitCount} bits</b></span><span>DURATION <b>${Number.isFinite(w.startUs) && Number.isFinite(w.endUs) ? ((w.endUs - w.startUs) / 1000).toFixed(2) + ' ms' : '—'}</b></span></div><label>ASCII / RECEIVED</label><code class="app-raw" title="UART decoded sentence, not the source CSV">${esc(w.text).replaceAll('\r', '␍').replaceAll('\n', '␊')}</code><label>HEX / RECEIVED BYTES</label><code class="app-raw app-hex">${byteHex(w.text)}</code>` : model.lastVerified ? `<div class="app-wire-meta"><span>CHANNEL <b>${esc(model.lastVerified.type)}</b></span><span>SOURCE ROW <b>${Number.isInteger(model.lastVerified.sourceRow) ? model.lastVerified.sourceRow + 1 : '—'}</b></span><span>VERIFIED RX AT <b>${elapsed(model.lastVerified.timeUs)}</b></span><span>RAW CAPTURE <b>${model.lastVerified.text ? 'SENTENCE RETAINED' : 'NOT RETAINED'}</b></span></div>${model.lastVerified.text ? `<label>ASCII / VERIFIED SENTENCE</label><code class="app-raw">${esc(model.lastVerified.text).replaceAll('\r', '␍').replaceAll('\n', '␊')}</code><label>HEX / VERIFIED SENTENCE</label><code class="app-raw app-hex">${byteHex(model.lastVerified.text)}</code>` : '<p class="app-no-data">VERIFIED UART RX EXISTS · The receiver retained decoded fields, not the original sampled wire/bytes. No synthetic raw capture is shown.</p>'}` : '<p class="app-no-data">NO VERIFIED RX YET · No bytes presented as received until UART sampling and sentence validation succeed.</p>'}</section></div>
 <section class="app-journal"><h4>UART TX / RX EVENT JOURNAL <small>LAST ${model.recent.length} OBSERVED EVENTS</small></h4><div class="app-events" role="log" aria-label="Observed UART TX and RX events">${model.recent.length ? model.recent.map(x => `<div><time>${elapsed(x.timeUs)}</time><b>${esc(x.type)}</b><span>${x.stage === 'UART_TX' ? 'TX / SENTENCE QUEUED' : x.outcome === 'ACCEPT' ? (x.transferred ? 'RX / VERIFIED HANDOFF' : 'RX / ACCEPTED') : 'RX / NOT ACCEPTED'}</span>${Number.isFinite(x.length) ? `<small>${x.length} bytes</small>` : ''}</div>`).join('') : '<div class="app-no-data">NO TRANSMISSION EVENTS</div>'}</div></section>
 <p class="app-note"><strong>COUNTER SCOPE</strong> · *TX SENTENCES = RX accepted + RX not accepted + actual pending (session accounting; not a hardware TX measurement). UART_TX entries in this journal: ${model.journalTx.toLocaleString()} · Verified RX transferred at gateway handoff: ${model.carriedRx.toLocaleString()}. No diagnosis inferred. Physical port connection not claimed.</p>`;
}

let previousHost = null,
  previousKey = '';
export function paintFlightRxMonitor(host, engine, options = {}) {
  if (!host) return null;
  const model = flightRxMonitorModel(engine, options);
  const active = !!model;
  host.hidden = !active;
  host.closest('.terminal-panel')?.classList.toggle('app-flight-rx-active', active);
  if (!active) {
    if (previousHost === host) {
      previousKey = '';
      previousHost = null;
    }
    return null;
  }
  // At 20 render calls/s the old key included the raw simulation clock and rebuilt the
  // entire observer DOM on every frame. Update at most ~5 Hz for age readouts, or
  // immediately when source rows/outcomes/route/record change. No evidence is dropped.
  const displayClockBucket = Math.floor(model.clockUs / 200000);
  const key = JSON.stringify([
    model.route,
    model.session,
    model.playing,
    model.row,
    model.totalRx,
    model.dropped,
    model.pending,
    model.journalTx,
    model.carriedRx,
    model.wire?.endUs,
    model.lastVerified?.timeUs,
    model.lastVerified?.type,
    ...model.sections.map(s => [
      s.accepted,
      s.dropped,
      s.queued,
      s.status,
      s.connected,
      s.txBaud,
      s.rxBaud
    ]),
    displayClockBucket
  ]);
  if (host !== previousHost || key !== previousKey) {
    const top = host.scrollTop;
    host.innerHTML = flightRxMonitorMarkup(model);
    // Keep an engineer's selected scroll position while new RX observations arrive.
    if (top > 0) host.scrollTop = top;
    previousHost = host;
    previousKey = key;
  }
  return model;
}
