// AIS Radar (일반 스크립트)
// - 지도(MapLibre): 기본 지도, 지도 실패 시 대체 지도·좌표 그림, 위성·지형 켜기
// - AIS CSV 읽기와 선박 목록, 시간 순서 재생
// - 재생 중 각 선박 위치는 RS-232 엔진(executeTransmissionInternal)으로 한 바이트씩 보내 받아들여진 것만 지도에 표시
// 함수가 전역인 이유: ui/shell.js의 버튼 연결표와 RS-232 실습(uart-lab.js)이 이름으로 부른다.
// 동작은 tests/rs232-ais-behaviour.test.mjs 가 정리 전 기록과 비교해 지킨다.
// ---------- 1. 지도: 기본 지도, 대체 지도, 3D 선박 모양, 위성·지형 ----------
const CARTO_DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
// Preserve the legacy dark vector map. If its remote style/tiles fail,
// recover with the same public raster basemap used by Flight GCS.
const AIS_RECOVERY_STYLE = {
  version: 8,
  glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors'
    }
  },
  glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',
  layers: [
    { id: 'ais-recovery-background', type: 'background', paint: { 'background-color': '#17394a' } },
    { id: 'ais-recovery-osm', type: 'raster', source: 'osm' }
  ]
};
let aisStyleRecovered = false;
let aisStyleReady = false;
let aisMapErrors = 0;
let aisRasterError = false;
let aisLabelWarning = '';
let aisBasemapFailed = false;
let aisBasemapReady = false;
let aisMapInteractionsBound = false;
let aisMapWatchdog;
function showAisCoordinateFallback(reason) {
  aisBasemapFailed = true;
  const host = document.getElementById('map');
  let overlay = document.getElementById('app-ais-coordinate-fallback');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'app-ais-coordinate-fallback';
    overlay.style.cssText =
      'position:absolute;inset:48px 8px 38px;z-index:4;pointer-events:none;background:#102936;border:1px solid #315162;color:#c0d5e5';
    host.appendChild(overlay);
  }
  const points = [];
  for (const [mmsi, entry] of aisReceivedMap) {
    const p = entry.latest;
    if (aisVisibleSet.has(mmsi) && p && Number.isFinite(p.lon) && Number.isFinite(p.lat))
      points.push({ mmsi, p, segments: entry.segments });
  }
  const escape = value =>
    String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const coords = points.flatMap(x => [[x.p.lon, x.p.lat], ...x.segments.flat()]);
  const xs = coords.map(p => p[0]),
    ys = coords.map(p => p[1]);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const xy = p => [
    35 + (maxX === minX ? 270 : ((p[0] - minX) / (maxX - minX)) * 530),
    260 - (maxY === minY ? 100 : ((p[1] - minY) / (maxY - minY)) * 195)
  ];
  const showTrail = document.getElementById('chkShowTrail')?.checked !== false;
  const tracks = (showTrail ? points : [])
    .flatMap(x =>
      x.segments.map(
        seg =>
          `<polyline points="${seg.map(p => xy(p).join(',')).join(' ')}" fill="none" stroke="#2b9eae" stroke-width="2"/>`
      )
    )
    .join('');
  const markers = points
    .map(({ mmsi, p }) => {
      const [x, y] = xy([p.lon, p.lat]);
      return `<circle cx="${x}" cy="${y}" r="6" fill="#48ef9b"/><text x="${x + 8}" y="${y}" fill="#d8eaf4" font-size="11">${escape(mmsi)}</text>`;
    })
    .join('');
  overlay.innerHTML = `<svg viewBox="0 0 600 300" style="width:100%;height:100%" role="img" aria-label="AIS received coordinate fallback"><rect width="600" height="300" fill="#102936"/><text x="15" y="25" fill="#d8eaf4" font-size="13">AIS COORDINATE TRACK · no basemap / independent axis scaling</text>${tracks}${markers}<text x="15" y="285" fill="#d8eaf4" font-size="12">${points.length ? points.length + ' received vessels · RX positions only' : 'NO RECEIVED POSITION · AIS RX 대기 중'}</text></svg>`;
  let retry = document.getElementById('app-ais-map-retry');
  if (!retry) {
    retry = document.createElement('button');
    retry.id = 'app-ais-map-retry';
    retry.textContent = 'Retry basemap';
    retry.style.cssText = 'position:absolute;right:10px;top:10px;z-index:12';
    retry.onclick = retryAisBasemap;
    host.appendChild(retry);
  }
  retry.style.display = 'block';
  showAisMapStatus(reason);
}
function retryAisBasemap() {
  clearTimeout(aisMapWatchdog);
  aisBasemapReady = false;
  aisBasemapFailed = true;
  aisStyleRecovered = false;
  aisStyleReady = false;
  aisMapErrors = 0;
  aisRasterError = false;
  aisLabelWarning = '';
  showAisMapStatus('BASEMAP LOADING · CARTO / OpenStreetMap');
  if (aisMap) {
    aisMap.setStyle(CARTO_DARK_STYLE);
    watchAisBasemap();
  } else if (typeof maplibregl !== 'undefined') initMapLibre();
  else {
    const script = document.createElement('script');
    script.src = './vendor/maplibre-gl-5.6.2/maplibre-gl.js';
    script.onload = initMapLibre;
    script.onerror = () => showAisCoordinateFallback('OFFLINE: MapLibre bundle unavailable');
    document.head.appendChild(script);
  }
}
function watchAisBasemap() {
  clearTimeout(aisMapWatchdog);
  aisMapWatchdog = setTimeout(() => {
    if (aisBasemapReady) return;
    if (!aisStyleRecovered) recoverAisBasemap('style/tile loading timeout');
    else showAisCoordinateFallback('OFFLINE: OSM tiles timeout · network/WebGL 확인');
  }, 9000);
}
function showAisMapStatus(message) {
  const host = document.getElementById('map');
  if (!host) return;
  let banner = document.getElementById('app-ais-map-status');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'app-ais-map-status';
    banner.setAttribute('role', 'status');
    banner.style.cssText =
      'position:absolute;top:8px;left:8px;z-index:10;max-width:72%;padding:7px 10px;background:rgba(12,24,39,.92);color:#f9cf7b;border:1px solid #ad8446;border-radius:5px;font:11px Consolas,monospace;pointer-events:none';
    host.appendChild(banner);
  }
  banner.textContent = message;
  banner.style.display = message ? 'block' : 'none';
}
function recoverAisBasemap(reason) {
  if (!aisMap || aisStyleRecovered) return;
  aisStyleRecovered = true;
  aisStyleReady = false;
  console.warn('AIS basemap fallback:', reason);
  showAisMapStatus('기존 지도 타일 연결 실패 · 대체 지도 연결 중');
  aisMapErrors = 0;
  aisRasterError = false;
  aisLabelWarning = '';
  aisMap.setStyle(AIS_RECOVERY_STYLE, { diff: false });
  showAisCoordinateFallback('OFFLINE: ' + reason + ' · OSM fallback loading');
  watchAisBasemap();
}

