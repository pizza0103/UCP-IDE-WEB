// Mission Console screen (inside an iframe): replays MIL-STD-1553B records and shows equipment state.
import {
  RT_DEVICE,
  SCENARIOS,
  DATASETS,
  bits16,
  hex16,
  parseFlight,
  parseIsot,
  parseIsotEvent,
  demoEvent,
  eventVerdict,
  manchesterLevels
} from './core.mjs';
import { createCsvReplaySession } from '../flight-gateway/ui/csv-diagnostics.js';
import { createSafetyTracker } from './fdir-policy.mjs';
import { drawJet } from './jet3d.mjs';
if (window.top !== window) document.documentElement.classList.add('embedded');
const $ = id => document.getElementById(id);
const state = {
  source: 'TRAINING',
  scenario: 'NORMAL',
  dataset: 'benign',
  records: [],
  flight: [],
  running: false,
  rate: 1,
  tick: 0,
  clock: 0,
  last: 0,
  items: [],
  current: null,
  position: 0,
  counter: 0,
  selectedRt: 1,
  loadError: null,
  diagnosticSession: null,
  safetyTracker: createSafetyTracker(),
  sourceName: '',
  actualFrame: {
    roll_deg: 0,
    pitch_deg: 0,
    heading_deg: 0,
    airspeed_mps: 0,
    groundspeed_mps: 0,
    alt_msl_m: 0
  }
};
const deviceButtons = [...document.querySelectorAll('.rt-device')],
  nodes = [...document.querySelectorAll('.rt-node')];
const isCsvMode = () => state.source === 'ISOT' || state.source === 'EDUCATIONAL_CSV';
const canvas = $('attitudeCanvas');
const ctx = canvas.getContext('2d');
const jet = $('jetCanvas'),
  jetCtx = jet.getContext('2d');
