// Checks and normalises CAN bus events before the rest of the app uses them.
// Never fabricates arbitration/error/TEC/REC records. No dependency on can/** implementation.
export const CAN_EVENT_KEYS = Object.freeze([
  'session_id',
  'message_id',
  'attempt_id',
  'node_id',
  'sim_time_ns',
  'stage',
  'outcome',
  'frame_id',
  'field',
  'bit_index',
  'wire_bit',
  'tec',
  'rec',
  'parent_trace_ids'
]);
export function validateCanEvent(event) {
  if (!event || typeof event !== 'object') throw Error('CAN_EVENT_MISSING');
  for (const k of ['session_id', 'node_id', 'stage', 'outcome', 'sim_time_ns'])
    if (event[k] === undefined || event[k] === null || event[k] === '')
      throw Error(`CAN_EVENT_MISSING_${k}`);
  if (!Number.isFinite(event.sim_time_ns) || event.sim_time_ns < 0)
    throw Error('CAN_EVENT_INVALID_TIME');
  return true;
}
export function normalizeCanEvent(event, sessionId) {
  validateCanEvent(event);
  if (event.session_id !== sessionId) throw Error('CAN_EVENT_CROSS_SESSION');
  return Object.fromEntries(
    CAN_EVENT_KEYS.map(key => [key, event[key] ?? (key === 'parent_trace_ids' ? [] : null)])
  );
}
export function readCanBusEvents(bus, sessionId) {
  if (!bus || !Array.isArray(bus.events)) throw Error('CAN_BUS_NOT_CONNECTED');
  return bus.events.map(e => normalizeCanEvent(e, sessionId));
}