let aisMap = null;
let currentMapProj = 'port';
let isSatelliteVisible = false;
let isTerrainEnabled = false;
let activeMapPopup = null;

const ITU_MID_FLAGS = {
  219: '🇩🇰',
  220: '🇩🇰',
  211: '🇩🇪',
  218: '🇩🇪',
  230: '🇫🇮',
  232: '🇬🇧',
  233: '🇬🇧',
  234: '🇬🇧',
  235: '🇬🇧',
  244: '🇳🇱',
  245: '🇳🇱',
  246: '🇳🇱',
  257: '🇳🇴',
  258: '🇳🇴',
  259: '🇳🇴',
  265: '🇸🇪',
  266: '🇸🇪',
  273: '🇷🇺',
  351: '🇵🇦',
  352: '🇵🇦',
  353: '🇵🇦',
  354: '🇵🇦',
  355: '🇵🇦',
  356: '🇵🇦',
  357: '🇵🇦',
  370: '🇵🇦',
  371: '🇵🇦',
  372: '🇵🇦',
  373: '🇵🇦',
  374: '🇵🇦',
  375: '🇵🇦',
  376: '🇵🇦',
  377: '🇵🇦',
  412: '🇨🇳',
  413: '🇨🇳',
  414: '🇨🇳',
  431: '🇯🇵',
  432: '🇯🇵',
  440: '🇰🇷',
  441: '🇰🇷',
  443: '🇰🇷',
  538: '🇲🇭',
  563: '🇸🇬',
  564: '🇸🇬',
  565: '🇸🇬',
  566: '🇸🇬',
  636: '🇱🇷',
  637: '🇱🇷'
};

function getFlagByMmsi(mmsi) {
  if (!mmsi || mmsi.length < 3) return '🏳️';
  return ITU_MID_FLAGS[mmsi.slice(0, 3)] || '🏳️';
}

function initMapLibre() {
  if (typeof maplibregl === 'undefined') {
    console.error('MapLibre GL library failed to load.');
    showAisCoordinateFallback('OFFLINE: MapLibre library unavailable (bundle missing/failed)');
    return;
  }

  // Initialized in 3D GLOBE perspective with horizon curvature
  try {
    aisMap = new maplibregl.Map({
      container: 'map',
      style: CARTO_DARK_STYLE,
      center: [10.5, 56.2],
      zoom: 3.2,
      pitch: 0,
      bearing: 0,
      minZoom: 1,
      maxZoom: 19,
      maxPitch: 85,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true }
    });
  } catch (error) {
    showAisCoordinateFallback('OFFLINE: WebGL initialization failed: ' + error.message);
    return;
  }
  aisMap.addControl(new maplibregl.NavigationControl(), 'bottom-right');
  showAisCoordinateFallback('BASEMAP LOADING · CARTO / received-coordinate preview');
  aisMap.on('moveend', () => {
    if (!aisMap.areTilesLoaded()) {
      // Pending tiles after pan/zoom are normal; retain the rendered basemap.
      showAisMapStatus('지도 타일 불러오는 중…');
    }
  });
  const finishAisBasemapLoad = () => {
    if (!aisMap.isStyleLoaded() || !aisMap.areTilesLoaded()) return;
    clearTimeout(aisMapWatchdog);
    if (aisStyleRecovered ? aisRasterError : aisMapErrors) return;
    aisBasemapReady = true;
    aisBasemapFailed = false;
    document.getElementById('app-ais-coordinate-fallback')?.remove();
    const retry = document.getElementById('app-ais-map-retry');
    if (retry) retry.style.display = 'none';
    showAisMapStatus(aisLabelWarning ? '지도 레이블 진단: ' + aisLabelWarning : '');
    if (isAisLoaded && aisDirtyTrail) renderAisState(true);
  };
  aisMap.on('idle', finishAisBasemapLoad);
  // Playback and mouse interaction can postpone idle after tiles are ready.
  aisMap.on('render', () => {
    if (!aisBasemapReady) finishAisBasemapLoad();
  });
  aisMap.on('sourcedata', event => {
    if (event.isSourceLoaded && event.source?.type === 'raster' && !aisMapErrors)
      aisBasemapFailed = false;
  });

  // MapLibre can initialize a canvas even if the remote style fails to load.
  // Do not leave a silently black chart or alter existing AIS RX/replay logic.
  aisMap.on('error', event => {
    const message = String(event?.error?.message || event?.error || 'unknown map error');
    if (aisBasemapReady) {
      if (/WebGL|context lost/i.test(message)) {
        aisBasemapReady = false;
        showAisCoordinateFallback('OFFLINE: ' + message);
      } else showAisMapStatus('지도 일부 타일 재시도 중');
      return;
    }
    if (aisStyleRecovered) {
      aisMapErrors++;
      const url = String(event?.error?.url || '');
      if (
        event.sourceId === 'osm' ||
        /tile\.openstreetmap\.org|WebGL|context lost|image.*decod/i.test(message + ' ' + url)
      ) {
        aisRasterError = true;
        showAisCoordinateFallback('OFFLINE: ' + message);
      } else {
        aisLabelWarning = message;
        showAisMapStatus('지도 레이블 진단: ' + message);
      }
      return;
    }
    if (++aisMapErrors >= 1) recoverAisBasemap(message);
  });
  watchAisBasemap();

  aisMap.on('move', () => {
    document.getElementById('lblCamPitch').innerText = aisMap.getPitch().toFixed(0);
    document.getElementById('lblCamZoom').innerText = aisMap.getZoom().toFixed(1);
  });

  aisMap.on('style.load', () => {
    aisStyleReady = true;
    installAisMapLayers();
    setMapProjection(currentMapProj, false);
    // Restore API Key from localStorage if exists
    const savedKey = localStorage.getItem('maptiler_api_key');
    if (savedKey) {
      const keyInput = document.getElementById('mapTilerKey');
      if (keyInput) keyInput.value = savedKey;
    }
    if (isAisLoaded) renderAisState(true);
  });
}

