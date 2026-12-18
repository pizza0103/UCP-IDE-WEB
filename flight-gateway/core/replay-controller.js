// CSV replay settings (speed, faults, position): capture, validate, apply, import/export.
import { configureFlightBus } from './can-session-controls.js';
const TYPES = ['ATT', 'AIR', 'GPS', 'PWR'];
const routeOf = engine =>
  engine.constructor.name === 'FlightUartOnly'
    ? 'FLIGHT_UART'
    : engine.constructor.name === 'DirectDBCSimulator'
      ? 'DIRECT_DBC_CAN'
      : engine.constructor.name === 'CanCsvSimulator'
        ? 'CAN_CSV'
        : 'RS232_GATEWAY';
const copy = value => JSON.parse(JSON.stringify(value));
export function captureReplaySettings(engine) {
  if (!engine?.channels) throw Error('REPLAY_SESSION_REQUIRED');
  return {
    format: 'flight-replay-settings',
    version: 1,
    route: routeOf(engine),
    baud: engine.baud,
    bitrate: engine.bitrate ?? 500000,
    channels: Object.fromEntries(
      TYPES.map(t => {
        const c = engine.channels[t];
        return [
          t,
          {
            connected: c.connected,
            baud: c.baud,
            rxBaud: c.rxBaud ?? c.baud,
            rxFollowTx: c.rxFollowTx ?? true
          }
        ];
      })
    ),
    can: copy(
      engine.canSettings || {
        enabled: false,
        fault: '',
        listenOnly: false,
        reject: false,
        retryLimit: 0,
        seedEnabled: false,
        seed: 1,
        faultRate: 0.25
      }
    )
  };
}
export function validateReplaySettings(input) {
  const s = typeof input === 'string' ? JSON.parse(input) : copy(input);
  if (
    s?.format !== 'flight-replay-settings' ||
    s.version !== 1 ||
    !['FLIGHT_UART', 'RS232_GATEWAY', 'DIRECT_DBC_CAN', 'CAN_CSV'].includes(s.route)
  )
    throw Error('REPLAY_SETTINGS_FORMAT');
  const baud = n => Number.isFinite(n) && n >= 300 && n <= 1000000;
  if (!baud(s.baud) || !baud(s.bitrate)) throw Error('REPLAY_SETTINGS_RATE');
  for (const t of TYPES) {
    const c = s.channels?.[t];
    if (
      !c ||
      typeof c.connected !== 'boolean' ||
      typeof c.rxFollowTx !== 'boolean' ||
      !baud(c.baud) ||
      !baud(c.rxBaud)
    )
      throw Error('REPLAY_SETTINGS_CHANNEL');
  }
  const c = s.can;
  if (
    !c ||
    !['enabled', 'listenOnly', 'reject', 'seedEnabled'].every(k => typeof c[k] === 'boolean') ||
    !['', 'BIT_ERROR', 'STUFF_ERROR', 'FORM_ERROR', 'CRC_ERROR', 'ACK_ERROR'].includes(c.fault) ||
    !Number.isInteger(c.retryLimit) ||
    c.retryLimit < 0 ||
    c.retryLimit > 3 ||
    !Number.isInteger(c.seed) ||
    c.seed < 0 ||
    c.seed > 0xffffffff ||
    !Number.isFinite(c.faultRate) ||
    c.faultRate < 0 ||
    c.faultRate > 1
  )
    throw Error('REPLAY_SETTINGS_CAN');
  return s;
}
export function applyReplaySettings(engine, input) {
  const s = validateReplaySettings(input);
  if (s.route !== routeOf(engine)) throw Error('REPLAY_SETTINGS_ROUTE');
  engine.baud = s.baud;
  engine.bitrate = s.bitrate;
  for (const t of TYPES) Object.assign(engine.channels[t], s.channels[t]);
  if (engine.bus) {
    engine.bus.bitrate = s.bitrate;
    engine.bus.bitTimeUs = 1e6 / s.bitrate;
    configureFlightBus(engine, s.can);
  }
  return engine;
}
export function exportReplaySettings(engine) {
  return JSON.stringify(captureReplaySettings(engine), null, 2);
}
export function importReplaySettings(engine, json) {
  return applyReplaySettings(engine, json);
}
// Row means the number of consumed CSV source rows, including their real queues.
// No flush: seek(N) is exactly N calls to next(), with unfinished UART/CAN kept.
export function seekSourceRow(engine, row) {
  if (!Number.isInteger(row) || row < 0 || row > engine.rows.length)
    throw Error('REPLAY_SOURCE_ROW');
  // Forward seeks continue from the current row (same deterministic result, no rebuild from row 0).
  if (row < engine.index) {
    const settings = captureReplaySettings(engine);
    engine.reset();
    applyReplaySettings(engine, settings);
  }
  for (let i = engine.index; i < row; i++) engine.next();
  return engine;
}
// A serializable logical-state observation for regression/E2E. Session labels
// are intentionally excluded; bus identity, retry identities and times remain.
export function replaySnapshot(engine) {
  const data = {
    index: engine.index,
    simUs: engine.simUs,
    nextPwr: engine.nextPwr,
    channels: engine.channels,
    pending: engine.pending,
    signals: engine.signals,
    state: engine.state,
    positions: engine.positions,
    receivedEvents: engine.receivedEvents,
    validRx: engine.validRx,
    counter: engine.counter,
    canRx: engine.canRx,
    canDrops: engine.canDrops,
    busFreeUs: engine.busFreeUs,
    trace: engine.trace,
    frames: engine.frames,
    nodes: engine.bus
      ? [...engine.bus.nodes.values()].map(n => ({
          id: n.id,
          tec: n.tec,
          rec: n.rec,
          state: n.state,
          errorWarning: n.errorWarning,
          transmitReadyUs: n.transmitReadyUs,
          recoverySequences: n.recoverySequences
        }))
      : undefined,
    events: engine.bus?.events
  };
  return JSON.parse(
    JSON.stringify(data, (key, value) =>
      ['sessionId', 'session_id'].includes(key) ? undefined : value
    )
  );
}
