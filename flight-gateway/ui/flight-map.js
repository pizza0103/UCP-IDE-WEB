// Flight GCS map: received track, history selection and live/recorded traffic overlay.
import {
  receivedPositionHistory,
  historyAtIndex,
  historyGeoJSON,
  formatHistoryTime,
  receivedHistoryPose,
  historyTelemetryAt,
  splitAntimeridianPath
} from './flight-history.js';
import { createAircraftLayer, receivedFlightPose, receivedFlightTrack } from './aircraft-3d.js';
// One MapLibre instance per mounted panel; the local received-coordinate plot is
// always available while network/WebGL is loading or unavailable.
let state = null;
let externalTraffic = [];
export function liveTrafficData(aircraft) {
  return {
    type: 'FeatureCollection',
    features: (aircraft || [])
      .filter(
        a =>
          Number.isFinite(a.lon) &&
          Number.isFinite(a.lat) &&
          Math.abs(a.lon) <= 180 &&
          Math.abs(a.lat) <= 90
      )
      .map(a => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [a.lon, a.lat] },
        properties: {
          icao: a.icao,
          callsign: a.callsign,
          label: a.callsign || a.icao || 'LIVE',
          source: 'LIVE API · OpenSky'
        }
      }))
  };
}
function syncTraffic() {
  const map = state?.map;
  if (!map?.getSource('external-traffic')) return;
  map.getSource('external-traffic').setData(liveTrafficData(externalTraffic));
  if (state.node.dataset) state.node.dataset.liveAircraft = String(externalTraffic.length);
}
let listeningDocument = null;
const onTraffic = e => {
  externalTraffic = Array.isArray(e.detail) ? e.detail : [];
  syncTraffic();
};
function listenForTraffic() {
  if (globalThis.document === listeningDocument) return;
  listeningDocument?.removeEventListener?.('app-live-overlay', onTraffic);
  listeningDocument = globalThis.document;
  listeningDocument?.addEventListener?.('app-live-overlay', onTraffic);
}
const safe = s =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function flightHistorySelection() {
  if (!state?.historyPinned) return null;
  const selected = historyAtIndex(state.history, state.historyIndex);
  return selected
    ? { position: selected, telemetry: historyTelemetryAt(state.frames, selected) }
    : null;
}
function notifyHistory(s) {
  s.node.dispatchEvent(new CustomEvent('flight-history-selection', { bubbles: true }));
}
export function releaseFlightMap() {
  if (!state) return;
  stopHistoryPlayback(state);
  clearTimeout(state.timeout);
  state.observer?.disconnect();
  state.marker?.remove?.();
  state.map?.remove();
  state = null;
}
export function resetFlightHistorySelection() {
  if (!state) return;
  stopHistoryPlayback(state);
  state.historyPinned = false;
  state.historyIndex = state.history.length - 1;
  state.lastHistoryRenderKey = null;
}
// A map symbol is a location indicator, not a fabricated full-aircraft pose.
export function shouldDisplay2DPosition(mode, pose) {
  return mode === '2d' || (mode === '3d' && !pose);
}
function trackData(path) {
  return {
    type: 'FeatureCollection',
    features: [
      ...splitAntimeridianPath(path).map(coordinates => ({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: {}
      })),
      ...(path.length
        ? [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: path.at(-1) },
              properties: {}
            }
          ]
        : [])
    ]
  };
}
// Scale-preserving coordinate fallback: equirectangular metres around the local
// latitude, equal X/Y plot units. It is a receiver track, NOT a raster basemap.
// Unwrap consecutive longitudes around the International Date Line before
// converting them to local metres. A 179.999 -> -179.999 degree crossing is
// a short hop, not a 360-degree flight across the whole planet.
export function projectReceivedTrack(path, width = 600, height = 290) {
  const valid = (path || []).filter(
    p =>
      Number.isFinite(p?.[0]) &&
      Number.isFinite(p?.[1]) &&
      Math.abs(p[0]) <= 180 &&
      Math.abs(p[1]) <= 90
  );
  if (
    !valid.length ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 60 ||
    height <= 80
  )
    return { points: [], metresPerPixel: 0 };
  const lat0 = ((valid.reduce((sum, p) => sum + p[1], 0) / valid.length) * Math.PI) / 180;
  const metres = [];
  let previousLon = valid[0][0];
  let unwrappedLon = previousLon;
  for (const [lon, lat] of valid) {
    let delta = lon - previousLon;
    if (delta > 180) delta -= 360;
    else if (delta < -180) delta += 360;
    unwrappedLon += delta;
    previousLon = lon;
    metres.push([unwrappedLon * 111320 * Math.cos(lat0), lat * 111132]);
  }
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const [x, y] of metres) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const padX = 30,
    padY = 40,
    drawW = width - 2 * padX,
    drawH = height - 2 * padY;
  const metresPerPixel = Math.max((maxX - minX) / drawW, (maxY - minY) / drawH, 0.05);
  const midX = (minX + maxX) / 2,
    midY = (minY + maxY) / 2;
  return {
    points: metres.map(([x, y]) => [
      width / 2 + (x - midX) / metresPerPixel,
      height / 2 - (y - midY) / metresPerPixel
    ]),
    metresPerPixel
  };
}
// Preserve the narrow local extent when received coordinates straddle +/-180.
// MapLibre accepts unwrapped longitudes for fitBounds; the underlying receiver
// samples are never modified by this camera-only calculation.
export function receivedTrackFitBounds(path) {
  const valid = (path || []).filter(
    p =>
      Array.isArray(p) &&
      Number.isFinite(p[0]) &&
      Number.isFinite(p[1]) &&
      Math.abs(p[0]) <= 180 &&
      Math.abs(p[1]) <= 90
  );
  if (!valid.length) return null;
  let unwrapped = valid[0][0],
    previous = valid[0][0];
  let minLon = unwrapped,
    maxLon = unwrapped,
    minLat = valid[0][1],
    maxLat = valid[0][1];
  for (let i = 1; i < valid.length; i++) {
    const [lon, lat] = valid[i];
    let delta = lon - previous;
    if (delta > 180) delta -= 360;
    else if (delta < -180) delta += 360;
    unwrapped += delta;
    previous = lon;
    minLon = Math.min(minLon, unwrapped);
    maxLon = Math.max(maxLon, unwrapped);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat]
  ];
}
function mapErrorKind(event) {
  // A failed network raster tile is not proof of a failed MapLibre/WebGL instance.
  if (
    event?.sourceId ||
    event?.tile ||
    event?.error?.status ||
    /tile|fetch|network|http/i.test(event?.error?.message || '')
  )
    return 'TILE';
  return 'RENDERER';
}
function showFallback(s, reason) {
  s.status.textContent = `${reason} · ${s.label}`;
  s.fallback.style.display = 'block';
  s.retry.style.display = 'block';
  const key = [reason, s.label, s.path.length, s.path.at(-1)?.join(',')].join('|');
  if (s.fallbackKey === key) return; // do not rewrite an SVG at each 50ms UI tick
  s.fallbackKey = key;
  if (!s.path.length) {
    s.fallback.innerHTML =
      '<div style="padding:40px;color:#c0d5e5">NO VALID POSITION · 수신 좌표 대기 중</div>';
    return;
  }
  const projection = projectReceivedTrack(s.path);
  const [x, y] = projection.points.at(-1),
    latest = s.path.at(-1);
  const barMetres = projection.metresPerPixel * 100;
  const fmtBar =
    barMetres >= 1000 ? `${(barMetres / 1000).toFixed(1)} km` : `${Math.round(barMetres)} m`;
  s.fallback.innerHTML = `<svg viewBox="0 0 600 290" style="width:100%;height:100%" role="img" aria-label="${safe(s.label)} received-coordinate fallback at equal metre axes"><rect width="600" height="290" fill="#102936"/><path d="M30 40H570M30 145H570M30 250H570M30 40V250M300 40V250M570 40V250" stroke="#315162"/><polyline points="${projection.points.map(p => p.map(v => v.toFixed(2)).join(',')).join(' ')}" fill="none" stroke="#37d6e5" stroke-width="2.5"/><circle cx="${x}" cy="${y}" r="6" fill="#48ef9b"/><path d="M35 261H135M35 257V265M135 257V265" stroke="#f0d28a" stroke-width="2"/><text x="145" y="265" fill="#e2cf9a" font-size="11">${fmtBar}</text><text x="15" y="25" fill="#d8eaf4" font-size="12">RECEIVED COORDINATE TRACK · no basemap · equal metre axes</text><text x="295" y="283" fill="#d8eaf4" font-size="11">LAT ${latest[1].toFixed(6)}° · LON ${latest[0].toFixed(6)}°</text></svg>`;
}
// A screen-size 2D navigation symbol is not a fictitious aircraft body scale.
// Location and heading are taken only from validated receiver data.
function syncAircraftMarker(s) {
  if (!s.map || !globalThis.maplibregl?.Marker) return;
  const t = s.telemetry;
  const p = t?.position,
    a = t?.attitude;
  const valid = q => q && ['VALID', 'STALE'].includes(q.validity) && q.signal;
  const chosen = s.historyPinned ? historyAtIndex(s.history, s.historyIndex) : null;
  const position =
    valid(p) &&
    Number.isFinite(p.signal.LAT) &&
    Number.isFinite(p.signal.LON) &&
    Math.abs(p.signal.LAT) <= 90 &&
    Math.abs(p.signal.LON) <= 180
      ? [p.signal.LON, p.signal.LAT]
      : null;
  const displayPosition = chosen ? [chosen.lon, chosen.lat] : position;
  const heading = valid(a) && Number.isFinite(a.signal.HEADING) ? a.signal.HEADING : null;
  const historic = chosen ? historyTelemetryAt(s.frames, chosen) : null;
  const pastAtt = historic?.[16];
  const displayHeading = s.historyPinned
    ? pastAtt?.validity === 'VALID' && Number.isFinite(pastAtt.signal?.HEADING)
      ? pastAtt.signal.HEADING
      : null
    : heading;
  if (!displayPosition) {
    s.marker?.remove();
    s.marker = null;
    return;
  }
  if (!s.marker) {
    const el = document.createElement('div');
    el.className = 'ui-map-aircraft-2d';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Validated RX aircraft location');
    el.style.cssText =
      'width:38px;height:38px;pointer-events:none;filter:drop-shadow(0 2px 4px #07111d)';
    el.innerHTML =
      '<svg viewBox="0 0 40 40" width="38" height="38" xmlns="http://www.w3.org/2000/svg"><circle cx="20" cy="20" r="18" fill="#081b2b" fill-opacity="0.88" stroke="#70e1f0" stroke-width="1.5"/><path d="M20 5 L24 16 L33 22 L33 26 L22 23 L22 30 L26 33 L26 35 L20 33 L14 35 L14 33 L18 30 L18 23 L7 26 L7 22 L16 16 Z" fill="#effbff" stroke="#4ec5e0" stroke-width=".7"/></svg>';
    s.marker = new globalThis.maplibregl.Marker({
      element: el,
      anchor: 'center',
      rotationAlignment: 'map'
    })
      .setLngLat(displayPosition)
      .addTo(s.map);
  }
  s.marker.setLngLat(displayPosition);
  // Position and heading are independent evidence. Never hide a valid location
  // merely because the separately received attitude frame is unavailable.
  const markerElement = s.marker.getElement();
  markerElement.style.display = s.mode === '2d' ? 'block' : 'none';
  // Keep an honest position-only marker when 3D cannot be constructed from RX.
  if (shouldDisplay2DPosition(s.mode, s.historyPinned ? s.historyPose : s.pose))
    markerElement.style.display = 'block';
  const directional = displayHeading !== null;
  if (markerElement.dataset.directional !== (directional ? 'yes' : 'no')) {
    const aircraftShape = markerElement.querySelector('path');
    if (aircraftShape) aircraftShape.style.display = directional ? 'block' : 'none';
    let dot = markerElement.querySelector('.ui-no-heading-dot');
    if (!dot) {
      dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('class', 'ui-no-heading-dot');
      dot.setAttribute('cx', '20');
      dot.setAttribute('cy', '20');
      dot.setAttribute('r', '5');
      dot.setAttribute('fill', '#f5d87e');
      markerElement.querySelector('svg')?.appendChild(dot);
    }
    dot.style.display = directional ? 'none' : 'block';
    markerElement.dataset.directional = directional ? 'yes' : 'no';
  }
  markerElement.setAttribute(
    'aria-label',
    directional
      ? 'Verified RX aircraft position and heading'
      : 'Verified RX position; heading unavailable'
  );
  s.marker.setRotation(directional ? displayHeading : 0);
}
function sync(s) {
  if (state !== s || !s.map) return;
  syncAircraftMarker(s);
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const source = s.map.getSource('track');
  const key = s.historyPinned ? 'H' + s.historyIndex : 'L' + s.path.length + ':' + s.history.length;
  if (
    source &&
    s.lastTrackKey !== key &&
    (!s.lastTrackDraw || now - s.lastTrackDraw >= 100 || s.historyPinned)
  ) {
    source.setData(
      s.history.length ? historyGeoJSON(s.history, s.historyIndex) : trackData(s.path)
    );
    s.lastTrackDraw = now;
    s.lastTrackKey = key;
  }
  const latest =
    s.historyPinned && s.historyIndex >= 0
      ? [s.history[s.historyIndex].lon, s.history[s.historyIndex].lat]
      : s.path.at(-1);
  if (latest && s.follow && (s.lastCenter?.[0] !== latest[0] || s.lastCenter?.[1] !== latest[1])) {
    if (s.historyPinned || !s.lastCameraDraw || now - s.lastCameraDraw >= 180) {
      if (typeof s.map.easeTo === 'function')
        s.map.easeTo({
          center: latest,
          duration: s.historyPinned ? 0 : Math.min(380, Math.max(180, s.lastRxStepMs || 300)),
          essential: true
        });
      else s.map.jumpTo({ center: latest });
      s.lastCenter = latest;
      s.lastCameraDraw = now;
    }
  }
  if (!s.lastRepaint || now - s.lastRepaint >= 50) {
    s.map.triggerRepaint?.();
    s.lastRepaint = now;
  }
}
function updateCameraButtons(s) {
  for (const [mode, button] of Object.entries(s.cameraButtons || {})) {
    button.setAttribute('aria-pressed', String(s.cameraMode === mode));
    button.style.borderColor = s.cameraMode === mode ? '#53d8ec' : '#52748a';
    button.style.color = s.cameraMode === mode ? '#b6f7ff' : '#e2f4ff';
  }
  if (s.node?.dataset) s.node.dataset.cameraMode = s.cameraMode;
}
function setCameraMode(s, mode) {
  s.cameraMode = mode;
  s.follow = mode !== 'free';
  s.followInput.checked = s.follow;
  s.lastCenter = null;
  updateCameraButtons(s);
  if (s.follow) {
    const selected = s.historyPinned ? historyAtIndex(s.history, s.historyIndex) : null;
    const p = selected ? [selected.lon, selected.lat] : s.path.at(-1);
    if (p && s.map) s.map.easeTo({ center: p, duration: 350 });
  }
}
// Independent replay of *observed RX history*; this never creates new CAN or UART data.
// Separate from the GCS source-CSV transport. The cursor follows recorded RX timestamps.
export function historyIndexAtTime(history, timeUs) {
  let lo = 0,
    hi = history.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (history[mid].timeUs <= timeUs) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}
