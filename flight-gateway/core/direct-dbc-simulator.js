// Independent reference route: CSV physical values -> DBC encoder -> CAN.
// This is NOT evidence of UART RX or Gateway E2E success.
import { FlightSimulator } from './simulator.js';
import { encode } from '../gateway/dbc-codec.js';
const pack = (row, id, counter) => {
  switch (id) {
    case 16:
      return {
        ROLL: row.roll_deg,
        PITCH: row.pitch_deg,
        YAW: row.yaw_deg,
        HEADING: row.heading_deg
      };
    case 32:
      return {
        AIRSPEED: row.airspeed_mps,
        GROUNDSPEED: row.groundspeed_mps,
        CLIMB: row.climb_mps,
        THROTTLE: row.throttle_pct,
        GPS_FIX: row.gps_fix,
        AIRSPEED_VALID: row.airspeed_mps > 0 ? 1 : 0
      };
    case 48:
      return { ALT_MSL: row.alt_msl_m, ALT_REL: row.alt_rel_m };
    case 64:
      return { LAT: row.lat_deg, LON: row.lon_deg };
    case 80:
      return {
        BATT_V: row.batt_v,
        BATT_A: row.batt_a,
        BATT_PCT: row.batt_pct,
        GPS_SATS: row.gps_sats,
        COUNTER: counter
      };
  }
};
export class DirectDBCSimulator extends FlightSimulator {
  next() {
    if (this.index >= this.rows.length) {
      this.deliverDue(this.busFreeUs);
      this.simUs = Math.max(this.simUs, this.busFreeUs);
      return false;
    }
    const row = this.rows[this.index++],
      t = Math.round(row.t_s * 1e6);
    for (const id of [16, 32, 48, 64]) this.directFrame(id, row, t);
    if (row.t_s >= this.nextPwr - 1e-9) {
      this.directFrame(80, row, t);
      this.nextPwr++;
    }
    this.deliverDue(t);
    this.simUs = t;
    return true;
  }
  directFrame(id, row, time) {
    try {
      const v = pack(row, id, this.counter % 16);
      const bytes = encode(id, v);
      this.queueFrame(id, bytes, time, { sourceRow: this.index - 1 });
      this.trace.push({
        stage: 'DIRECT_DBC_PACK',
        id,
        timeUs: time,
        route: 'DIRECT_DBC_CAN',
        outcome: 'QUEUED'
      });
      if (id === 80) this.counter++;
    } catch (e) {
      this.trace.push({
        stage: 'DIRECT_DBC_PACK',
        id,
        timeUs: time,
        outcome: 'DROP',
        reason: e.message
      });
    }
  }
  runAll() {
    while (this.next()) {}
    this.deliverDue(this.busFreeUs);
    this.simUs = Math.max(this.simUs, this.busFreeUs);
    return this;
  }
}
