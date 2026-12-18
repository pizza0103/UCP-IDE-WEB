// Receiver-only timeline: no interpolation and no invented timestamps.
export function receivedPositionHistory(frames) {
  const out = [];
  let lastTime = -Infinity;
  for (const f of frames || []) {
    if (f?.id !== 64 || f.delivered !== true) continue;
    const lat = f.values?.LAT,
      lon = f.values?.LON;
    const timeUs = Number.isFinite(f.endUs) ? f.endUs : Number.isFinite(f.timeUs) ? f.timeUs : null;
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180 ||
      !Number.isFinite(timeUs) ||
      timeUs < 0
    )
      continue;
    if (timeUs < lastTime) continue;
    out.push({ lat, lon, timeUs });
    lastTime = timeUs;
  }
  return out.slice(-1200);
}
export function historyAtIndex(history, index) {
  return Number.isInteger(index) && index >= 0 && index < history.length ? history[index] : null;
}
export function formatHistoryTime(timeUs) {
  if (!Number.isFinite(timeUs)) return 'TIME UNKNOWN';
  const sec = Math.floor(timeUs / 1e6);
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}.${String(Math.floor((timeUs % 1e6) / 1000)).padStart(3, '0')}`;
}
// A GeoJSON line crossing +/-180 longitude otherwise draws across the entire
// map. Split that segment rather than inventing intermediate receiver positions.
// Point samples are retained separately; this only changes visual geometry.
export function splitAntimeridianPath(coordinates) {
  const segments = [];
  let current = [];
  for (const pair of coordinates || []) {
    if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) continue;
    if (current.length && Math.abs(pair[0] - current.at(-1)[0]) > 180) {
      if (current.length > 1) segments.push(current);
      current = [];
    }
    current.push(pair);
  }
  if (current.length > 1) segments.push(current);
  return segments;
}
export function historyGeoJSON(history, index) {
  const selected = historyAtIndex(history, index),
    visible = selected ? history.slice(0, index + 1) : [];
  const features = [];
  // Only delivered RX positions. Neither a >5 s gap nor an antimeridian
  // crossing may be portrayed as an observed continuous straight segment.
  let segment = [];
  const flush = () => {
    for (const line of splitAntimeridianPath(segment))
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: {}
      });
    segment = [];
  };
  for (let i = 0; i < visible.length; i++) {
    const item = visible[i];
    if (i && item.timeUs - visible[i - 1].timeUs > 5e6) flush();
    segment.push([item.lon, item.lat]);
  }
  flush();
  if (selected)
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [selected.lon, selected.lat] },
      properties: { timeUs: selected.timeUs }
    });
  return { type: 'FeatureCollection', features };
}

// Historical 3D pose is allowed only when position, attitude and altitude
// have actually been delivered, with each supporting sample at most 1 s old.
// Never borrow future data or silently substitute the current live attitude.
export function receivedHistoryPose(frames, position, maxAgeUs = 1000000) {
  if (!position || !Number.isFinite(position.timeUs)) return null;
  let att = null,
    alt = null;
  for (const f of frames || []) {
    const t = Number.isFinite(f?.endUs) ? f.endUs : f?.timeUs;
    if (!f?.delivered || !Number.isFinite(t) || t > position.timeUs) continue;
    if (f.id === 16 && [f.values?.ROLL, f.values?.PITCH, f.values?.HEADING].every(Number.isFinite))
      if (!att || t >= att.t)
        att = { t, roll: f.values.ROLL, pitch: f.values.PITCH, heading: f.values.HEADING };
    if (f.id === 48 && Number.isFinite(f.values?.ALT_MSL))
      if (!alt || t >= alt.t) alt = { t, altitude: f.values.ALT_MSL };
  }
  if (!att || !alt || position.timeUs - att.t > maxAgeUs || position.timeUs - alt.t > maxAgeUs)
    return null;
  return {
    lon: position.lon,
    lat: position.lat,
    altitude: alt.altitude,
    roll: att.roll,
    pitch: att.pitch,
    heading: att.heading,
    source: 'RX HISTORY',
    validity: 'HISTORY'
  };
}

// Historical snapshots are selected from delivered RX frames only, never future frames.
// Each signal must be no older than 1 second relative to the chosen position sample.
export function historyTelemetryAt(frames, position, maxAgeUs = 1000000) {
  const ids = [16, 32, 48, 64, 80],
    out = {};
  for (const id of ids) {
    let found = null;
    for (const f of frames || []) {
      const t = Number.isFinite(f?.endUs) ? f.endUs : f?.timeUs;
      if (
        f?.id !== id ||
        f.delivered !== true ||
        !Number.isFinite(t) ||
        !position ||
        t > position.timeUs
      )
        continue;
      if (!found || t >= found.t) found = { t, values: f.values };
    }
    const age = found ? position.timeUs - found.t : Infinity;
    const ok =
      found && age >= 0 && age <= maxAgeUs && found.values && typeof found.values === 'object';
    out[id] = {
      validity: ok ? 'VALID' : 'NO DATA',
      historical: true,
      ageSeconds: ok ? age / 1e6 : null,
      signal: ok ? { ...found.values, receivedUs: found.t } : null
    };
  }
  return out;
}

// Source-row transport and observed RX history are two independent timelines.
// Never label a historical receiver timestamp as the source playback clock.
export function formatFlightReplayPosition(playback, selection) {
  if (!playback) return 'ROW — / — · SOURCE T —';
  const idx = Number.isFinite(playback.index) ? playback.index : 0;
  const total = Array.isArray(playback.rows) ? playback.rows.length : 0;
  const sourceTime = Number.isFinite(playback.simUs)
    ? (playback.simUs / 1e6).toFixed(2) + ' s'
    : '—';
  const source = `SOURCE ROW ${idx} / ${total} · SOURCE T ${sourceTime}`;
  const rxTime = selection?.position?.timeUs;
  return Number.isFinite(rxTime) ? `RX HISTORY ${formatHistoryTime(rxTime)} · ${source}` : source;
}