function drawJetView() {
  const b = jet.getBoundingClientRect(),
    dpr = Math.min(devicePixelRatio || 1, 2),
    W = Math.max(10, b.width),
    H = Math.max(10, b.height);
  if (jet.width !== Math.round(W * dpr) || jet.height !== Math.round(H * dpr)) {
    jet.width = Math.round(W * dpr);
    jet.height = Math.round(H * dpr);
  }
  jetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  jetCtx.clearRect(0, 0, W, H);
  const f = state.actualFrame || {};
  drawJet(jetCtx, W, H, {
    roll: Number(f.roll_deg) || 0,
    pitch: Number(f.pitch_deg) || 0,
    glow: clamp((Number(f.throttle_pct) || 40) / 100, 0, 1)
  });
}
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const fmt = (v, d = 1) => (Number.isFinite(Number(v)) ? Number(v).toFixed(d) : '—');
function setText(id, v) {
  $(id).textContent = String(v);
}
function setRunning(v) {
  state.running = Boolean(v);
  $('playBtn').textContent = state.running ? 'Ⅱ PAUSE' : '▶ PLAY';
  $('playBtn').classList.toggle('running', state.running);
}
function frameAt(i) {
  return state.flight.length
    ? state.flight[((i % state.flight.length) + state.flight.length) % state.flight.length]
    : state.actualFrame;
}
function drawInstruments(t) {
  const bounds = canvas.getBoundingClientRect();
  const W = Math.max(10, bounds.width),
    H = Math.max(10, bounds.height),
    dpr = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const frame = state.actualFrame;
  const roll = Number(frame.roll_deg) || 0,
    pitch = Number(frame.pitch_deg) || 0;
  const corrupt = state.source === 'TRAINING' && state.scenario === 'IRU_CONTENT';
  const rr = roll + (corrupt ? 22 * Math.sin(t / 530) : 0),
    pp = pitch + (corrupt ? 9 * Math.cos(t / 540) : 0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((-rr * Math.PI) / 180);
  const top = -H * 4 + (pp * H) / 30;
  const sky = ctx.createLinearGradient(0, -H * 3, 0, H);
  sky.addColorStop(0, '#173c59');
  sky.addColorStop(0.77, '#5689a0');
  sky.addColorStop(1, '#aecac1');
  ctx.fillStyle = sky;
  ctx.fillRect(-W * 3, top, W * 6, H * 4 - top);
  const ground = ctx.createLinearGradient(0, 0, 0, H * 4);
  ground.addColorStop(0, '#8a7260');
  ground.addColorStop(0.22, '#4f433c');
  ground.addColorStop(1, '#1b2627');
  ctx.fillStyle = ground;
  ctx.fillRect(-W * 3, (pp * H) / 30, W * 6, H * 4);
  ctx.strokeStyle = 'rgba(239,255,247,.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-W * 3, (pp * H) / 30);
  ctx.lineTo(W * 3, (pp * H) / 30);
  ctx.stroke();
  for (let angle = -60; angle <= 60; angle += 5) {
    if (angle === 0) continue;
    const y = (pp * H) / 30 - (angle * H) / 30;
    if (Math.abs(y) > H * 1.1) continue;
    const major = angle % 10 === 0,
      w = major ? W * 0.18 : W * 0.085;
    ctx.lineWidth = major ? 1.4 : 0.85;
    ctx.strokeStyle = angle > 0 ? 'rgba(235,255,249,.75)' : 'rgba(236,252,250,.65)';
    ctx.beginPath();
    ctx.moveTo(-w / 2, y);
    ctx.lineTo(w / 2, y);
    ctx.stroke();
    if (major) {
      ctx.fillStyle = '#d2f0e8';
      ctx.font = '10px Consolas';
      ctx.textAlign = 'left';
      ctx.fillText(String(Math.abs(angle)), w / 2 + 6, y + 3);
      ctx.textAlign = 'right';
      ctx.fillText(String(Math.abs(angle)), -w / 2 - 6, y + 3);
    }
  }
  ctx.restore();
  const grid = 'rgba(117,215,199,.14)';
  ctx.strokeStyle = grid;
  ctx.lineWidth = 0.6;
  for (let x = 0; x < W; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y < H; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  const c = W / 2,
    cy = H / 2;
  ctx.strokeStyle = '#d4f8da';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(c - 64, cy);
  ctx.lineTo(c - 27, cy);
  ctx.lineTo(c - 16, cy + 11);
  ctx.lineTo(c - 9, cy + 11);
  ctx.moveTo(c + 9, cy + 11);
  ctx.lineTo(c + 16, cy + 11);
  ctx.lineTo(c + 27, cy);
  ctx.lineTo(c + 64, cy);
  ctx.moveTo(c, cy - 7);
  ctx.lineTo(c, cy + 8);
  ctx.stroke();
  ctx.fillStyle = '#bcf3d7';
  ctx.fillRect(c - 3, cy - 3, 6, 6);
  // Primary reference markers and digital tapes are presentation-only, NOT certified instrumentation.
  ctx.strokeStyle = 'rgba(223,251,240,.7)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(c, cy, H * 0.43, Math.PI * 1.13, Math.PI * 1.87);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(c, cy - H * 0.46);
  ctx.lineTo(c - 7, cy - H * 0.5);
  ctx.lineTo(c + 7, cy - H * 0.5);
  ctx.closePath();
  ctx.fillStyle = '#d5f8da';
  ctx.fill();
  const tapeW = Math.max(41, W * 0.13);
  ctx.fillStyle = 'rgba(5,16,24,.73)';
  ctx.fillRect(0, 0, tapeW, H);
  ctx.fillRect(W - tapeW, 0, tapeW, H);
  ctx.strokeStyle = 'rgba(123,199,201,.34)';
  ctx.beginPath();
  ctx.moveTo(tapeW, 0);
  ctx.lineTo(tapeW, H);
  ctx.moveTo(W - tapeW, 0);
  ctx.lineTo(W - tapeW, H);
  ctx.stroke();
  ctx.fillStyle = '#a9ead0';
  ctx.textAlign = 'center';
  ctx.font = 'bold 10px Consolas';
  ctx.fillText('IAS', tapeW / 2, 18);
  ctx.fillText('ALT', W - tapeW / 2, 18);
  ctx.font = 'bold 18px Consolas';
  ctx.fillStyle = '#ebfff2';
  ctx.fillText(fmt(frame.airspeed_mps), tapeW / 2, cy + 7);
  ctx.fillText(fmt(frame.alt_msl_m), W - tapeW / 2, cy + 7);
  ctx.strokeStyle = '#a7edce';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(2, cy - 15, tapeW - 4, 30);
  ctx.strokeRect(W - tapeW + 2, cy - 15, tapeW - 4, 30);
  for (let n = -3; n <= 3; n++) {
    const offset = n * 30;
    if (n === 0) continue;
    ctx.fillStyle = '#b1c9c7';
    ctx.font = '10px Consolas';
    ctx.fillText(fmt(frame.airspeed_mps + n * 2, 0), tapeW / 2, cy + offset + 2);
    ctx.fillText(fmt(frame.alt_msl_m - n * 10, 0), W - tapeW / 2, cy + offset + 2);
  }
  ctx.fillStyle = 'rgba(10,25,35,.83)';
  ctx.fillRect(c - 65, 0, 130, 24);
  ctx.fillStyle = '#c5fce2';
  ctx.font = 'bold 13px Consolas';
  ctx.fillText('HDG ' + fmt(frame.heading_deg, 0).padStart(3, '0') + '°', c, 16);
  const shade = ctx.createRadialGradient(c, cy, H * 0.18, c, cy, H * 0.8);
  shade.addColorStop(0, '#0000');
  shade.addColorStop(1, '#03090eac');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  // Synthetic corruption intentionally does not mutate the original flight CSV.
}
function updateTelemetry(frame) {
  state.actualFrame = frame;
  setText('rollValue', fmt(frame.roll_deg) + '°');
  setText('pitchValue', fmt(frame.pitch_deg) + '°');
  setText('hdgValue', fmt(frame.heading_deg, 0).padStart(3, '0') + '°');
  $('airValue').textContent = fmt(frame.airspeed_mps) + ' m/s';
  setText('sceneAlt', fmt(frame.alt_msl_m));
  setText('sceneHeading', fmt(frame.heading_deg, 0).padStart(3, '0') + '°');
  setText('sceneSpeed', fmt(frame.groundspeed_mps));
}
function selectRt(rt) {
  state.selectedRt = rt;
  for (const el of deviceButtons) el.classList.toggle('active', Number(el.dataset.rt) === rt);
  for (const el of nodes) el.classList.toggle('active', Number(el.dataset.node) === rt);
}
function updateImpact(ev) {
  const abnormal = state.source === 'TRAINING' && state.scenario !== 'NORMAL';
  const s = SCENARIOS[state.scenario];
  const selected = state.selectedRt;
  for (const el of deviceButtons) {
    const rt = Number(el.dataset.rt);
    el.classList.toggle('fault', abnormal && rt === s.rt);
    el.classList.toggle(
      'critical',
      abnormal && rt === s.rt && (s.fault === 'CONTENT' || s.fault === 'PARITY')
    );
  }
  for (const el of nodes) {
    const rt = Number(el.dataset.node);
    el.classList.toggle('fault', abnormal && rt === s.rt);
  }
  const isBusOff = state.source === 'TRAINING' && state.scenario === 'BUS_B_SHUT';
  $('busBLine').classList.toggle('disabled', isBusOff);
  setText('topologySummary', isBusOff ? 'BUS B · TX OFF (SYNTHETIC)' : 'BUS A · OBSERVING');
  const messageByFault = {
    IRU_CONTENT: '⚠ NAV DATA INVALID\nSYNTHETIC IMPACT',
    MFD_TIMEOUT: '⚠ MFD DATA STALE\nRESPONSE TIMEOUT · SIM',
    FCC_TERMINAL: '⚠ FCC TERMINAL FLAG\nDEVICE STATUS · SIM'
  };
  const pfdMessage = state.source === 'TRAINING' ? messageByFault[state.scenario] : null;
  $('pfdFault').hidden = !pfdMessage;
  if (pfdMessage) $('pfdFault').textContent = pfdMessage;
  document
    .querySelector('.pfd-window')
    .classList.toggle('stale', state.source === 'TRAINING' && state.scenario === 'MFD_TIMEOUT');
  $('missionInhibit').hidden = !(state.source === 'TRAINING' && state.scenario === 'MCK_REJECT');
  $('impactState').className = abnormal ? 'state-fault' : 'state-good';
  setText('impactState', abnormal ? 'TRAINING FAULT' : 'MONITORING');
  if (isCsvMode()) {
    const rt = RT_DEVICE[selected];
    const fdir = ev?.safety;
    setText(
      'impactTitle',
      state.source === 'EDUCATIONAL_CSV'
        ? `CSV 오류 검사 · ${ev?.id || 'WAITING'}`
        : `RT${selected} · ${rt.name} · DATASET VIEW`
    );
    setText(
      'impactDescription',
      state.source === 'EDUCATIONAL_CSV'
        ? fdir
          ? `POLICY ${fdir.phase} · ${fdir.action} · RT ${fdir.rt ?? 'UNKNOWN'}`
          : '교육용 오류 CSV를 순차적으로 검사합니다.'
        : ev
          ? `ISOT 기록 #${ev.id} · ${ev.route} · DATASET ${ev.malicious ? 'malicious=true' : 'malicious=false'} / error=${ev.datasetError}`
          : '실제 ISOT 기록 메시지를 선택하면 관찰 정보를 보여줍니다.'
    );
    setText(
      'impactNote',
      '데이터 내용 기반 소프트웨어 검사와 교육용 FDIR 정책 제안입니다. 원본 라벨을 검출로 사용하지 않으며 실제 RT 복구/버스 전환을 수행하지 않습니다.'
    );
    return;
  }
  setText(
    'impactTitle',
    abnormal ? `${RT_DEVICE[s.rt].name} / ${s.label}` : 'ALL TERMINALS · NOMINAL'
  );
  setText('impactDescription', s.impact);
  setText(
    'impactNote',
    abnormal
      ? '소프트웨어 오류 주입이 만든 학습용 반응입니다. 실제 RT 또는 전투기의 장비 상태가 아닙니다.'
      : 'CSV의 원본 비행 값과 교육용 1553 통신은 서로 독립적이며 실제 항공기 데이터 버스가 아닙니다.'
  );
}
function fillBits(value) {
  const grid = $('bitGrid');
  grid.replaceChildren();
  const bits = bits16(value);
  [...bits].forEach((bit, i) => {
    const el = document.createElement('span');
    el.className = 'bit' + (bit === '1' ? ' on' : '');
    el.textContent = bit;
    const small = document.createElement('small');
    small.textContent = String(16 - i);
    el.append(small);
    grid.append(el);
  });
}
function renderWordChoices(ev) {
  const host = $('wordNav');
  host.replaceChildren();
  const choices = [];
  if (ev.source === 'ISOT') {
    if (ev.wordType === 'DATA') choices.push({ name: 'DATA · RAW', value: ev.word, kind: 'DATA' });
    if (ev.status !== null)
      choices.push({ name: 'STATUS · RAW', value: ev.status, kind: 'STATUS' });
    if (!choices.length) choices.push({ name: 'WORD NOT AVAILABLE', value: null, kind: 'NONE' });
  } else {
    choices.push({ name: 'BC COMMAND', value: ev.command, kind: 'COMMAND' });
    if (ev.fault !== 'BUS_B') choices.push({ name: 'DATA', value: ev.data, kind: 'DATA' });
    choices.push({
      name: ev.missingStatus ? 'RT STATUS · NO RESPONSE' : 'RT STATUS',
      value: ev.status,
      kind: 'STATUS'
    });
  }
  state.wordChoices = choices;
  const preferred =
    ev.source === 'ISOT'
      ? 0
      : Math.max(
          0,
          choices.findIndex(x => x.kind === (ev.fault === 'BUS_B' ? 'COMMAND' : 'DATA'))
        );
  choices.forEach((choice, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = choice.name;
    btn.title = choice.value === null ? '기록된 워드가 없습니다' : bits16(choice.value);
    btn.disabled = choice.value === null;
    btn.classList.toggle('selected', i === preferred);
    btn.addEventListener('click', () => {
      for (const other of host.querySelectorAll('button')) other.classList.remove('selected');
      btn.classList.add('selected');
      updateWave({ ...ev, word: choice.value, wordType: choice.kind });
    });
    host.append(btn);
  });
  const selected = choices[preferred] ?? choices[0];
  updateWave({ ...ev, word: selected.value, wordType: selected.kind });
}
function updateWave(ev) {
  if (ev.word === null) {
    setText('wordLabel', 'NO ORIGINAL WORD · NO WAVE');
    $('wordType').textContent = 'NOT CAPTURED';
    setText('parityInfo', 'SYNC / PARITY NOT AVAILABLE');
    $('wavePath').setAttribute('d', 'M0 60H680');
    return;
  }
  setText('wordLabel', bits16(ev.word));
  setText('wordType', `${ev.wordType} · ${hex16(ev.word)}`);
  fillBits(ev.word);
  const levels = manchesterLevels(ev.word),
    width = 680 / 32;
  let y = levels[0] === 1 ? 29 : 88;
  let d = `M0 ${y}`;
  for (let i = 0; i < levels.length; i++) {
    d += `H${((i + 1) * width).toFixed(2)}`;
    if (i + 1 < levels.length) {
      const yy = levels[i + 1] === 1 ? 29 : 88;
      if (yy !== y) {
        y = yy;
        d += `V${y}`;
      }
    }
  }
  $('wavePath').setAttribute('d', d);
  setText(
    'parityInfo',
    ev.source === 'ISOT'
      ? 'ORIGINAL PARITY · UNAVAILABLE'
      : ev.parityError
        ? 'INJECTED PARITY ERROR'
        : 'SYNTHETIC ODD PARITY'
  );
}
function analyze(ev) {
  const verdict = eventVerdict(ev),
    warn = ev.isEducationalCsv
      ? Boolean(ev.detections?.length)
      : ev.source === 'ISOT'
        ? ev.datasetError || ev.malicious
        : ev.fault !== 'NONE';
  setText('detectorResult', verdict);
  $('detectorResult').classList.toggle('warn', warn);
  if (ev.isEducationalCsv)
    setText(
      'detectorInfo',
      ev.detections?.length
        ? ev.detections.map(d => `${d.type}: ${d.evidence} (CSV 행 ${d.meta.row})`).join(' / ')
        : '검사한 CSV 필드에서 현재 적용된 규칙의 이상이 검출되지 않았습니다. 미수록 신호 품질·원시 SYNC/전기 계층은 검증되지 않았습니다.'
    );
  else if (ev.source === 'ISOT')
    setText(
      'detectorInfo',
      `원본 라벨: error=${ev.datasetError}, malicious=${ev.malicious}, injected=${ev.injected}. 독립 탐지기가 판정한 결과가 아닙니다. 파형은 기록된 ${ev.wordType} 정보 비트의 이상화 재구성입니다.`
    );
  else if (ev.contentMismatch)
    setText(
      'detectorInfo',
      'Parity는 정상처럼 보일 수 있음. 16비트 기준값과의 비교에서만 내용 변조를 확인한 합성 시험입니다.'
    );
  else if (ev.parityError)
    setText(
      'detectorInfo',
      '일부러 홀수 패리티를 위반하도록 합성한 시험입니다. 수신기 유효성 검사는 실패합니다.'
    );
  else if (ev.missingStatus)
    setText(
      'detectorInfo',
      '기록된 응답 지연/누락. 실제 MIL 장비의 응답시간을 측정한 결과가 아닙니다.'
    );
  else if (ev.fault === 'TERMINAL')
    setText('detectorInfo', 'STATUS의 Terminal Flag = 1. RT가 상태 이상을 보고한 가상 실습입니다.');
  else if (ev.fault === 'BUS_B')
    setText(
      'detectorInfo',
      'Mode Code 00100을 가정한 가상 BUS B 송신 비활성 상태. 실제 트랜시버 제어 아님.'
    );
  else
    setText(
      'detectorInfo',
      '정상 합성 메시지. COMMAND·DATA·STATUS 정보 비트는 실습용이며 실측 신호가 아닙니다.'
    );
}
function renderSafety(safety) {
  const phase = $('fdirPhase');
  if (!phase) return;
  if (state.source !== 'EDUCATIONAL_CSV') {
    phase.textContent = '원본/직접 훈련 모드 · 오류 CSV 선택 시 정책 시뮬레이션 표시';
    setText('fdirEvidence', '—');
    setText('fdirAction', '—');
    setText('fdirRecovery', '—');
    $('fdirApprove').disabled = true;
    return;
  }
  phase.textContent = safety
    ? `${safety.phase} · RT ${safety.rt ?? 'UNKNOWN'} · POLICY SIMULATION`
    : 'AWAITING SCANNED MESSAGE';
  phase.className = safety?.held ? 'fdir-fault' : 'fdir-ready';
  setText('fdirEvidence', safety?.findings?.join(', ') || '검출 이벤트 없음');
  setText('fdirAction', safety?.policy || 'CSV 필드 검사 대기');
  setText('fdirRecovery', safety?.recovery || '정상 확인 전 · 복구 주장 불가');
  $('fdirApprove').disabled = !safety || safety.phase !== 'RELEASE_REVIEW' || safety.rt === null;
}
function scanEducationalAt(index) {
  const ev = parseIsotEvent(state.records[index]);
  if (state.source !== 'EDUCATIONAL_CSV') return ev;
  const snapshot = state.diagnosticSession.advance(index);
  const detections = snapshot.records.filter(d => d.meta?.row === index + 2);
  ev.isEducationalCsv = true;
  ev.detections = detections;
  ev.sourceRow = index + 2;
  const safety = state.safetyTracker.observe({
    rt: ev.rt,
    findings: detections,
    row: index + 2,
    bus: ev.bus,
    messageId: ev.id
  });
  ev.safety = safety;
  return ev;
}
function inspect(ev) {
  state.current = ev;
  selectRt(ev.rt && RT_DEVICE[ev.rt] ? ev.rt : state.selectedRt);
  renderWordChoices(ev);
  analyze(ev);
  updateImpact(ev);
  renderSafety(ev?.safety || null);
}
function appendEvent(ev) {
  state.items.push(ev);
  if (state.items.length > 500) state.items.shift();
  const rows = $('streamRows');
  const empty = rows.querySelector('.stream-empty');
  if (empty) empty.remove();
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'stream-item';
  const warn = ev.isEducationalCsv
    ? Boolean(ev.detections?.length)
    : ev.source === 'ISOT'
      ? ev.datasetError || ev.malicious
      : ev.fault !== 'NONE';
  if (warn) b.classList.add('alert');
  const time = document.createElement('time');
  time.textContent = Number.isFinite(ev.timestamp) ? ev.timestamp.toFixed(3) : '—';
  const route = document.createElement('span');
  route.className = 'route';
  const rb = document.createElement('b');
  rb.textContent = ev.source === 'ISOT' ? ev.route : `BC → RT${ev.rt}`;
  const rs = document.createElement('small');
  rs.textContent =
    ev.rt && RT_DEVICE[ev.rt]
      ? `RT${ev.rt} · ${RT_DEVICE[ev.rt].name} · ${ev.bus}`
      : `BUS ${ev.bus} · ${ev.source}`;
  route.append(rb, rs);
  const bits = document.createElement('code');
  bits.textContent = ev.word === null ? 'UNAVAILABLE' : bits16(ev.word);
  const result = document.createElement('span');
  result.className = 'result';
  result.textContent = eventVerdict(ev);
  b.append(time, route, bits, result);
  b.addEventListener('click', () => {
    setRunning(false);
    for (const r of rows.querySelectorAll('.selected')) r.classList.remove('selected');
    b.classList.add('selected');
    inspect(ev);
  });
  rows.append(b);
  while (rows.children.length > 22) rows.firstElementChild.remove();
  if (rows.scrollHeight > rows.clientHeight) rows.scrollTop = rows.scrollHeight;
  setText('streamCount', `${isCsvMode() ? state.position + 1 : state.counter} MESSAGES`);
  setText('networkCount', `${isCsvMode() ? state.position + 1 : state.counter} FRAMES`);
  inspect(ev);
}
function next() {
  if (isCsvMode()) {
    if (!state.records.length) return;
    const ev = scanEducationalAt(state.position);
    appendEvent(ev);
    state.position++;
    if (state.position >= state.records.length) {
      setRunning(false);
      state.position = state.records.length;
    }
    setText('seekLabel', `${state.position} / ${state.records.length}`);
    $('seekBar').value = String(Math.max(0, state.position - 1));
  } else {
    const frame = frameAt(state.counter * 3);
    updateTelemetry(frame);
    const ev = demoEvent(state.counter, state.scenario, frame);
    state.counter++;
    appendEvent(ev);
    const v = state.scenario === 'NORMAL' ? 'NOMINAL' : SCENARIOS[state.scenario].classification;
    setText('busHealthBadge', v);
  }
}
function updateButtons() {
  const replay = isCsvMode();
  $('scenarioSelect').hidden = replay;
  $('datasetSelect').hidden = !replay;
  setText(
    'milSourceBadge',
    state.source === 'EDUCATIONAL_CSV'
      ? 'FAULT CSV · INCREMENTAL SCANNER'
      : replay
        ? 'ISOT ORIGINAL CSV · MESSAGE LEVEL'
        : 'SYNTHETIC TRAINING · PROTOCOL MODEL'
  );
  setText(
    'busHealthBadge',
    state.source === 'EDUCATIONAL_CSV'
      ? 'POLICY / DATA HOLD'
      : replay
        ? 'DATASET TAGS ONLY'
        : 'MONITORING'
  );
  $('datasetSelect').hidden = state.source !== 'ISOT';
  $('seekBar').disabled = !replay || !state.records.length;
}
function reset({ preserveSource = false } = {}) {
  setRunning(false);
  state.tick = 0;
  state.clock = 0;
  state.items = [];
  state.current = null;
  state.diagnosticSession?.reset();
  state.safetyTracker.reset();
  state.position = 0;
  state.counter = 0;
  $('streamRows').innerHTML =
    '<div class="stream-empty">▶ 재생을 누르면 BC/RT 메시지가 시간 순서대로 누적됩니다.</div>';
  setText('streamCount', '0 MESSAGES');
  setText('networkCount', '0 FRAMES');
  setText('seekLabel', `0 / ${isCsvMode() ? state.records.length : 0}`);
  $('seekBar').value = '0';
  updateTelemetry(frameAt(0));
  fillBits(0);
  setText('wordLabel', 'AWAITING MESSAGE');
  setText('wordType', '—');
  $('wordNav').replaceChildren();
  $('wavePath').setAttribute('d', 'M0 60H680');
  setText('parityInfo', 'ODD PARITY · NOT SAMPLED');
  setText('detectorResult', 'AWAITING INPUT');
  $('detectorResult').classList.remove('warn');
  setText('detectorInfo', '16비트 정보와 소프트웨어 검증 결과를 비교합니다.');
  if (!preserveSource) updateButtons();
  updateImpact(null);
  renderSafety(null);
}
async function loadDataset(key, externalText = null, externalName = null) {
  setRunning(false);
  state.loadError = null;
  $('playBtn').disabled = true;
  setText('detectorResult', 'LOADING DATASET...');
  try {
    let text, filename;
    if (externalText !== null) {
      text = externalText;
      filename = externalName || 'USER_MIL.csv';
    } else {
      filename =
        state.source === 'EDUCATIONAL_CSV'
          ? 'MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv'
          : `${key}.csv`;
      const url =
        state.source === 'EDUCATIONAL_CSV'
          ? `../diagnostic-fixtures/${filename}`
          : `../modules/mil1553/datasets/${encodeURIComponent(key)}.csv`;
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      text = await response.text();
    }
    state.records = parseIsot(text);
    state.sourceName = filename;
    state.diagnosticSession =
      state.source === 'EDUCATIONAL_CSV'
        ? createCsvReplaySession('MIL-STD-1553B', text, filename)
        : null;
    if (!state.records.length) throw Error('EMPTY_DATASET');
    reset();
    $('seekBar').max = String(state.records.length - 1);
    $('seekBar').disabled = false;
    setText(
      'noticeText',
      `${state.source === 'EDUCATIONAL_CSV' ? `MIL 실습 CSV ${filename}` : `ISOT ${key.toUpperCase()}`} · ${state.records.length.toLocaleString()} RECORDS · SOFTWARE FDIR POLICY ONLY · RAW SYNC/PARITY NOT AVAILABLE`
    );
  } catch (err) {
    state.records = [];
    state.loadError = err;
    reset();
    setText('detectorResult', 'CSV LOAD ERROR');
    $('detectorResult').classList.add('warn');
    setText(
      'detectorInfo',
      `원본 ISOT CSV를 불러올 수 없습니다: ${err.message}. 기존 MIL 데이터셋 경로를 확인하세요. 합성 데이터로 대체하지 않습니다.`
    );
  } finally {
    $('playBtn').disabled = false;
  }
}
function bind() {
  $('fdirApprove').addEventListener('click', () => {
    if (state.source !== 'EDUCATIONAL_CSV' || !state.current?.safety) return;
    const rt = state.current.safety.rt;
    const result = state.safetyTracker.release(rt, { operatorApproved: true });
    if (!result.ok) {
      setText('fdirRecovery', '모의 승인 거절: 해당 RT의 후속 정상 기록 및 재검토가 필요');
      return;
    }
    state.current.safety = result.state;
    renderSafety(result.state);
    updateImpact(state.current);
  });
  // Mission Console plays the CSV the MIL lab is using (same page origin, parent window).
  async function adoptMilLabCsv() {
    let lab = null;
    try {
      lab =
        window.parent !== window ? window.parent.appDiagnosis?.replayOf?.('MIL-STD-1553B') : null;
    } catch {}
    if (!lab || (state.sourceName === lab.filename && state.source === 'EDUCATIONAL_CSV')) return;
    setRunning(false);
    state.source = 'EDUCATIONAL_CSV';
    $('sourceSelect').value = 'EDUCATIONAL_CSV';
    updateButtons();
    await loadDataset('educational', lab.text, lab.filename);
  }
  window.addEventListener('message', async event => {
    if (event.origin !== location.origin || event.data?.type !== 'UCP_MIL_CSV_FROM_DATAHUB') return;
    const text = event.data.text;
    if (typeof text !== 'string' || text.length > 1200000) return;
    setRunning(false);
    state.source = 'EDUCATIONAL_CSV';
    $('sourceSelect').value = 'EDUCATIONAL_CSV';
    updateButtons();
    await loadDataset(
      'educational',
      text,
      String(event.data.filename || 'HUB_MIL.csv').slice(0, 140)
    );
  });
  for (const [key, name] of Object.entries(DATASETS)) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = name;
    $('datasetSelect').append(o);
  }
  $('sourceSelect').addEventListener('change', async ev => {
    state.source = ev.target.value;
    reset();
    if (isCsvMode()) await loadDataset(state.dataset);
    else {
      setText('noticeText', 'SYNTHETIC TRAINING · FLIGHT CSV INDEPENDENT · NO REAL HARDWARE');
    }
  });
  $('scenarioSelect').addEventListener('change', ev => {
    state.scenario = ev.target.value;
    reset();
    if (state.scenario !== 'NORMAL') selectRt(SCENARIOS[state.scenario].rt);
    updateImpact(null);
  });
  $('datasetSelect').addEventListener('change', async ev => {
    state.dataset = ev.target.value;
    await loadDataset(state.dataset);
  });
  $('rateSelect').addEventListener('change', ev => {
    state.rate = Number(ev.target.value) || 1;
  });
  $('playBtn').addEventListener('click', async () => {
    await adoptMilLabCsv();
    if (isCsvMode() && !state.records.length) {
      setText('detectorResult', 'NO DATASET LOADED');
      return;
    }
    if (isCsvMode() && state.position >= state.records.length) reset();
    setRunning(!state.running);
  });
  $('resetBtn').addEventListener('click', () => reset());
  $('seekBar').addEventListener('input', ev => {
    if (!isCsvMode() || !state.records.length) return;
    setRunning(false);
    const pos = clamp(Number(ev.target.value) || 0, 0, state.records.length - 1);
    state.position = pos;
    for (const row of [...$('streamRows').children]) row.remove();
    if (state.source === 'EDUCATIONAL_CSV') {
      state.diagnosticSession.reset();
      state.safetyTracker.reset();
      for (let i = 0; i < pos; i++) scanEducationalAt(i);
    }
    appendEvent(scanEducationalAt(pos));
    state.position = pos + 1;
    setText('seekLabel', `${pos + 1} / ${state.records.length}`);
  });
  for (const btn of deviceButtons)
    btn.addEventListener('click', () => {
      selectRt(Number(btn.dataset.rt));
      updateImpact(state.current);
    });
}
function animate(time) {
  const delta = state.last ? clamp(time - state.last, 0, 100) : 16;
  state.last = time;
  state.clock += delta;
  if (state.running) {
    state.tick += delta;
    const interval = 430 / state.rate;
    let batch = 0;
    while (state.tick >= interval && batch < 6) {
      state.tick -= interval;
      next();
      batch++;
    }
  }
  $('waveScan').setAttribute('x1', String((time * 0.12) % 680));
  $('waveScan').setAttribute('x2', String((time * 0.12) % 680));
  drawInstruments(time);
  drawJetView();
  requestAnimationFrame(animate);
}
async function init() {
  bind();
  try {
    const res = await fetch('./data/flight_3min.csv', { cache: 'no-store' });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    state.flight = parseFlight(await res.text());
    setText(
      'noticeText',
      `FLIGHT CSV ${state.flight.length.toLocaleString()} ROWS · INDEPENDENT REPLAY · SIMULATION ONLY`
    );
  } catch (e) {
    setText('noticeText', `FLIGHT CSV UNAVAILABLE · ${e.message} · STATIC INSTRUMENTS`);
  }
  reset();
  requestAnimationFrame(animate);
}
init().catch(e => {
  setText('detectorResult', 'MISSION CONSOLE ERROR');
  setText('detectorInfo', e.message);
});
