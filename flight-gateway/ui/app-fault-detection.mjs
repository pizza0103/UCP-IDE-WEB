// Read-only source-quality evidence for educational CSV replay.
// Never promotes annotations to protocol detections or physical measurements.
const FLIGHT_RANGES = Object.freeze({
  roll_deg: [-180, 180],
  pitch_deg: [-90, 90],
  yaw_deg: [-180, 180],
  heading_deg: [0, 360],
  lat_deg: [-90, 90],
  lon_deg: [-180, 180],
  gps_fix: [0, 7],
  batt_pct: [0, 100],
  throttle_pct: [0, 100]
});
export function inspectFlightRow(row, index) {
  const findings = [];
  for (const [key, [lo, hi]] of Object.entries(FLIGHT_RANGES)) {
    if (!(key in row)) continue;
    const v = Number(row[key]);
    if (!Number.isFinite(v) || v < lo || v > hi || (key === 'heading_deg' && v === hi))
      findings.push({
        sourceRow: index + 2,
        field: key,
        type: 'SOURCE_RANGE_INVALID',
        value: row[key],
        limit: key === 'heading_deg' ? '0 ≤ heading < 360' : `${lo} ≤ ${key} ≤ ${hi}`,
        provenance: 'CSV_DERIVED'
      });
  }
  return findings;
}
export function inspectFlightRows(rows) {
  return rows.flatMap((r, i) => inspectFlightRow(r, i));
}
const radians = v => (v * Math.PI) / 180;
export function geoDistanceKm(a, b) {
  const dlat = radians(b.lat - a.lat),
    dlon = radians(b.lon - a.lon);
  const q =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dlon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(Math.max(0, q)), Math.sqrt(Math.max(0, 1 - q)));
}
export function inspectAisObservation(previous, obs, { maxImpliedKnots = 100 } = {}) {
  if (
    !obs ||
    !Number.isFinite(obs.lat) ||
    !Number.isFinite(obs.lon) ||
    Math.abs(obs.lat) > 85 ||
    Math.abs(obs.lon) > 180 ||
    (obs.lat === 0 && obs.lon === 0)
  )
    return {
      type: 'AIS_POSITION_INVALID',
      explanation: '위경도 범위 또는 좌표 유효성 검사 실패',
      sourceRow: obs?.sourceRow ?? null
    };
  if (!previous) return null;
  const dt = (obs.t - previous.t) / 1000;
  if (!Number.isFinite(dt) || dt <= 0)
    return {
      type: 'AIS_TIME_ORDER_INVALID',
      explanation: '선박별 시각이 단조 증가하지 않음',
      sourceRow: obs.sourceRow ?? null
    };
  const km = geoDistanceKm(previous, obs),
    impliedKnots = km / (dt / 3600) / 1.852;
  if (impliedKnots > maxImpliedKnots)
    return {
      type: 'AIS_POSITION_JUMP',
      explanation: `관측 간 ${km.toFixed(2)}km / ${dt.toFixed(0)}s · 추정 ${impliedKnots.toFixed(1)}kn > 교육용 한계 ${maxImpliedKnots}kn`,
      sourceRow: obs.sourceRow ?? null,
      impliedKnots
    };
  return null;
}