function stopHistoryPlayback(s) {
  if (s?.historyTimer) clearInterval(s.historyTimer);
  if (s) {
    s.historyTimer = null;
    if (s.historyPlayButton) s.historyPlayButton.textContent = '▶ TRACK';
  }
}
function playHistory(s) {
  if (s.historyTimer) {
    stopHistoryPlayback(s);
    return;
  }
  if (s.history.length < 2) return;
  if (!s.historyPinned || s.historyIndex >= s.history.length - 1) s.historyIndex = 0;
  s.historyPinned = true;
  refreshHistory(s);
  updateHud(s);
  notifyHistory(s);
  let playedUs = s.history[s.historyIndex].timeUs,
    last = performance.now();
  s.historyPlayButton.textContent = 'Ⅱ TRACK';
  s.historyTimer = setInterval(() => {
    if (state !== s || !s.node.isConnected) {
      stopHistoryPlayback(s);
      return;
    }
    const now = performance.now();
    playedUs += (now - last) * 1000 * s.historySpeed;
    last = now;
    const index = historyIndexAtTime(s.history, playedUs);
    if (index !== s.historyIndex) {
      s.historyIndex = index;
      refreshHistory(s);
      updateHud(s);
      sync(s);
      notifyHistory(s);
    }
    if (index >= s.history.length - 1) {
      stopHistoryPlayback(s);
    }
  }, 80);
}
function updateHud(s) {
  const selected = s.historyPinned ? historyAtIndex(s.history, s.historyIndex) : null;
  const historic = selected ? historyTelemetryAt(s.frames, selected) : null;
  const good = q => q && q.validity === 'VALID' && q.signal;
  const p = selected
    ? { LAT: selected.lat, LON: selected.lon }
    : good(s.telemetry?.position)
      ? s.telemetry.position.signal
      : null;
  const alt = selected
    ? good(historic[48])
      ? historic[48].signal
      : null
    : good(s.telemetry?.altitude)
      ? s.telemetry.altitude.signal
      : null;
  const heading = selected
    ? good(historic[16])
      ? historic[16].signal?.HEADING
      : null
    : good(s.telemetry?.attitude)
      ? s.telemetry.attitude.signal?.HEADING
      : null;
  const time = selected ? `RX ${formatHistoryTime(selected.timeUs)}` : 'CURRENT RX';
  s.hud.textContent = `${s.historyPinned ? 'HISTORY' : 'LIVE'} · ${time} · ${p ? `LAT ${p.LAT.toFixed(6)}° · LON ${p.LON.toFixed(6)}°` : 'POSITION NO DATA'} · ${alt && Number.isFinite(alt.ALT_MSL) ? `MSL ${alt.ALT_MSL.toFixed(2)}m` : 'MSL NO DATA'} · ${Number.isFinite(heading) ? `HDG ${heading.toFixed(1)}°` : 'HDG NO DATA'} · RX ONLY${s.mode === '3d' ? ' · GENERIC AIRFRAME 1:1 (DECLARED SIZE) · FLAT DATUM' : ''}`;
  const pose = s.historyPinned ? s.historyPose : s.pose;
  if (s.node.dataset) {
    s.node.dataset.aircraft3dStatus = pose ? 'READY' : 'NO VALID RX POSE';
    if (pose) {
      s.node.dataset.poseAltitude = String(pose.altitude);
      s.node.dataset.poseLat = String(pose.lat);
      s.node.dataset.poseLon = String(pose.lon);
      s.node.dataset.poseSource = pose.source;
      s.node.dataset.poseHeading = String(pose.heading);
    } else {
      for (const key of ['poseAltitude', 'poseLat', 'poseLon', 'poseSource', 'poseHeading'])
        delete s.node.dataset[key];
    }
  }
}

