// External traffic is informational only. It never writes the primary RX store.
export function classifyLiveResponse(code, body) {
  if (code === 401 || code === 403)
    return { status: 'NOT CONNECTED · AUTH REQUIRED', aircraft: [] };
  if (code === 429) return { status: 'NOT CONNECTED · RATE LIMITED', aircraft: [] };
  // Static hosting (GitHub Pages) has no /api proxy and OpenSky blocks direct browser calls (CORS): LIVE needs the local server.
  if (code === 404)
    return {
      status: 'NOT AVAILABLE · LIVE는 로컬 서버(START.cmd) 실행 전용 · 녹화 데모를 사용하세요',
      aircraft: []
    };
  if (code !== 200) return { status: `NOT CONNECTED · HTTP ${code}`, aircraft: [] };
  if (!body || !Number.isFinite(body.time) || (!Array.isArray(body.states) && body.states !== null))
    return { status: 'NOT CONNECTED · INVALID RESPONSE', aircraft: [] };
  const aircraft = (body.states || [])
    .filter(
      s =>
        Array.isArray(s) &&
        Number.isFinite(s[5]) &&
        Number.isFinite(s[6]) &&
        Math.abs(s[5]) <= 180 &&
        Math.abs(s[6]) <= 90
    )
    .map(s => ({
      icao: s[0],
      callsign: String(s[1] || s[0]).trim(),
      lon: s[5],
      lat: s[6],
      heading: s[10],
      altitude: s[7]
    }));
  return { status: `CONNECTED · ${aircraft.length} AIRCRAFT`, aircraft, time: body.time };
}
export function initLiveOverlay() {
  const host =
    document.getElementById('ui-live-controls') || document.querySelector('.ui-flight-workspace');
  if (!host) return;
  const box = document.createElement('details');
  box.className = 'ui-panel';
  box.id = 'live-api-panel';
  box.innerHTML =
    '<summary>LIVE API / DEMO CSV · External traffic overlay</summary><div class="ui-actions"><label>Mode <select id="live-mode"><option value="DEMO">DEMO CSV · Primary RX replay</option><option value="LIVE">LIVE API · external overlay</option><option value="RECORDED">RECORDED OpenSky · 녹화 데모</option></select></label><button id="live-fetch">Connect OpenSky (Canberra area)</button><button id="live-recorded">녹화 데모 재생</button><b id="live-status">NOT CONNECTED · DEMO CSV</b></div><div class="ui-muted">Primary telemetry always comes from UART/CAN RX. OpenSky: -36…-34 latitude / 148…150 longitude · no key bundled · credentials may be required · rate limits apply. Network failure and zero aircraft are distinct. LIVE는 로컬 서버 실행 시에만 동작하고, 공개 웹에서는 녹화된 OpenSky 스냅샷으로 같은 오버레이를 보여 줍니다. <a href="https://opensky-network.org/about/terms-of-use" target="_blank" rel="noreferrer">Usage terms</a></div><div id="live-traffic" class="ui-readout"></div>';
  host.append(box);
  const status = box.querySelector('#live-status'),
    traffic = box.querySelector('#live-traffic'),
    button = box.querySelector('#live-fetch'),
    mode = box.querySelector('#live-mode');
  let replayTimer = null;
  const stopReplay = () => {
    clearInterval(replayTimer);
    replayTimer = null;
  };
  const show = (result, body) => {
    traffic.textContent =
      result.aircraft
        .map(a => `${a.callsign} · ${a.lat.toFixed(5)}, ${a.lon.toFixed(5)}`)
        .join('\n') ||
      body?.error ||
      'No external aircraft displayed';
    document.dispatchEvent(new CustomEvent('app-live-overlay', { detail: result.aircraft }));
  };
  mode.onchange = () => {
    stopReplay();
    traffic.replaceChildren();
    status.textContent =
      mode.value === 'LIVE'
        ? 'NOT CONNECTED · Click Connect'
        : mode.value === 'RECORDED'
          ? 'RECORDED · 녹화 데모 재생을 누르세요'
          : 'NOT CONNECTED · DEMO CSV';
    document.dispatchEvent(new CustomEvent('app-live-overlay', { detail: [] }));
  };
  button.onclick = async () => {
    stopReplay();
    mode.value = 'LIVE';
    button.disabled = true;
    status.textContent = 'CONNECTING · OpenSky';
    traffic.replaceChildren();
    try {
      const r = await fetch('./api/live-aircraft', { signal: AbortSignal.timeout(15000) });
      const body = await r.json().catch(() => null);
      const result = classifyLiveResponse(r.status, body);
      status.textContent = result.status;
      show(result, body);
    } catch (e) {
      status.textContent = 'NOT CONNECTED · NETWORK / TIMEOUT';
      traffic.textContent = e.message;
      document.dispatchEvent(new CustomEvent('app-live-overlay', { detail: [] }));
    } finally {
      button.disabled = false;
    }
  };
  // Recorded OpenSky snapshots: same parser and overlay as LIVE, always labelled RECORDED with the capture time.
  box.querySelector('#live-recorded').onclick = async () => {
    stopReplay();
    mode.value = 'RECORDED';
    status.textContent = 'LOADING · RECORDED OpenSky';
    try {
      const r = await fetch('./flight-gateway/data/opensky-recorded-canberra.json');
      if (!r.ok) throw Error('HTTP ' + r.status);
      const rec = await r.json();
      let i = 0;
      traffic.title = rec.attribution;
      const step = () => {
        const n = i++ % rec.frames.length,
          frame = rec.frames[n],
          result = classifyLiveResponse(200, frame);
        status.textContent = `RECORDED · ${new Date(frame.time * 1000).toISOString().slice(0, 19)}Z · ${result.aircraft.length} AIRCRAFT · 실시간 아님 · ${n + 1}/${rec.frames.length}`;
        show(result);
      };
      step();
      replayTimer = setInterval(
        () => (mode.value === 'RECORDED' && box.isConnected ? step() : stopReplay()),
        5000
      );
    } catch (e) {
      status.textContent = 'NOT CONNECTED · RECORDED 데모 불러오기 실패';
      traffic.textContent = e.message;
    }
  };
}
