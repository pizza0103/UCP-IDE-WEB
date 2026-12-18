// Flight GCS: single-screen glass flight deck, receiver evidence only.
// No interpolation, smoothing or synthetic vehicle telemetry.
// Incoming CSV values are NEVER read here: only VALID/STALE decoded RX snapshots.
const esc = value =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const number = (v, n = 1) => (Number.isFinite(v) ? Number(v).toFixed(n) : '—');
const normalize = n => ((n % 360) + 360) % 360;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export function flightGcsQuality(q) {
  return ['VALID', 'STALE', 'INVALID'].includes(q?.validity) ? q.validity : 'NO DATA';
}
function pick(q, key) {
  return ['VALID', 'STALE'].includes(q?.validity) && Number.isFinite(q?.signal?.[key])
    ? q.signal[key]
    : null;
}
function state(q) {
  const status = q?.historical && q?.validity === 'VALID' ? 'HISTORY' : flightGcsQuality(q);
  const age = Number.isFinite(q?.ageSeconds) ? ` · ${number(q.ageSeconds, 2)}s` : '';
  return `<span class="gcs-state-box" data-state="${esc(status)}">${esc(status)}${age}</span>`;
}
// All number readouts are formatted directly from validated receiver snapshots.
// Instruments are visual controls, not simulated sensors or post-processed data.
function metric(q, key, label, unit = '', n = 1, accent = '') {
  const value = pick(q, key),
    raw = value === null ? '—' : number(value, n);
  return `<div class="gcs-cell" data-emphasis="${accent === 'primary' ? 'primary' : 'normal'}" data-signal="${esc(key)}"><span class="gcs-cell-label">${esc(label)}</span><span class="gcs-cell-value">${raw}<small>${value === null ? '' : esc(unit)}</small></span></div>`;
}
function group(title, statusText, body, meta = '') {
  return `<section class="gcs-group g5-instrument" aria-label="${esc(title)}"><header><span>${esc(title)}</span><span class="g5-instrument-state">${statusText}</span></header><div class="g5-instrument-body">${body}</div>${meta ? `<footer class="g5-instrument-note">${esc(meta)}</footer>` : ''}</section>`;
}
function meter(q, key, label) {
  const v = pick(q, key);
  const valid = v !== null && v >= 0 && v <= 100;
  const value = valid ? clamp(v, 0, 100) : 0;
  return `<div class="g5-meter" role="img" aria-label="${esc(label)}: ${valid ? number(v, 0) + ' percent' : 'no received data'}"><span class="g5-meter-fill" style="width:${number(value, 2)}%"></span></div>`;
}
function compass(att) {
  const hdg = pick(att, 'HEADING');
  const valid = hdg !== null;
  // The cardinals rotate relative to a fixed aircraft symbol, matching received heading.
  const direction = valid ? number(-normalize(hdg), 2) : 0;
  return `<svg class="g5-compass" viewBox="0 0 140 140" role="img" aria-label="${valid ? `Heading ${number(normalize(hdg), 1)} degrees` : 'Heading unavailable'}"><circle cx="70" cy="70" r="63" fill="#071622" stroke="#3b6678" stroke-width="1.5"/><circle cx="70" cy="70" r="51" fill="none" stroke="#253e51" stroke-width="1"/><g transform="rotate(${direction} 70 70)" fill="#b9d2e1" font-size="11" font-family="Segoe UI,Arial,sans-serif" text-anchor="middle"><text x="70" y="25">N</text><text x="115" y="74">E</text><text x="70" y="120">S</text><text x="25" y="74">W</text>${Array.from(
    { length: 36 },
    (_, i) => {
      const a = (i * 10 * Math.PI) / 180,
        x1 = 70 + 53 * Math.sin(a),
        y1 = 70 - 53 * Math.cos(a),
        r = i % 3 === 0 ? 59 : 56,
        x2 = 70 + r * Math.sin(a),
        y2 = 70 - r * Math.cos(a);
      return `<line x1="${number(x1, 1)}" y1="${number(y1, 1)}" x2="${number(x2, 1)}" y2="${number(y2, 1)}" stroke="${i % 3 === 0 ? '#bce3f0' : '#618599'}" stroke-width="1"/>`;
    }
  ).join(
    ''
  )}</g><path d="M70 44 L74 64 L93 76 L92 82 L74 75 L74 90 L83 97 L83 102 L70 98 L57 102 L57 97 L66 90 L66 75 L48 82 L47 76 L66 64 Z" fill="${valid ? '#e6f5fb' : '#6c7e8a'}" stroke="#081724" stroke-width="1.8"/><path d="M70 5l-5 8h10z" fill="#55dcc1"/></svg>`;
}
function pitchLadder() {
  // Static geometry of a pitch ladder, not telemetry. Each 10 degrees = 46px.
  let out = '';
  for (let p = -90; p <= 90; p += 5) {
    if (p === 0) continue;
    const y = -p * 4.6,
      major = p % 10 === 0,
      span = major ? 64 : 31;
    out += `<g transform="translate(0 ${y})"><line x1="${-span}" y1="0" x2="${span}" y2="0" stroke="#f1f5fa" stroke-width="${major ? 2 : 1.3}" ${major ? '' : 'opacity=".72"'}/>${major ? `<text x="${-span - 11}" y="5" text-anchor="end">${Math.abs(p)}</text><text x="${span + 11}" y="5">${Math.abs(p)}</text>` : ''}</g>`;
  }
  return out;
}
function tapeTicks(center, spacing, step, n, formatter) {
  if (center === null) return '';
  const nearest = Math.round(center / step) * step;
  const ticks = [];
  for (let k = -5; k <= 5; k++) {
    const v = nearest + k * step,
      y = 250 - (v - center) * spacing;
    if (v < 0 || y < 14 || y > 477) continue;
    ticks.push(
      `<g><line x1="0" y1="${number(y, 2)}" x2="12" y2="${number(y, 2)}" stroke="#86a2b9" stroke-width="1.2"/><text x="18" y="${number(y + 4, 2)}">${formatter(v)}</text></g>`
    );
  }
  return ticks.join('');
}
function headingTicks(heading) {
  if (heading === null) return '';
  const out = [];
  for (let deg = -60; deg <= 60; deg += 15) {
    const displayed = normalize(Math.round(heading / 15) * 15 + deg),
      offset = (Math.round(heading / 15) * 15 + deg - heading) * 4.2,
      x = 500 + offset;
    if (x < 315 || x > 685) continue;
    const label =
      displayed === 0
        ? 'N'
        : displayed === 90
          ? 'E'
          : displayed === 180
            ? 'S'
            : displayed === 270
              ? 'W'
              : String(displayed).padStart(3, '0');
    out.push(
      `<g><line x1="${number(x, 1)}" y1="504" x2="${number(x, 1)}" y2="518" stroke="#8cabc1"/><text x="${number(x, 1)}" y="539" text-anchor="middle">${label}</text></g>`
    );
  }
  return out.join('');
}
function pfd({ att, air, alt, source }) {
  const roll = pick(att, 'ROLL'),
    pitch = pick(att, 'PITCH'),
    heading = pick(att, 'HEADING');
  const ground = pick(air, 'GROUNDSPEED'),
    vs = pick(air, 'CLIMB'),
    height = pick(alt, 'ALT_MSL');
  const attitudeOK = roll !== null && pitch !== null;
  const headingText = heading === null ? 'HDG —' : `HDG ${number(normalize(heading), 1)}°`;
  const rollDegree = attitudeOK ? clamp(roll, -180, 180) : 0;
  // Display geometry only; pitch input remains unmodified.
  const pitchPixels = attitudeOK ? clamp(pitch, -90, 90) * 4.6 : 0;
  const speedTicks = tapeTicks(ground, 82, 1, 2, v => number(v, 0));
  const altTicks = tapeTicks(height, 32, 5, 2, v => number(v, 0));
  const bankArc = Array.from({ length: 25 }, (_, i) => -60 + i * 5)
    .map(a => {
      const r = (a * Math.PI) / 180;
      return `${number(500 + Math.sin(r) * 153, 1)},${number(233 - Math.cos(r) * 153, 1)}`;
    })
    .join(' ');
  const banks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]
    .map(a => {
      const radians = (a * Math.PI) / 180,
        x = 500 + Math.sin(radians) * 153,
        y = 233 - Math.cos(radians) * 153;
      const r2 = 153 - (a % 30 === 0 ? 13 : 8),
        x2 = 500 + Math.sin(radians) * r2,
        y2 = 233 - Math.cos(radians) * r2;
      return `<line x1="${number(x, 1)}" y1="${number(y, 1)}" x2="${number(x2, 1)}" y2="${number(y2, 1)}" stroke="#eff6fb" stroke-width="2"/>`;
    })
    .join('');
  const sourceShort = esc(source);
  const aria = `${attitudeOK ? `roll ${number(roll, 1)} pitch ${number(pitch, 1)}` : 'ATTITUDE NO DATA'}, ${headingText}`;
  return `<section class="g2-pfd g2-card gcs-pfd" aria-label="Primary Flight Display">
    <div class="gcs-panel-title"><div><strong>PRIMARY FLIGHT DISPLAY</strong><span>VERIFIED RECEIVER · FLIGHT DECK</span></div>${state(att)}</div>
    <div class="gcs-pfd-svg-wrap"><svg class="gcs-pfd-svg" role="img" aria-label="${esc(aria)}" viewBox="0 0 1000 575" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <clipPath id="gcs-horizon-mask"><rect x="235" y="30" width="530" height="449"/></clipPath>
        <clipPath id="gcs-hdg-mask"><rect x="315" y="501" width="370" height="48"/></clipPath>
      </defs>
      <rect x="0" y="0" width="1000" height="575" rx="4" fill="#07111c"/>
      <rect x="234" y="29" width="532" height="451" fill="#0a1825" stroke="#496279" stroke-width="1.5"/>
      <g clip-path="url(#gcs-horizon-mask)">
       <g style="transform:rotate(${number(-rollDegree, 2)}deg);transform-origin:500px 250px">
        <g transform="translate(500 ${number(250 + pitchPixels, 2)})">
         <rect x="-1000" y="-1200" width="2000" height="1200" fill="#30678d"/>
         <rect x="-1000" y="0" width="2000" height="1200" fill="#75604e"/>
         <line x1="-1000" x2="1000" y1="0" y2="0" stroke="#f1f4f4" stroke-width="4"/>
         <g font-family="'Consolas',monospace" font-size="14" font-weight="600" fill="#f5f8fc">${pitchLadder()}</g>
        </g>
       </g>
      </g>
      <polyline points="${bankArc}" fill="none" stroke="#dbeaf3" stroke-opacity=".8" stroke-width="1.5"/>
      <g stroke="#e8f1f8" fill="none">${banks}</g>
      <path d="M500 68 L490 83 L510 83 Z" fill="#f2cd72" stroke="#162a3a" stroke-width="2"/>
      <g stroke="#f2ce6b" stroke-width="4" fill="none"><path d="M371 248h81l28 14h10"/><path d="M629 248h-81l-28 14h-10"/><circle cx="500" cy="253" r="7" fill="#f2ce6b" stroke="#24303a" stroke-width="2"/></g>
      <rect x="9" y="30" width="214" height="449" fill="#0d1926" stroke="#31485e"/>
      <rect x="777" y="30" width="214" height="449" fill="#0d1926" stroke="#31485e"/>
      <g transform="translate(35 0)" font-family="'Consolas',monospace" fill="#a0b8c9" font-size="15">${speedTicks}</g>
      <g transform="translate(799 0)" font-family="'Consolas',monospace" fill="#a0b8c9" font-size="15">${altTicks}</g>
      <g fill="#b0c6d8" font-family="'Consolas',monospace" font-size="13" letter-spacing="1.2"><text x="18" y="56">GROUND SPEED</text><text x="784" y="56">MSL ALTITUDE</text><text x="500" y="18" text-anchor="middle" font-size="13">ATTITUDE REFERENCE</text></g>
      <path d="M12 218h185l25 31-25 31H12Z" fill="#020811" stroke="#a5d7ef" stroke-width="2"/>
      <path d="M988 218H803l-25 31 25 31h185Z" fill="#020811" stroke="#a5d7ef" stroke-width="2"/>
      <g fill="#f8fbff" font-family="'Consolas',monospace" font-size="34" font-weight="700">
       <text x="112" y="261" text-anchor="middle">${number(ground, 2)}</text><text x="890" y="261" text-anchor="middle">${number(height, 2)}</text>
      </g>
      <g font-size="13" font-family="'Consolas',monospace" fill="#a4c1d1"><text x="112" y="296" text-anchor="middle">m/s · GS</text><text x="890" y="296" text-anchor="middle">m · MSL</text></g>
      <g font-family="'Consolas',monospace" fill="#d3e6f0" font-size="14"><text x="31" y="442">VS ${number(vs, 2)} m/s</text><text x="789" y="442">REL ${number(pick(alt, 'ALT_REL'), 1)} m</text></g>
      <rect x="315" y="501" width="370" height="48" fill="#0c1e2e" stroke="#314c62"/>
      <g clip-path="url(#gcs-hdg-mask)" font-family="'Consolas',monospace" font-size="15" fill="#b4ccd8">${headingTicks(heading)}</g>
      <path d="M500 499l-8 -14h16z" fill="#f2cf74"/>
      <rect x="427" y="528" width="146" height="39" rx="2" fill="#020912" stroke="#d6b965"/>
      <text x="500" y="554" text-anchor="middle" font-family="'Consolas',monospace" font-size="21" font-weight="700" fill="#f6f8fb">${headingText}</text>
      <g font-family="'Consolas',monospace" font-size="15" fill="#d9eaf2"><text x="18" y="540">ROLL ${number(roll, 1)}°</text><text x="982" y="540" text-anchor="end">PITCH ${number(pitch, 1)}°</text></g>
      ${!attitudeOK ? '<rect x="235" y="30" width="530" height="449" fill="#060d17" opacity=".88"/><text x="500" y="253" text-anchor="middle" fill="#e9a68c" font-family="Consolas,monospace" font-size="24">ATTITUDE NO DATA</text>' : ''}
    </svg></div>
    <footer class="gcs-pfd-footer"><span>${esc(headingText)}</span><span>ROLL <b>${number(roll, 1)}°</b></span><span>PITCH <b>${number(pitch, 1)}°</b></span><span>${sourceShort}</span></footer>
  </section>`;
}
export function flightGcsSide({ att, air, alt, pos, power, source = 'CAN RX' }) {
  const hasPosition = pick(pos, 'LAT') !== null && pick(pos, 'LON') !== null;
  const attitude = group(
    'ATTITUDE / HEADING',
    state(att),
    `<div class="g5-attitude-layout">${compass(att)}<div class="g5-reading-list">${metric(att, 'ROLL', 'ROLL', '°', 1)}${metric(att, 'PITCH', 'PITCH', '°', 1)}${metric(att, 'YAW', 'YAW', '°', 1)}${metric(att, 'HEADING', 'HEADING', '°', 1, 'primary')}</div></div>`,
    '0x010 · RECEIVED ATTITUDE'
  );
  const movement = group(
    'AIR / MOTION',
    state(air),
    `<div class="g5-reading-list">${metric(air, 'AIRSPEED', 'AIR SPEED*', 'm/s', 2)}${metric(air, 'GROUNDSPEED', 'GROUND SPD', 'm/s', 2, 'primary')}${metric(air, 'CLIMB', 'VERTICAL SPD', 'm/s', 2)}${metric(air, 'THROTTLE', 'THROTTLE', '%', 0)}${meter(air, 'THROTTLE', 'Throttle')}${metric(air, 'GPS_FIX', 'GPS FIX', '', 0)}</div>`,
    '0x020 · PROXY AIRSPEED · NO PITOT'
  );
  const navigation = group(
    'NAVIGATION / GNSS',
    `<span>ALT ${state(alt)}</span><span>POS ${state(pos)}</span>`,
    `<div class="g5-navigation-layout"><div class="g5-reading-list">${metric(alt, 'ALT_MSL', 'MSL ALT', 'm', 2, 'primary')}${metric(alt, 'ALT_REL', 'REL / HOME', 'm', 2)}</div><div class="g5-reading-list g5-coordinates">${metric(pos, 'LAT', 'LATITUDE', '°', 7)}${metric(pos, 'LON', 'LONGITUDE', '°', 7)}</div></div>`,
    '0x030 + 0x040 · RELATIVE IS NOT AGL'
  );
  const powerGroup = group(
    'POWER / RECEIVER',
    state(power),
    `<div class="g5-reading-list">${metric(power, 'BATT_V', 'VOLTAGE', 'V', 2)}${metric(power, 'BATT_A', 'CURRENT', 'A', 2)}${metric(power, 'BATT_PCT', 'REMAINING', '%', 0, 'primary')}${meter(power, 'BATT_PCT', 'Battery remaining')}${metric(power, 'GPS_SATS', 'SATELLITES', '', 0)}</div>`,
    '0x050 · RECORDED DATA · NOT PHYSICAL LIVE'
  );
  return `${pfd({ att, air, alt, source })}<div class="gcs-readouts g5-system-ribbon" aria-label="All 17 decoded flight signals"><div class="gcs-readout-head"><strong>SYSTEM TELEMETRY <small> / RECEIVER VERIFIED</small></strong><span>${hasPosition ? 'TRACK AVAILABLE' : 'NO VALID POSITION'} · 17 RX SIGNALS · — = NO DATA</span></div><div class="gcs-groups">${attitude}${movement}${navigation}${powerGroup}</div><div class="gcs-disclaimer">* AIR SPEED COPIED FROM GROUND SPEED IN THIS RECORDING (NO PITOT). DATA = DECODED RECEIVER RX ONLY · CSV REPLAY IS NOT A LIVE AIRCRAFT.</div></div>`;
}
export function flightGcsFrame({ source, session, route }) {
  return `<div class="ui-shell ui-flight-workspace g2-shell gcs-shell">
  <header class="gcs-header"><div class="gcs-brand"><span class="gcs-brand-mark">F</span><div><strong>FLIGHT DECK</strong><small>RECEIVER-VERIFIED GROUND CONTROL</small></div></div><div class="gcs-header-right"><span id="ui-flight-session" class="gcs-session">${esc(session || 'NO SESSION')} · ${esc(route || '')}</span></div></header>
  <div class="gcs-status-line" aria-live="polite"><span id="gcs-transport-mode" class="gcs-recorded">VIRTUAL RECEIVER</span><span id="ui-flight-source">NO VALID RECEIVER DATA</span><span id="gcs-replay-position">ROW — / — · T —</span><span class="gcs-disclaimer-label">NOT LIVE AVIONICS</span></div>
  <nav class="g9-replay-deck" aria-label="Flight CSV source replay timeline">
    <div class="g9-transport-buttons"><button type="button" id="g9-play" title="Resume actual receiver replay">▶ PLAY</button><button type="button" id="g9-pause" title="Pause source replay">Ⅱ PAUSE</button><button type="button" id="g9-step" title="Process one source row">+1 ROW</button></div>
    <span id="g9-progress-label" class="g9-progress-label">NO REPLAY SESSION</span>
    <input id="g9-seek" type="range" min="0" max="0" step="1" value="0" disabled aria-label="Seek to source CSV row; commits on release"/>
    <span id="g9-time" class="g9-replay-time">— / —</span>
    <label for="g9-speed" class="g9-rate-label">RATE</label><select id="g9-speed" aria-label="Flight replay speed"><option value="0.01">0.01×</option><option value="0.05">0.05×</option><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="5">5×</option></select>
    <button id="g9-restart" type="button" title="Return source replay to initial CSV row">↺ RESET</button>
  </nav>
  <div id="ui-live-controls"></div>
  <button id="ui-flight-uart-step" hidden>UART step</button><button id="ui-flight-uart-play" hidden>UART play</button><button id="ui-flight-uart-convert" hidden>Gateway</button>
  <main id="ui-flight-content" class="g2-content gcs-content"></main>
  <!-- g2-inspect-open was intentionally retired: no modal, all 17 signals inline. -->
 </div>`;
}
export function flightGcsBasic(source) {
  return `<div class="g2-layout gcs-layout"><div class="ui-gcs-right g2-side gcs-side"></div><section class="g2-map gcs-map" aria-label="Navigation and aircraft track"><div class="gcs-panel-title"><div><strong>POSITION / TRACK</strong><span>${esc(source)} · VERIFIED GNSS</span></div><span class="gcs-small-status">2D MAP</span></div><div id="ui-flight-map" class="ui-flight-map"></div><div class="gcs-map-footer"><span>OBSERVED POSITION ONLY</span><span>MAP · OSM</span></div></section></div>`;
}