function saveMapTilerKey(key) {
  if (key) {
    localStorage.setItem('maptiler_api_key', key.trim());
  }
}

function setMapProjection(name, animate = true) {
  if (!aisMap) return;
  currentMapProj = name;
  if (typeof aisMap.setProjection === 'function')
    aisMap.setProjection({ type: name === 'globe' ? 'globe' : 'mercator' });
  else showAisMapStatus('Projection API unavailable · using Mercator');

  const viewTitle = document.getElementById('ais-view-title'),
    viewSubtitle = document.getElementById('ais-view-subtitle');
  if (viewTitle)
    viewTitle.textContent =
      name === 'globe'
        ? 'GLOBE 3D AIS VTS'
        : name === 'ships3d'
          ? 'SHIP 3D AIS VTS'
          : 'PORT 2D AIS VTS';
  if (viewSubtitle)
    viewSubtitle.textContent =
      name === 'port'
        ? 'RECEIVED POSITIONS / TRACKS · SHIP 3D / GLOBE AVAILABLE'
        : '3D VESSELS / RECEIVED TRACKS';
  document.getElementById('btnProjGlobe').classList.toggle('active', name === 'globe');
  document.getElementById('btnProjPort').classList.toggle('active', name === 'port');
  document.getElementById('btnProjShip3d')?.classList.toggle('active', name === 'ships3d');
  document.getElementById('lblCamMode').innerText =
    name === 'globe'
      ? 'GLOBE (둥근 지구)'
      : name === 'ships3d'
        ? 'SHIP 3D (수신 선박)'
        : 'PORT 2D (항만 평면)';

  if (animate) {
    if (name === 'ships3d') {
      const selected = aisReceivedMap.get(aisSelectedMmsi) || aisReceivedMap.values().next().value;
      aisMap.easeTo({
        ...(selected?.latest ? { center: [selected.latest.lon, selected.latest.lat] } : {}),
        pitch: 62,
        bearing: -20,
        zoom: Math.max(aisMap.getZoom(), 16.5),
        duration: 700
      });
    } else if (name === 'globe') {
      aisMap.easeTo({
        pitch: 52,
        zoom: Math.min(aisMap.getZoom(), 3.5),
        duration: 700
      });
    } else {
      aisMap.easeTo({
        pitch: 0,
        zoom: Math.max(aisMap.getZoom(), 8.5),
        duration: 700
      });
    }
  }
}

// 3D 선박 모양: 선체·선교·굴뚝 3단 상자를 선박 길이·폭·방향에 맞춰 지도 좌표 다각형으로 만든다.
function generateShip3DParts(mmsi, name, flag, color, lon, lat, lengthM, widthM, headDeg, vType) {
  const headRad = ((headDeg || 0) * Math.PI) / 180.0;
  const cosH = Math.cos(headRad);
  const sinH = Math.sin(headRad);

  const L = Math.max(16, lengthM);
  const W = Math.max(6, widthM);
  const latScale = 1.0 / 111000.0;
  const lonScale = 1.0 / (111000.0 * Math.max(0.15, Math.cos((lat * Math.PI) / 180.0)));

  function toGeo(xM, yM) {
    const rx = xM * cosH - yM * sinH;
    const ry = xM * sinH + yM * cosH;
    return [lon + rx * lonScale, lat + ry * latScale];
  }

  const features = [];
  const halfW = W * 0.5;
  const halfL = L * 0.5;

  // 1. Realistic Vessel Hull (Tier 1: Base Hull)
  const hullH = Math.max(6, Math.min(16, L * 0.08));
  const hullPoly = [
    toGeo(0, halfL), // Sharp Bow
    toGeo(halfW, halfL * 0.45), // Starboard forward shoulder
    toGeo(halfW * 0.95, -halfL * 0.75), // Starboard mid-aft
    toGeo(halfW * 0.65, -halfL), // Starboard transom stern
    toGeo(-halfW * 0.65, -halfL), // Port transom stern
    toGeo(-halfW * 0.95, -halfL * 0.75), // Port mid-aft
    toGeo(-halfW, halfL * 0.45), // Port forward shoulder
    toGeo(0, halfL)
  ];

  features.push({
    type: 'Feature',
    properties: {
      mmsi: mmsi,
      name: `${flag} ${name}`,
      color: color,
      height: hullH,
      base_height: 0
    },
    geometry: { type: 'Polygon', coordinates: [hullPoly] }
  });

  // 2. Realistic Superstructure / Deckhouse (Tier 2: Bridge) based on ship type
  let bWidth = halfW * 0.65;
  let bLen = halfL * 0.26;
  let bCenterY = -halfL * 0.45; // Default aft for Tanker/Bulk
  let bHeight = hullH + Math.max(6, Math.min(18, L * 0.08));

  if (vType === 'Cargo') {
    bCenterY = -halfL * 0.35;
    bLen = halfL * 0.3;
  } else if (vType === 'Pilot' || vType === 'Tug' || vType === 'HSC') {
    bCenterY = 0;
    bLen = halfL * 0.4;
    bWidth = halfW * 0.75;
    bHeight = hullH + 8;
  }

  const bridgePoly = [
    toGeo(bWidth, bCenterY + bLen),
    toGeo(bWidth, bCenterY - bLen),
    toGeo(-bWidth, bCenterY - bLen),
    toGeo(-bWidth, bCenterY + bLen),
    toGeo(bWidth, bCenterY + bLen)
  ];

  features.push({
    type: 'Feature',
    properties: {
      mmsi: mmsi,
      name: `${flag} ${name}`,
      color: '#ffffff', // Marine White Wheelhouse
      height: bHeight,
      base_height: hullH
    },
    geometry: { type: 'Polygon', coordinates: [bridgePoly] }
  });

  return features;
}