function start(s) {
  s.marker?.remove();
  s.marker = null;
  s.map?.remove();
  s.map = null;
  clearTimeout(s.timeout);
  s.failed = false;
  s.loaded = false;
  s.styleReady = false;
  s.fallbackKey = null;
  showFallback(s, 'BASEMAP LOADING (OpenStreetMap Standard)');
  if (!globalThis.maplibregl) {
    s.failed = true;
    showFallback(s, 'OFFLINE: MapLibre library unavailable (bundle missing/failed)');
    return;
  }
  try {
    const m = new globalThis.maplibregl.Map({
      container: s.canvas,
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            maxzoom: 19,
            attribution: '© OpenStreetMap contributors'
          }
        },
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#17394a' } },
          {
            id: 'osm',
            type: 'raster',
            source: 'osm',
            paint: {
              'raster-brightness-min': 0.06,
              'raster-brightness-max': 0.65,
              'raster-saturation': -0.7,
              'raster-contrast': 0.13
            }
          }
        ]
      },
      center: s.path.at(-1) || [0, 0],
      zoom: 16,
      pitch: 0,
      bearing: 0,
      attributionControl: true,
      interactive: true,
      maxPitch: 80,
      maxZoom: 21
    });
    s.map = m;
    s.mode = '2d';
    if (globalThis.maplibregl.NavigationControl)
      m.addControl(
        new globalThis.maplibregl.NavigationControl({ visualizePitch: true }),
        'bottom-right'
      );
    // GCS mouse convention: left drag = orbit; right drag = pan; wheel = zoom.
    m.dragPan?.disable?.();
    m.dragRotate?.disable?.();
    m.touchZoomRotate?.disableRotation?.();
    const surface = m.getCanvas?.();
    if (surface?.addEventListener) {
      surface.addEventListener('contextmenu', ev => ev.preventDefault());
      let gesture = null;
      surface.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 && ev.button !== 2) return;
        gesture = { id: ev.pointerId, button: ev.button, x: ev.clientX, y: ev.clientY };
        surface.setPointerCapture?.(ev.pointerId);
      });
      surface.addEventListener('pointermove', ev => {
        if (!gesture || gesture.id !== ev.pointerId) return;
        const dx = ev.clientX - gesture.x,
          dy = ev.clientY - gesture.y;
        gesture.x = ev.clientX;
        gesture.y = ev.clientY;
        if (!dx && !dy) return;
        if (gesture.button === 0) {
          if (s.cameraMode === 'follow') {
            s.cameraMode = 'orbit';
            updateCameraButtons(s);
          }
          m.stop();
          m.jumpTo({
            bearing: m.getBearing() + dx * 0.32,
            pitch: Math.max(0, Math.min(80, m.getPitch() - dy * 0.24))
          });
        } else {
          if (s.cameraMode !== 'free') setCameraMode(s, 'free');
          m.stop();
          const center = m.project(m.getCenter());
          m.jumpTo({ center: m.unproject([center.x - dx, center.y - dy]) });
        }
      });
      const endGesture = ev => {
        if (gesture?.id === ev.pointerId) gesture = null;
      };
      surface.addEventListener('pointerup', endGesture);
      surface.addEventListener('pointercancel', endGesture);
    }

    m.on('load', () => {
      if (state !== s || s.map !== m) return;
      s.styleReady = true;
      m.addSource('track', {
        type: 'geojson',
        data: s.history.length ? historyGeoJSON(s.history, s.historyIndex) : trackData(s.path)
      });
      m.addLayer({
        id: 'rx-track',
        type: 'line',
        source: 'track',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': '#18a8c2', 'line-width': 4 }
      });
      m.addLayer({
        id: 'rx-position',
        type: 'circle',
        source: 'track',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-color': '#16bb73',
          'circle-radius': 7,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2
        }
      });
      m.addSource('external-traffic', { type: 'geojson', data: liveTrafficData(externalTraffic) });
      m.addLayer({
        id: 'external-traffic-markers',
        type: 'circle',
        source: 'external-traffic',
        paint: {
          'circle-color': '#ffad42',
          'circle-radius': 6,
          'circle-stroke-color': '#302000',
          'circle-stroke-width': 2
        }
      });
      m.on('click', 'external-traffic-markers', e => {
        const f = e.features?.[0];
        if (f)
          new globalThis.maplibregl.Popup()
            .setLngLat(f.geometry.coordinates)
            .setText(`${f.properties.callsign} · LIVE API / OpenSky (external, not Primary RX)`)
            .addTo(m);
      });
      syncTraffic();
      sync(s);
      try {
        m.addLayer(
          createAircraftLayer(
            () => (s.mode === '3d' ? (s.historyPinned ? s.historyPose : s.pose) : null),
            {
              symbolScale: 1,
              getDimensions: () => s.referenceDimensions,
              getTrack: () => (s.historyPinned ? [] : s.track3d),
              onDraw: ({ count }) => {
                if (s.node.dataset) s.node.dataset.aircraft3dDraws = String(count);
              },
              onError: message => {
                s.hud.textContent = '3D renderer unavailable: ' + message;
              }
            }
          )
        );
      } catch (error) {
        s.node.dataset.aircraft3dError = String(error.message).slice(0, 160);
      }
    });
    const finishBasemapLoad = () => {
      if (state !== s || s.map !== m || s.loaded || !s.styleReady || !m.areTilesLoaded()) return;
      clearTimeout(s.timeout);
      s.failed = false;
      s.loaded = true;
      s.status.textContent = `OSM BASEMAP LOADED · ${s.label} · ${s.mode.toUpperCase()} Flight`;
      s.fallback.style.display = s.path.length ? 'none' : 'block';
      s.retry.style.display = 'none';
    };
    // A live RX stream or mouse gesture need not reach idle before tiles render.
    m.on('idle', finishBasemapLoad);
    m.on('render', finishBasemapLoad);
    m.on('error', e => {
      if (state !== s || s.map !== m) return;
      const kind = mapErrorKind(e);
      if (s.node.dataset) {
        s.node.dataset.basemapLastError = String(e.error?.message || 'MapLibre error').slice(
          0,
          160
        );
        s.node.dataset.basemapErrorType = kind;
      }
      s.status.title = String(e.error?.message || 'MapLibre error').slice(0, 160);
      if (s.loaded) return;
      showFallback(
        s,
        kind === 'TILE'
          ? 'BASEMAP TILES UNAVAILABLE · RX TRACK ACTIVE'
          : 'BASEMAP INITIALIZATION RETRY AVAILABLE'
      );
    });
    s.timeout = setTimeout(() => {
      if (state === s && !s.loaded) {
        s.failed = true;
        showFallback(s, 'BASEMAP UNAVAILABLE · received track active');
      }
    }, 9000);
    s.timeout.unref?.();
  } catch (e) {
    s.failed = true;
    if (s.node.dataset) s.node.dataset.basemapLastError = String(e.message).slice(0, 160);
    s.status.title = String(e.message).slice(0, 160);
    showFallback(s, 'BASEMAP INITIALIZATION FAILED · RX TRACK ACTIVE');
  }
}
function refreshHistory(s) {
  const selected = historyAtIndex(s.history, s.historyIndex);
  s.historyPose = s.historyPinned && selected ? receivedHistoryPose(s.frames, selected) : null;
  if (s.historyPinned && s.map && selected && s.follow) {
    s.map.stop();
    s.map.jumpTo({ center: [selected.lon, selected.lat] });
    s.lastCenter = [selected.lon, selected.lat];
  }
  syncAircraftMarker(s);
  s.map?.triggerRepaint?.();
  // No map-local seeking controls: receiver history follows the source replay state.
  if (s.node.dataset) {
    s.node.dataset.historyIndex = String(s.historyIndex);
    s.node.dataset.historyCount = String(s.history.length);
    s.node.dataset.historyTimeUs = selected ? String(selected.timeUs) : '';
  }
  const source = s.map?.getSource('track');
  const key = `${s.historyPinned ? 'H' : 'L'}:${s.historyIndex}:${s.history.length}:${s.lastFrameIdentity?.endUs ?? ''}`;
  if (source && s.lastHistoryRenderKey !== key) {
    source.setData(
      s.history.length ? historyGeoJSON(s.history, s.historyIndex) : trackData(s.path)
    );
    s.lastHistoryRenderKey = key;
    s.lastTrackKey = s.historyPinned
      ? 'H' + s.historyIndex
      : 'L' + s.path.length + ':' + s.history.length;
    s.lastTrackDraw = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }
}
export function updateFlightMap(
  node,
  frames,
  sourceLabel = 'CAN RX',
  telemetry = null,
  sessionId = null
) {
  if (!node) return;
  listenForTraffic();
  if (state?.node !== node) {
    releaseFlightMap();
    node.innerHTML = '';
    node.style.position = 'relative';
    node.style.background = '#102936';
    const canvas = document.createElement('div'),
      fallback = document.createElement('div'),
      status = document.createElement('div'),
      retry = document.createElement('button'),
      toolbar = document.createElement('div'),
      hud = document.createElement('div');
    canvas.style.cssText = 'position:absolute;inset:0';
    fallback.style.cssText = 'position:absolute;inset:36px 0 0;background:#102936;z-index:2';
    status.style.cssText =
      'position:absolute;top:0;left:0;right:0;padding:7px 10px;color:#d8eaf4;background:#173342;z-index:3;font-size:11px';
    status.setAttribute('role', 'status');
    retry.textContent = 'Retry basemap';
    retry.style.cssText = 'position:absolute;right:8px;top:42px;z-index:4';
    node.append(canvas, fallback, status, retry);
    toolbar.className = 'ui-map-tools';
    hud.className = 'ui-map-pose';
    hud.style.cssText =
      'bottom:24px;min-height:18px;max-height:42px;overflow:hidden;white-space:normal;overflow-wrap:anywhere;line-height:1.35;padding:4px 7px;';
    node.append(toolbar, hud);
    state = {
      node,
      canvas,
      fallback,
      status,
      retry,
      toolbar,
      hud,
      path: [],
      history: [],
      historyIndex: -1,
      historyKey: null,
      historyPinned: false,
      historyPose: null,
      frames: [],
      label: sourceLabel,
      map: null,
      loaded: false,
      failed: false,
      follow: true,
      cameraMode: 'follow',
      cameraButtons: {},
      mode: '2d',
      marker: null,
      pose: null,
      telemetry: null,
      historyTimer: null,
      historySpeed: 1,
      referenceDimensions: { span: 12, length: 8.7, height: 3.0 }
    };
    const s = state;
    retry.onclick = () => start(s);
    const button = (label, id, action) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.id = id;
      b.onclick = action;
      toolbar.append(b);
    };
    button('3D', 'ui-map-3d', () => {
      if (!s.map) return;
      s.mode = '3d';
      syncAircraftMarker(s);
      s.map.easeTo({
        pitch: 62,
        bearing: -20,
        zoom: Math.max(19.2, s.map.getZoom()),
        duration: 500
      });
    });
    button('2D', 'ui-map-2d', () => {
      if (!s.map) return;
      s.mode = '2d';
      syncAircraftMarker(s);
      s.map.easeTo({ pitch: 0, bearing: 0, duration: 500 });
    });
    button('기체 보기', 'ui-map-aircraft', () => {
      if (!s.map) return;
      setCameraMode(s, 'follow');
      const selected = s.historyPinned ? historyAtIndex(s.history, s.historyIndex) : null;
      const p = selected ? [selected.lon, selected.lat] : s.path.at(-1);
      if (p)
        s.map.easeTo({
          center: p,
          zoom: s.mode === '3d' ? 19.2 : 17,
          pitch: s.mode === '3d' ? 62 : 0,
          bearing: s.mode === '3d' ? -20 : 0,
          duration: 500
        });
    });
    for (const [mode, label] of [
      ['follow', 'FOLLOW'],
      ['orbit', 'ORBIT'],
      ['free', 'FREE']
    ]) {
      const b = document.createElement('button');
      b.id = 'ui-camera-' + mode;
      b.textContent = label;
      b.title =
        mode === 'follow'
          ? 'Follow RX and reset with 기체 보기'
          : mode === 'orbit'
            ? 'Rotate, tilt or zoom while following RX'
            : 'Move camera independently';
      b.onclick = () => setCameraMode(s, mode);
      toolbar.append(b);
      s.cameraButtons[mode] = b;
    }
    updateCameraButtons(s);
    const modelForm = document.createElement('details');
    modelForm.className = 'g9-airframe-config';
    modelForm.innerHTML =
      '<summary title="Generic reference aircraft, not aircraft identity from CSV">AIRFRAME · 1:1</summary><div class="g9-airframe-fields"><label>WINGSPAN m <input type="number" data-airframe="span" min="3" max="45" step="0.1" value="12"></label><label>LENGTH m <input type="number" data-airframe="length" min="3" max="45" step="0.1" value="8.7"></label><label>HEIGHT m <input type="number" data-airframe="height" min="1" max="15" step="0.1" value="3"></label><small>Generic fixed-wing reference · size is user-declared, not present in flight CSV. Terrain not surveyed. No 3D exaggeration.</small></div>';
    for (const input of modelForm.querySelectorAll?.('input') || []) {
      input.addEventListener('change', () => {
        const v = Number(input.value);
        const key = input.dataset.airframe;
        const low = Number(input.min),
          high = Number(input.max);
        if (!Number.isFinite(v) || v < low || v > high) {
          input.value = String(s.referenceDimensions[key]);
          return;
        }
        s.referenceDimensions[key] = v;
        s.node.dataset.referenceAirframe = `${s.referenceDimensions.span}x${s.referenceDimensions.length}x${s.referenceDimensions.height} m`;
        s.map?.triggerRepaint?.();
      });
    }
    toolbar.append(modelForm);
    button('전체 항적', 'ui-map-track', () => {
      const bounds = receivedTrackFitBounds(s.path);
      if (bounds && s.map) {
        setCameraMode(s, 'free');
        s.map.fitBounds(bounds, { padding: 60, maxZoom: 17, duration: 500 });
      }
    });
    const followLabel = document.createElement('label');
    s.followInput = document.createElement('input');
    s.followInput.type = 'checkbox';
    s.followInput.checked = true;
    s.followInput.onchange = () => {
      setCameraMode(s, s.followInput.checked ? 'orbit' : 'free');
      sync(s);
    };
    followLabel.append(s.followInput);
    const followText = document.createElement('span');
    followText.textContent = 'RX 추적';
    followLabel.append(followText);
    toolbar.append(followLabel);
    // The GCS source replay deck owns playback and seeking.
    // RX history remains available for map drawing, but no second playback UI is mounted.
    if (globalThis.ResizeObserver) {
      s.observer = new ResizeObserver(() => s.map?.resize());
      s.observer.observe(node);
    }
  }
  const s = state;
  // Never pin a history cursor, replay timer or GPS cache across source sessions.
  // A new flight dataset may reuse the same map node and the same row numbers.
  if (sessionId !== null && s.sessionId !== sessionId) {
    stopHistoryPlayback(s);
    s.sessionId = sessionId;
    s.historyPinned = false;
    s.historyIndex = -1;
    s.history = [];
    s.path = [];
    s.track3d = [];
    s.frames = [];
    s.historyPose = null;
    s.lastFrameCount = null;
    s.lastFrameIdentity = null;
    s.lastFramesReference = null;
    s.lastGpsRxVersion = null;
    s.lastTrackKey = null;
    s.lastHistoryRenderKey = null;
    s.lastCenter = null;
    s.lastCameraDraw = 0;
  }
  s.frames = frames;
  s.label = sourceLabel;
  s.telemetry = telemetry;
  s.pose = receivedFlightPose(telemetry);
  const lastFrame = frames?.length ? frames[frames.length - 1] : null;
  const gpsRxVersion = telemetry?.position?.signal?.receivedUs ?? null;
  // Frames are mutable: a CAN delivery can complete after the last frame was
  // appended. Never leave a newly verified GPS position out of the track.
  const unchanged =
    s.lastFrameCount === frames?.length &&
    s.lastFrameIdentity === lastFrame &&
    s.lastFramesReference === frames &&
    s.lastGpsRxVersion === gpsRxVersion;
  if (!unchanged) {
    s.track3d = receivedFlightTrack(frames);
    s.history = receivedPositionHistory(frames);
    s.path = (frames || [])
      .filter(
        f =>
          f.id === 64 &&
          f.delivered &&
          Number.isFinite(f.values?.LAT) &&
          Math.abs(f.values.LAT) <= 90 &&
          Number.isFinite(f.values?.LON) &&
          Math.abs(f.values.LON) <= 180
      )
      .map(f => [f.values.LON, f.values.LAT])
      .slice(-1200);
    s.lastFrameCount = frames?.length;
    s.lastFrameIdentity = lastFrame;
    s.lastFramesReference = frames;
    s.lastGpsRxVersion = gpsRxVersion;
  }
  if (!s.historyPinned || s.historyIndex >= s.history.length) s.historyIndex = s.history.length - 1;
  refreshHistory(s);
  updateHud(s);
  if (!s.map && !s.failed && s.path.length && node.isConnected) start(s);
  sync(s);
  if (!s.path.length) showFallback(s, 'NO VALID POSITION');
  else if (!s.loaded)
    showFallback(s, s.status.textContent?.split(' · ')[0] || 'BASEMAP PENDING · RX TRACK ACTIVE');
  else {
    s.status.textContent = `OSM BASEMAP LOADED · ${s.label} · ${s.mode.toUpperCase()} Flight`;
    s.fallback.style.display = 'none';
    s.retry.style.display = 'none';
  }
}
