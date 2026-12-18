// Pairwise comparison of independent Flight route executions against a reference
// derived independently from CSV-to-DBC packing. No CSV-to-GCS shortcut.
import { FlightSimulator } from './simulator.js';
import { DirectDBCSimulator } from './direct-dbc-simulator.js';
import { referenceSchema } from '../../verification/fixtures/dbc-reference-schema.js';
const messageOrder = [16, 32, 48, 64, 80];
const sourceMap = {
  16: ['roll_deg', 'pitch_deg', 'yaw_deg', 'heading_deg'],
  32: ['airspeed_mps', 'groundspeed_mps', 'climb_mps', 'throttle_pct', 'gps_fix'],
  48: ['alt_msl_m', 'alt_rel_m'],
  64: ['lat_deg', 'lon_deg'],
  80: ['batt_v', 'batt_a', 'batt_pct', 'gps_sats']
};
// Independent golden single-row byte builder (bit insertion, including PWR XOR).
export function goldenBytes(row, id, counter = 0) {
  const spec = referenceSchema[id];
  if (!spec) throw Error('GOLDEN_ID');
  const keys = sourceMap[id];
  let packed = 0n;
  for (let i = 0; i < spec.length; i++) {
    const [name, start, size, signed, factor] = spec[i];
    let value =
      name === 'COUNTER'
        ? counter
        : name === 'AIRSPEED_VALID'
          ? row.airspeed_mps > 0
            ? 1
            : 0
          : name === 'CHECKSUM'
            ? 0
            : Number(row[keys[i]]);
    if (name === 'GPS_FIX') value = Number(row.gps_fix);
    if (name === 'GPS_SATS') value = Number(row.gps_sats);
    if (name === 'AIRSPEED_VALID') value = row.airspeed_mps > 0 ? 1 : 0;
    if (name === 'CHECKSUM') continue;
    const x = value / factor;
    const lo = Math.floor(x);
    const part = x - lo;
    const v = Math.abs(part - 0.5) < 1e-8 ? (lo % 2 === 0 ? lo : lo + 1) : Math.round(x);
    const low = signed ? -(2 ** (size - 1)) : 0,
      high = signed ? 2 ** (size - 1) - 1 : 2 ** size - 1;
    if (!Number.isFinite(v) || v < low || v > high) throw Error(`GOLDEN_RANGE_${name}`);
    packed |= (BigInt(v) & ((1n << BigInt(size)) - 1n)) << BigInt(start);
  }
  const result = Array.from({ length: 8 }, (_, i) => Number((packed >> BigInt(i * 8)) & 255n));
  if (id === 80) result[7] = result.slice(0, 7).reduce((a, b) => a ^ b, 0);
  return result;
}
const k = f => `${f.sourceRow}:${f.id}:${f.bytes.join(',')}`;
export function compareFlightRoutes(rows, { limit = 100000 } = {}) {
  if (!Array.isArray(rows) || !rows.length) throw Error('NO_FLIGHT_ROWS');
  const selected = rows.slice(0, limit),
    gateway = new FlightSimulator(selected).runAll(),
    direct = new DirectDBCSimulator(selected).runAll();
  const a = gateway.frames.filter(f => f.delivered),
    b = direct.frames.filter(f => f.delivered);
  const tally = frames => {
    const out = new Map();
    for (const f of frames) {
      const key = k(f);
      out.set(key, (out.get(key) || 0) + 1);
    }
    return out;
  };
  const ma = tally(a),
    mb = tally(b),
    keys = new Set([...ma.keys(), ...mb.keys()]);
  const differences = [...keys]
    .filter(x => ma.get(x) !== mb.get(x))
    .slice(0, 20)
    .map(key => ({ key, gateway: ma.get(key) || 0, direct: mb.get(key) || 0 }));
  // Independently evaluate expected DBC bytes for every row/periodic PWR emission.
  const expected = new Map();
  let counter = 0,
    nextPwr = 0;
  for (const [sourceRow, row] of selected.entries()) {
    for (const id of messageOrder) {
      if (id === 80 && row.t_s < nextPwr - 1e-9) continue;
      const data = goldenBytes(row, id, counter % 16);
      const key = `${sourceRow}:${id}:${data.join(',')}`;
      expected.set(key, (expected.get(key) || 0) + 1);
      if (id === 80) {
        counter++;
        nextPwr += 1;
      }
    }
  }
  const goldenDiff = [...new Set([...expected.keys(), ...keys])]
    .filter(
      key => expected.get(key) !== (ma.get(key) || 0) || expected.get(key) !== (mb.get(key) || 0)
    )
    .slice(0, 20)
    .map(key => ({
      key,
      expected: expected.get(key) || 0,
      gateway: ma.get(key) || 0,
      direct: mb.get(key) || 0
    }));
  const delays = a.map(f => f.timeUs - f.sourceUs);
  return {
    status: !differences.length && !goldenDiff.length ? 'PASS' : 'DIFF',
    rows: selected.length,
    gateway_frames: a.length,
    direct_frames: b.length,
    golden_expected: [...expected.values()].reduce((a, b) => a + b, 0),
    gateway_vs_direct: differences.length ? 'DIFF' : 'PASS',
    golden_vs_both: goldenDiff.length ? 'DIFF' : 'PASS',
    comparison: 'Exact sourceRow + ID + DLC + DATA; independently parsed DBC schema',
    gateway_delay_us: { min: Math.min(...delays), max: Math.max(...delays) },
    examples: [...goldenDiff, ...differences].slice(0, 20),
    limitations:
      'Software bit model; Python independent per-row vectors verified separately. Hardware timing is not certified.'
  };
}