function installAisMapLayers() {
  if (!aisMap.getSource('ais-tracks')) {
    aisMap.addSource('ais-tracks', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    });
  }
  if (!aisMap.getSource('ais-ships-3d')) {
    aisMap.addSource('ais-ships-3d', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    });
  }
  if (!aisMap.getSource('ais-ships-point')) {
    aisMap.addSource('ais-ships-point', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    });
  }

  if (!aisMap.getLayer('ais-track-lines')) {
    aisMap.addLayer({
      id: 'ais-track-lines',
      type: 'line',
      source: 'ais-tracks',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 2.6,
        'line-opacity': 0.85
      }
    });
  }

  // True 3D Volumetric Extrusion Layer with real volumetric shadow & shading
  if (!aisMap.getLayer('ais-ship-extrusions')) {
    aisMap.addLayer({
      id: 'ais-ship-extrusions',
      type: 'fill-extrusion',
      source: 'ais-ships-3d',
      paint: {
        'fill-extrusion-color': ['get', 'color'],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': ['get', 'base_height'],
        'fill-extrusion-opacity': 0.95
      }
    });
  }

  // Floating Flag + Name Tag
  if (!aisMap.getLayer('ais-ship-labels')) {
    aisMap.addLayer({
      id: 'ais-ship-labels',
      type: 'symbol',
      source: 'ais-ships-point',
      layout: {
        'text-field': ['get', 'name'],
        'text-size': 11,
        'text-font': ['Open Sans Regular'],
        'text-offset': [0, -2.5],
        'text-anchor': 'bottom',
        'text-pitch-alignment': 'viewport',
        'text-rotation-alignment': 'viewport'
      },
      paint: {
        'text-color': '#ffffff',
        'text-halo-color': '#081621',
        'text-halo-width': 2.2
      }
    });
  }

  if (aisMapInteractionsBound) return;
  aisMapInteractionsBound = true;
  aisMap.on('click', 'ais-ship-extrusions', e => {
    const mmsi = e.features?.[0]?.properties?.mmsi;
    if (mmsi) selectAisShip(String(mmsi));
  });
  aisMap.on('mouseenter', 'ais-ship-extrusions', () => {
    aisMap.getCanvas().style.cursor = 'pointer';
  });
  aisMap.on('mouseleave', 'ais-ship-extrusions', () => {
    aisMap.getCanvas().style.cursor = '';
  });
}

// Radar messages go to the map subtitle instead of a blocking alert().
function radarNotice(message, focusKey) {
  const subtitle = document.getElementById('ais-view-subtitle');
  if (subtitle) subtitle.textContent = message;
  if (focusKey) document.getElementById('mapTilerKey')?.focus();
}
// 위성 지도 켜기/끄기: 지도 스타일을 바꾸지 않고 위성 층만 더하거나 빼서, 선박·항적 층이 사라지지 않게 한다.
function toggleSatelliteLayer() {
  const key = (
    document.getElementById('mapTilerKey').value ||
    localStorage.getItem('maptiler_api_key') ||
    ''
  ).trim();
  if (!key) {
    radarNotice(
      '위성지도는 MapTiler API 키가 필요합니다. 위 입력칸에 키를 넣고 다시 누르세요.',
      true
    );
    return;
  }
  saveMapTilerKey(key);

  if (!aisMap.getSource('maptiler-satellite-raster')) {
    aisMap.addSource('maptiler-satellite-raster', {
      type: 'raster',
      tiles: [
        `https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${encodeURIComponent(key)}`
      ],
      tileSize: 256
    });
    // Place satellite raster BELOW track lines and ship extrusions
    aisMap.addLayer(
      {
        id: 'maptiler-satellite-layer',
        type: 'raster',
        source: 'maptiler-satellite-raster',
        paint: { 'raster-opacity': 1.0 }
      },
      'ais-track-lines'
    );
    isSatelliteVisible = true;
  } else {
    isSatelliteVisible = !isSatelliteVisible;
    aisMap.setLayoutProperty(
      'maptiler-satellite-layer',
      'visibility',
      isSatelliteVisible ? 'visible' : 'none'
    );
  }

  const btn = document.getElementById('btnSatellite');
  btn.classList.toggle('active', isSatelliteVisible);
}

function toggle3DTerrain() {
  const key = (
    document.getElementById('mapTilerKey').value ||
    localStorage.getItem('maptiler_api_key') ||
    ''
  ).trim();
  if (!key && !isTerrainEnabled) {
    radarNotice(
      '3D 지형은 MapTiler API 키가 필요합니다. 위 입력칸에 키를 넣고 다시 누르세요.',
      true
    );
    return;
  }
  saveMapTilerKey(key);

  isTerrainEnabled = !isTerrainEnabled;
  const btn = document.getElementById('btnTerrain');
  btn.classList.toggle('active', isTerrainEnabled);

  if (isTerrainEnabled) {
    if (!aisMap.getSource('maptiler-terrain')) {
      aisMap.addSource('maptiler-terrain', {
        type: 'raster-dem',
        url: `https://api.maptiler.com/tiles/terrain-rgb-v2/tiles.json?key=${encodeURIComponent(key)}`,
        tileSize: 256
      });
    }
    aisMap.setTerrain({ source: 'maptiler-terrain', exaggeration: 1.25 });
  } else {
    try {
      aisMap.setTerrain(null);
    } catch (e) {}
  }
}

