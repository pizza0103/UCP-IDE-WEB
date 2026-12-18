// Signal offsets/lengths are extracted from supplied flight_can.dbc (Intel @1).
export const messages = {
  16: {
    name: 'FLT_ATT',
    node: 'FCC',
    signals: [
      ['ROLL', 0, 16, true, 0.01],
      ['PITCH', 16, 16, true, 0.01],
      ['YAW', 32, 16, true, 0.01],
      ['HEADING', 48, 16, false, 0.1]
    ]
  },
  32: {
    name: 'FLT_AIR',
    node: 'FCC',
    signals: [
      ['AIRSPEED', 0, 16, false, 0.01],
      ['GROUNDSPEED', 16, 16, false, 0.01],
      ['CLIMB', 32, 16, true, 0.01],
      ['THROTTLE', 48, 8, false, 1],
      ['GPS_FIX', 56, 3, false, 1],
      ['AIRSPEED_VALID', 59, 1, false, 1]
    ]
  },
  48: {
    name: 'FLT_ALT',
    node: 'FCC',
    signals: [
      ['ALT_MSL', 0, 32, true, 0.01],
      ['ALT_REL', 32, 32, true, 0.01]
    ]
  },
  64: {
    name: 'FLT_POS',
    node: 'FCC',
    signals: [
      ['LAT', 0, 32, true, 1e-7],
      ['LON', 32, 32, true, 1e-7]
    ]
  },
  80: {
    name: 'FLT_PWR',
    node: 'PWR',
    signals: [
      ['BATT_V', 0, 16, false, 0.01],
      ['BATT_A', 16, 16, true, 0.01],
      ['BATT_PCT', 32, 8, false, 1],
      ['GPS_SATS', 40, 8, false, 1],
      ['COUNTER', 48, 4, false, 1],
      ['CHECKSUM', 56, 8, false, 1]
    ]
  }
};
export const fieldMap = {
  16: { ROLL: 'roll_deg', PITCH: 'pitch_deg', YAW: 'yaw_deg', HEADING: 'heading_deg' },
  32: {
    AIRSPEED: 'airspeed_mps',
    GROUNDSPEED: 'groundspeed_mps',
    CLIMB: 'climb_mps',
    THROTTLE: 'throttle_pct',
    GPS_FIX: 'gps_fix'
  },
  48: { ALT_MSL: 'alt_msl_m', ALT_REL: 'alt_rel_m' },
  64: { LAT: 'lat_deg', LON: 'lon_deg' },
  80: { BATT_V: 'batt_v', BATT_A: 'batt_a', BATT_PCT: 'batt_pct', GPS_SATS: 'gps_sats' }
};
function quantize(v, factor) {
  let x = v / factor;
  if (!Number.isFinite(x)) throw Error('nonfinite value');
  let floor = Math.floor(x),
    frac = x - floor;
  return Math.abs(frac - 0.5) < 1e-8 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(x);
} // ties-to-even, compare against cantools reference in verification
export function encode(id, values) {
  const msg = messages[id];
  if (!msg) throw Error('unknown CAN id');
  let raw = 0n;
  for (const [name, start, size, signed, factor] of msg.signals) {
    let v = values[name] ?? 0;
    const q = quantize(Number(v), factor);
    const min = signed ? -(2 ** (size - 1)) : 0,
      max = signed ? 2 ** (size - 1) - 1 : 2 ** size - 1;
    if (q < min || q > max) throw Error(`${name} outside DBC raw range`);
    raw |= (BigInt(q) & ((1n << BigInt(size)) - 1n)) << BigInt(start);
  }
  let out = Array.from({ length: 8 }, (_, i) => Number((raw >> BigInt(i * 8)) & 255n));
  if (id === 80) {
    out[7] = out.slice(0, 7).reduce((x, b) => x ^ b, 0);
  }
  return out;
}
export function decode(id, data) {
  const out = {};
  for (const [name, start, size, signed, factor] of messages[id].signals) {
    const n = data.reduce((acc, b, i) => acc | (BigInt(b) << BigInt(i * 8)), 0n);
    let q = Number((n >> BigInt(start)) & ((1n << BigInt(size)) - 1n));
    if (signed && q >= 2 ** (size - 1)) q -= 2 ** size;
    out[name] = q * factor;
  }
  if (id === 80) out.PWR_CHECKSUM_OK = data.slice(0, 7).reduce((x, b) => x ^ b, 0) === data[7];
  return out;
}
