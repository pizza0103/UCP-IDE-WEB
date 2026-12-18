// Session-scoped receive validity. CAN delivery and telemetry validity are separate.
const ranges = {
  ROLL: [-180, 180],
  PITCH: [-90, 90],
  YAW: [-180, 180],
  HEADING: [0, 359.9],
  LAT: [-90, 90],
  LON: [-180, 180],
  BATT_PCT: [0, 100],
  THROTTLE: [0, 100],
  GPS_FIX: [0, 7],
  GPS_SATS: [0, 255],
  AIRSPEED: [0, 655.35],
  GROUNDSPEED: [0, 655.35],
  CLIMB: [-327.68, 327.67],
  BATT_V: [0, 655.35],
  BATT_A: [-327.68, 327.67],
  ALT_MSL: [-21474836.48, 21474836.47],
  ALT_REL: [-21474836.48, 21474836.47],
  COUNTER: [0, 15]
};
export function gcsSnapshot(sim, route, id, { freshnessSeconds } = {}) {
  if (!sim || route === 'MANUAL_CAN')
    return { validity: 'NO DATA', signal: null, ageSeconds: null, reasons: ['NO_SESSION_RX'] };
  const signal = sim.signals?.[id];
  if (!signal || !Number.isFinite(signal.receivedUs))
    return { validity: 'NO DATA', signal: null, ageSeconds: null, reasons: ['NO_RECEIVED_SIGNAL'] };
  const clock = Number.isFinite(sim.simUs) ? sim.simUs : signal.receivedUs;
  const ageSeconds = Math.max(0, (clock - signal.receivedUs) / 1e6),
    reasons = [];
  if (signal.receivedUs > clock) reasons.push('RX_TIME_IN_FUTURE');
  const source = route === 'FLIGHT_UART' ? 'UART RX' : 'CAN RX';
  if (signal.source && signal.source !== source) reasons.push('SOURCE_MISMATCH');
  for (const [key, value] of Object.entries(signal))
    if (ranges[key]) {
      const [min, max] = ranges[key];
      if (!Number.isFinite(value) || value < min || value > max) reasons.push('RANGE_' + key);
    }
  if (id === 64)
    for (const key of ['LAT', 'LON'])
      if (!Number.isFinite(signal[key])) reasons.push('MISSING_' + key);
  if (signal.PWR_CHECKSUM_OK === false) reasons.push('PWR_CHECKSUM_FAILED');
  // Only PWR has a specified modulo-16 sequence counter; other IDs have no sequence field.
  if (id === 80 && source === 'CAN RX' && Number.isInteger(signal.COUNTER)) {
    const received = (sim.frames || []).filter(
      f => f.id === 80 && f.delivered && Number.isInteger(f.values?.COUNTER)
    );
    if (received.length > 1) {
      const previous = received.at(-2).values.COUNTER,
        current = received.at(-1).values.COUNTER;
      if (current !== (previous + 1) % 16) reasons.push(`SEQUENCE_GAP:${previous}->${current}`);
    }
  }
  const limit = freshnessSeconds ?? (id === 80 ? 3 : 1);
  return {
    validity: reasons.length ? 'INVALID' : ageSeconds > limit ? 'STALE' : 'VALID',
    signal,
    ageSeconds,
    reasons
  };
}