// ---------- 2. AIS 데이터: CSV 읽기, 선박 목록, 시간 순서 재생과 수신 ----------
const aisShips = new Map();
let aisPackets = [];
const aisVisibleSet = new Set();
const aisReceivedMap = new Map();
let aisSelectedMmsi = null;

let aisTimeBegin = 0;
let aisTimeEnd = 0;
let aisTimeNow = 0;
let aisNextPacketIdx = 0;

let isAisLoaded = false;
let aisStreamPlaying = false;
let aisSpeedMultiplier = 300;
let aisLastFrameTime = 0;
let aisLastMapRender = 0;
let aisDirtyTrail = true;
let aisAcceptedCount = 0;
let aisSourceHolds = [];

function getVesselColor(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360}, 85%, 64%)`;
}

function parseAisTimestamp(str) {
  if (!str) return NaN;
  str = String(str).trim();
  let m = str.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  m = str.match(/^(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d):(\d\d)/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]);
  return Date.parse(str);
}

function parseUniversalCsv(text) {
  const rows = [];
  let row = [],
    field = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some(x => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(x => x.trim())) rows.push(row);
  if (!rows.length) return [];

  const headers = rows.shift().map(x =>
    x
      .replace(/^\uFEFF/, '')
      .replace(/^#/, '')
      .trim()
      .toLowerCase()
  );
  return rows.map(vals => {
    const r = {};
    headers.forEach((k, idx) => (r[k] = vals[idx] !== undefined ? vals[idx].trim() : ''));
    return r;
  });
}

// CSV bytes are registered by Data Hub; the original AIS parser/player are kept.
window.appLoadHubAIS = function (csvText, fileName, datasetId) {
  const rawRows = parseUniversalCsv(csvText);
  loadAisRows(rawRows, fileName);
  setInputMode('stream');
  window.appActiveAisDatasetId = datasetId;
};

function loadAisRows(rawRows, fileName) {
  aisShips.clear();
  aisVisibleSet.clear();
  aisReceivedMap.clear();
  aisSelectedMmsi = null;
  aisPackets = [];

  for (const [rowIndex, row] of rawRows.entries()) {
    const mmsi = String(row['mmsi'] || row['uid'] || '').trim();
    const t = parseAisTimestamp(row['timestamp'] || row['tod'] || row['time']);
    const lat = parseFloat(row['latitude'] || row['lat']);
    const lon = parseFloat(row['longitude'] || row['lon']);

    if (!/^\d{9}$/.test(mmsi)) continue;
    if (isNaN(t) || isNaN(lat) || isNaN(lon)) continue;
    if (Math.abs(lat) > 85 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) continue;

    const sog = parseFloat(row['sog']) || 0;
    const cog = parseFloat(row['cog']) || 0;
    const heading = parseFloat(row['heading']) || cog;
    const length = parseFloat(row['length']) || 100;
    const width = parseFloat(row['width']) || 20;

    if (!aisShips.has(mmsi)) {
      aisShips.set(mmsi, {
        mmsi: mmsi,
        flag: getFlagByMmsi(mmsi),
        color: getVesselColor(mmsi),
        length: length,
        width: width,
        meta: {
          name: row['vessel_name'] || row['name'] || `MMSI ${mmsi}`,
          callsign: row['callsign'] || '-',
          imo: row['imo'] || '-',
          type: row['vessel_type'] || '-',
          destination: row['destination'] || '-',
          eta: row['eta'] || '-'
        },
        observations: []
      });
    }

    const ship = aisShips.get(mmsi);
    ship.observations.push({
      mmsi,
      t,
      lat,
      lon,
      sog,
      cog,
      heading,
      length,
      width,
      sourceRow: rowIndex + 2
    });
  }

  for (const ship of aisShips.values()) {
    ship.observations.sort((a, b) => a.t - b.t);
    aisVisibleSet.add(ship.mmsi);

    let lastT = NaN;
    for (const obs of ship.observations) {
      if (obs.t === lastT) continue;
      aisPackets.push(obs);
      lastT = obs.t;
    }
  }

  aisPackets.sort((a, b) => a.t - b.t || a.mmsi.localeCompare(b.mmsi));

  if (aisPackets.length === 0) {
    radarNotice('유효한 AIS 선박 관측 데이터가 없습니다.');
    return;
  }

  aisTimeBegin = aisPackets[0].t;
  aisTimeEnd = aisPackets[aisPackets.length - 1].t;
  aisTimeNow = aisTimeBegin;
  isAisLoaded = true;
  window.appSelectRs232StreamKind?.('ais');

  window.appActiveAisFileName = fileName;

  resetAisStream();
  populateAisManifest();
  fitToAisBounds();

  addTerminalLog(
    'AIS LOADED',
    `<strong>${fileName}</strong> 로드 성공: ${aisShips.size}척 선박 제원 및 3D 모델 탑재.`,
    'pass'
  );
}

function distanceKm(a, b) {
  const r = Math.PI / 180;
  const dlat = (b.lat - a.lat) * r;
  const dlon = (b.lon - a.lon) * r;
  const q =
    Math.sin(dlat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dlon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(Math.max(0, 1 - q)));
}

function isContinuousTrack(prev, curr) {
  const dtSec = (curr.t - prev.t) / 1000;
  if (dtSec <= 0 || dtSec > 900) return false;
  if (distanceKm(prev, curr) / (dtSec / 3600) > 110) return false;
  return true;
}

function applyAisObservation(obs) {
  let entry = aisReceivedMap.get(obs.mmsi);
  if (!entry) {
    entry = { latest: null, segments: [], currentSegment: [], points: 0 };
    aisReceivedMap.set(obs.mmsi, entry);
  }

  if (entry.latest && !isContinuousTrack(entry.latest, obs)) {
    entry.currentSegment = [];
    entry.segments.push(entry.currentSegment);
  }

  if (!entry.segments.length) {
    entry.segments.push(entry.currentSegment);
  }

  entry.currentSegment.push([obs.lon, obs.lat]);
  entry.latest = obs;
  entry.points++;
  aisAcceptedCount++;

  aisDirtyTrail = true;
}

function processDueAisPackets() {
  while (aisNextPacketIdx < aisPackets.length && aisPackets[aisNextPacketIdx].t <= aisTimeNow) {
    const obs = aisPackets[aisNextPacketIdx];
    // Source plausibility gate only. It does not claim an AIS hardware/CAN fault.
    const previous = aisReceivedMap.get(obs.mmsi)?.latest || null;
    const finding = window.appAisSourceInspector?.(previous, obs) ?? null;
    if (finding) {
      aisSourceHolds.push({ mmsi: obs.mmsi, at: obs.t, sourceRow: obs.sourceRow, ...finding });
      addTerminalLog(
        'AIS CSV HOLD',
        `MMSI ${obs.mmsi} · source row ${obs.sourceRow} · ${finding.type}: ${finding.explanation} · SOFTWARE PLAUSIBILITY ONLY`,
        'fail'
      );
      aisNextPacketIdx++;
      continue;
    }
    // Rows from the RS-232 lab CSV were already checked by its receiver (aisReceive); don't send them over the live link again.
    const fromLab =
      window.appActiveAisFileName === window.appDiagnosis?.replayOf?.('RS-232')?.filename;
    const rxOk = fromLab || executeTransmissionInternal(Math.round(obs.lat) & 0xff, obs);

    if (rxOk) {
      applyAisObservation(obs);
    } else {
      addTerminalLog('RX DROP', `MMSI ${obs.mmsi} 패킷 하드웨어 에러로 드롭됨`, 'fail');
    }
    aisNextPacketIdx++;
  }
}

// ---------- 3. 화면 그리기: 지도 위 선박·항적, 목록, 선택 선박 정보 ----------
function renderAisState(force = false) {
  if (aisBasemapFailed)
    showAisCoordinateFallback(
      document.getElementById('app-ais-map-status')?.textContent || 'OFFLINE AIS coordinate track'
    );
  if (!isAisLoaded) return;
  if (!aisMap || !aisStyleReady) {
    renderAisReceiveStatus();
    return;
  }

  const ship3DSource = aisMap.getSource('ais-ships-3d');
  const shipPointSource = aisMap.getSource('ais-ships-point');
  const trackSource = aisMap.getSource('ais-tracks');
  if (!ship3DSource || !shipPointSource || !trackSource) return;

  const extrusionFeatures = [];
  const pointFeatures = [];

  for (const [mmsi, entry] of aisReceivedMap) {
    if (!aisVisibleSet.has(mmsi)) continue;
    const p = entry.latest;
    if (!p) continue;
    const ship = aisShips.get(mmsi);

    // Multi-tier 3D Real Ship Silhouette Extrusion
    const parts = generateShip3DParts(
      mmsi,
      ship.meta.name,
      ship.flag,
      ship.color,
      p.lon,
      p.lat,
      ship.length,
      ship.width,
      p.heading || p.cog || 0,
      ship.meta.type
    );
    extrusionFeatures.push(...parts);

    // Point for Floating Text Tag
    pointFeatures.push({
      type: 'Feature',
      properties: {
        mmsi: mmsi,
        name: `${ship.flag} ${ship.meta.name}`
      },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] }
    });
  }

  ship3DSource.setData({ type: 'FeatureCollection', features: extrusionFeatures });
  shipPointSource.setData({ type: 'FeatureCollection', features: pointFeatures });

  const now = performance.now();
  const showTrail = document.getElementById('chkShowTrail').checked;

  if (showTrail && (force || (aisDirtyTrail && now - (aisMap._lastTrailTime || 0) > 800))) {
    const trackFeatures = [];
    for (const [mmsi, entry] of aisReceivedMap) {
      if (!aisVisibleSet.has(mmsi)) continue;
      const ship = aisShips.get(mmsi);

      for (const seg of entry.segments) {
        if (seg.length < 2) continue;
        trackFeatures.push({
          type: 'Feature',
          properties: { color: ship.color, mmsi: mmsi },
          geometry: { type: 'LineString', coordinates: seg }
        });
      }
    }
    trackSource.setData({ type: 'FeatureCollection', features: trackFeatures });
    aisMap._lastTrailTime = now;
    aisDirtyTrail = false;
  } else if (!showTrail) {
    trackSource.setData({ type: 'FeatureCollection', features: [] });
    aisDirtyTrail = false;
  }

  renderAisReceiveStatus();
}

function renderAisReceiveStatus() {
  document.getElementById('lblTimeClock').innerText =
    new Date(aisTimeNow).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  document.getElementById('vesselCountBadge').innerText =
    `${aisReceivedMap.size} / ${aisShips.size}`;
  document.getElementById('lblRxOkCount').innerText = `RX: ${aisAcceptedCount}`;
  const faultStatus = document.getElementById('app-ais-fault-status');
  if (faultStatus) {
    const last = aisSourceHolds.at(-1);
    faultStatus.textContent = `SOURCE HOLD: ${aisSourceHolds.length}${last ? ` · ${last.type} row ${last.sourceRow}` : ''}`;
    faultStatus.title =
      'CSV 연속성/속도 추정에 따른 교육용 의심 위치 보류. 실제 AIS/RS-232 오류 계측 아님.';
  }

  if (aisTimeEnd > aisTimeBegin) {
    const frac = (aisTimeNow - aisTimeBegin) / (aisTimeEnd - aisTimeBegin);
    document.getElementById('sliderTimeSeek').value = Math.round(frac * 1000);
    document.getElementById('streamProgressBar').style.width = `${(frac * 100).toFixed(1)}%`;
  }

  updateAisDetailPanel();
  syncAisStreamUi();
}

function populateAisManifest() {
  const box = document.getElementById('vesselListBox');
  const query = document.getElementById('manifestSearchInput').value.toLowerCase().trim();
  box.innerHTML = '';

  for (const ship of aisShips.values()) {
    const name = ship.meta.name || 'UNNAMED';
    const searchStr =
      `${name} ${ship.mmsi} ${ship.meta.type} ${ship.meta.destination}`.toLowerCase();
    if (query && !searchStr.includes(query)) continue;

    const isRx = aisReceivedMap.has(ship.mmsi);
    const item = document.createElement('div');
    item.className = `vessel-item ${aisSelectedMmsi === ship.mmsi ? 'selected' : ''}`;

    item.innerHTML = `
          <div class="vessel-meta-left" onclick="event.stopPropagation()">
            <input type="checkbox" id="chk-ais-${ship.mmsi}" ${aisVisibleSet.has(ship.mmsi) ? 'checked' : ''} onchange="toggleAisVesselVisibility('${ship.mmsi}', this.checked)" />
            <span class="vessel-flag-badge">${ship.flag}</span>
            <span class="vessel-color-dot" style="background:${ship.color};"></span>
            <div>
              <strong>${name}</strong>
              <span class="vessel-route-tag">${ship.meta.type} | 길이 ${ship.length}m</span>
            </div>
          </div>
          <span style="font-size:9px; color:${isRx ? 'var(--accent-green)' : 'var(--text-muted)'};">${isRx ? '수신됨' : '대기'}</span>
        `;

    item.onclick = () => selectAisShip(ship.mmsi);
    box.appendChild(item);
  }
}

function toggleAisVesselVisibility(mmsi, isChecked) {
  if (isChecked) aisVisibleSet.add(mmsi);
  else aisVisibleSet.delete(mmsi);
  aisDirtyTrail = true;
  renderAisState(true);
}

function toggleSelectAllAisVessels(isChecked) {
  aisVisibleSet.clear();
  if (isChecked) {
    for (const m of aisShips.keys()) aisVisibleSet.add(m);
  }
  for (const m of aisShips.keys()) {
    const chk = document.getElementById(`chk-ais-${m}`);
    if (chk) chk.checked = isChecked;
  }
  aisDirtyTrail = true;
  renderAisState(true);
}

function selectAisShip(mmsi) {
  aisSelectedMmsi = mmsi;
  const ship = aisShips.get(mmsi);
  const entry = aisReceivedMap.get(mmsi);

  if (entry && entry.latest && aisMap) {
    const p = entry.latest;
    aisMap.easeTo({
      center: [p.lon, p.lat],
      zoom: Math.max(aisMap.getZoom(), 8.5),
      pitch: currentMapProj === 'globe' ? 58 : currentMapProj === 'ships3d' ? 62 : 0,
      duration: 600
    });

    // Show Interactive 3D Tactical Popup on Map
    if (activeMapPopup) activeMapPopup.remove();
    activeMapPopup = new maplibregl.Popup({
      closeButton: true,
      closeOnClick: false,
      offset: [0, -18]
    })
      .setLngLat([p.lon, p.lat])
      .setHTML(
        `
            <div style="font-family:Consolas,monospace; font-size:10.5px; line-height:1.6;">
              <strong style="color:var(--accent-blue); font-size:12px;">${ship.flag} ${ship.meta.name}</strong><br>
              <span style="color:var(--text-muted);">MMSI:</span> <b>${ship.mmsi}</b> | <span style="color:var(--text-muted);">호출부호:</span> ${ship.meta.callsign}<br>
              <span style="color:var(--text-muted);">선종:</span> <b style="color:var(--accent-amber);">${ship.meta.type}</b> (길이 ${ship.length}m × 너비 ${ship.width}m)<br>
              <span style="color:var(--text-muted);">속력 / 침로:</span> <b>${p.sog.toFixed(1)} kn</b> / ${p.cog.toFixed(1)}°<br>
              <span style="color:var(--text-muted);">목적항:</span> <b style="color:var(--accent-green);">${ship.meta.destination}</b> (ETA: ${ship.meta.eta})<br>
              <span style="color:var(--text-muted);">수신 좌표:</span> ${p.lat.toFixed(5)}°N, ${p.lon.toFixed(5)}°E
            </div>
          `
      )
      .addTo(aisMap);
  }
  populateAisManifest();
  updateAisDetailPanel();
  syncAisStreamUi();
}

function updateAisDetailPanel() {
  const panel = document.getElementById('vesselDetailPanel');
  if (!aisSelectedMmsi || !aisShips.has(aisSelectedMmsi)) {
    panel.innerHTML = `<strong style="color:var(--accent-blue);">선박 상세 제원 (Globe 3D VTS)</strong><br><span style="color:var(--text-muted);">선택된 선박이 없습니다.</span>`;
    return;
  }

  const ship = aisShips.get(aisSelectedMmsi);
  const entry = aisReceivedMap.get(aisSelectedMmsi);
  const p = entry?.latest;

  panel.innerHTML = `
        <strong style="color:#adffdf;">${ship.flag} ${ship.meta.name}</strong><br>
        MMSI: <strong>${ship.mmsi}</strong> | IMO: ${ship.meta.imo} | CallSign: ${ship.meta.callsign}<br>
        • 선종: ${ship.meta.type} (3D 모델 길이 ${ship.length}m × 너비 ${ship.width}m)<br>
        • 수신 상태: <span style="color:${p ? 'var(--accent-green)' : 'var(--accent-amber)'};">${p ? 'ACTIVE (정상 수신 중)' : 'AWAITING (수신 대기)'}</span><br>
        • GPS 위치: ${p ? `${p.lat.toFixed(5)}°N, ${p.lon.toFixed(5)}°E` : '-'}<br>
        • 속력/침로: ${p ? `${p.sog.toFixed(1)} kn / ${p.cog.toFixed(1)}°` : '-'}<br>
        • 목적항: ${ship.meta.destination} (ETA: ${ship.meta.eta})<br>
        • 누적 관측점: ${entry ? entry.points : 0} pts
      `;
}

function filterAisVesselList(query) {
  populateAisManifest();
}

// 받은 선박이 모두 보이도록 지도 범위를 맞춘다.
function fitToAisBounds() {
  if (!isAisLoaded || !aisMap) return;
  const bounds = new maplibregl.LngLatBounds();
  let count = 0;

  for (const ship of aisShips.values()) {
    for (const obs of ship.observations) {
      bounds.extend([obs.lon, obs.lat]);
      count++;
    }
  }

  if (count > 0) {
    aisMap.fitBounds(bounds, {
      padding: 80,
      maxZoom: 6.5, // Kept at curved earth zoom level
      pitch: currentMapProj === 'globe' ? 52 : currentMapProj === 'ships3d' ? 62 : 0,
      duration: 700
    });
  }
}

function toggleAisTrail(checked) {
  aisDirtyTrail = true;
  renderAisState(true);
}

function toggleAisLabel(checked) {
  if (aisMap && aisMap.getLayer('ais-ship-labels')) {
    aisMap.setLayoutProperty('ais-ship-labels', 'visibility', checked ? 'visible' : 'none');
  }
}

// ---------- 4. 재생 조작: 재생·정지·처음으로·이동·속도, 화면 갱신 반복 ----------
function toggleAisPlayPause() {
  // The Radar plays the CSV the RS-232 lab is using; no second file selection.
  const lab = window.appDiagnosis?.replayOf?.('RS-232');
  if (
    !aisStreamPlaying &&
    lab &&
    window.appActiveAisFileName !== lab.filename &&
    window.appAisFromRs232Lab
  ) {
    window.appAisFromRs232Lab().then(r => {
      const subtitle = document.getElementById('ais-view-subtitle');
      if (!r) {
        subtitle.textContent = `RS-232 실습 CSV ${lab.filename}는 AIS 선박 문장($AIS)이 아니어서 레이더에 표시하지 않습니다 · RS-232 실습에서 재생·진단하세요`;
        return;
      }
      window.appLoadHubAIS(r.text, r.name, null);
      subtitle.textContent = `RS-232 실습 CSV ${r.name} · 수용 ${r.accepted.toLocaleString()}문장 · 재요청으로 복구 ${r.resent}문장 · 복구 실패 ${r.failed}`;
      toggleAisPlayPause();
    });
    return;
  }
  // Say on the Radar itself why it cannot play (the terminal log is on the RS-232 tab).
  if (!isAisLoaded) {
    document.getElementById('ais-view-subtitle').textContent =
      'Data Hub에서 RS-232 CSV를 고르고 RS-232 실습을 연 뒤 ▶을 누르세요.';
    return;
  }

  if (!isCableConnected) {
    // The person connects the harness here with one click; it is never connected automatically.
    const subtitle = document.getElementById('ais-view-subtitle');
    subtitle.textContent = 'RS-232 하네스가 연결되지 않았습니다 ';
    const connect = document.createElement('button');
    connect.type = 'button';
    connect.className = 'radar-harness-connect';
    connect.textContent = 'RS-232 하네스 연결';
    connect.onclick = () => {
      if (!window.appHarness?.connected('RS-232')) window.appHarness?.toggle('RS-232');
      subtitle.textContent = 'RS-232 하네스 연결됨 (가상) · ▶을 누르면 재생합니다.';
    };
    subtitle.append(connect);
    addTerminalLog('STREAM ERROR', '가상 링크 OPEN · 상단 하네스를 연결한 후 재생하세요.', 'fail');
    return;
  }

  if (aisTimeNow >= aisTimeEnd) resetAisStream();

  aisStreamPlaying = !aisStreamPlaying;
  aisLastFrameTime = performance.now();

  const btn1 = document.getElementById('btnStreamPlayPause');
  const btn2 = document.getElementById('btnRadarPlaySym');

  btn1.innerText = aisStreamPlaying ? '⏸ 일시정지' : '▶ 재생';
  btn1.style.background = aisStreamPlaying ? '#e65100' : '#0077b6';
  btn2.innerText = aisStreamPlaying ? '⏸' : '▶';
  btn2.classList.toggle('playing', aisStreamPlaying);
  syncAisStreamUi();
}

function stopAisStream() {
  aisStreamPlaying = false;
  const btn1 = document.getElementById('btnStreamPlayPause');
  const btn2 = document.getElementById('btnRadarPlaySym');
  btn1.innerText = '▶ 재생';
  btn1.style.background = '#0077b6';
  btn2.innerText = '▶';
  btn2.classList.remove('playing');
  syncAisStreamUi();
}

function resetAisStream() {
  stopAisStream();
  if (activeMapPopup) activeMapPopup.remove();
  aisReceivedMap.clear();
  aisSourceHolds = [];
  aisNextPacketIdx = 0;
  aisAcceptedCount = 0;
  aisTimeNow = aisTimeBegin;
  aisDirtyTrail = true;

  processDueAisPackets();
  renderAisState(true);
  populateAisManifest();
  addTerminalLog('AIS RESET', '수신 상태 및 항적이 시작 시점으로 초기화되었습니다.', 'sys');
}

function handleAisSeek(val) {
  if (!isAisLoaded) return;
  stopAisStream();
  if (activeMapPopup) activeMapPopup.remove();

  const frac = parseFloat(val) / 1000.0;
  const targetTime = aisTimeBegin + (aisTimeEnd - aisTimeBegin) * frac;

  aisReceivedMap.clear();
  aisNextPacketIdx = 0;
  aisAcceptedCount = 0;
  aisTimeNow = targetTime;
  aisDirtyTrail = true;

  processDueAisPackets();
  renderAisState(true);
  populateAisManifest();
}

function updateAisSpeed() {
  aisSpeedMultiplier = Number(document.getElementById('streamSpeedSelect').value) || 0.05;
  syncAisStreamUi();
}

function aisMainLoop(now) {
  requestAnimationFrame(aisMainLoop);

  if (!isAisLoaded || !aisStreamPlaying) {
    aisLastFrameTime = now;
    return;
  }

  const dt = Math.min(250, now - (aisLastFrameTime || now));
  aisLastFrameTime = now;

  aisTimeNow = Math.min(aisTimeEnd, aisTimeNow + dt * aisSpeedMultiplier);
  processDueAisPackets();
  paintAisLinkObserver();

  if (now - aisLastMapRender >= 200) {
    renderAisState();
    aisLastMapRender = now;
  }

  if (aisTimeNow >= aisTimeEnd) {
    stopAisStream();
    renderAisState(true);
    populateAisManifest();
  }
}

requestAnimationFrame(aisMainLoop);
