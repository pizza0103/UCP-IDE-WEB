// RS-232 통신 실습 (일반 스크립트)
// - 가상 케이블 연결 상태, CSV 재생 버튼, Flight UART 수신 표시
// - UART 프레임 엔진: 보낼 바이트를 비트로 만들고, 수신기가 비트 한가운데에서 읽어 오류(FE/PE)를 판단
// - 파형 그리기 (canvas)
// 함수가 전역인 이유: ui/shell.js의 버튼 연결표와 AIS Radar(radar.js), 다른 화면 코드가 이름으로 부른다.
// 동작은 tests/rs232-ais-behaviour.test.mjs(정리 전 기록과 비교)와 tests/final-map-gcs.test.js(원본 페이지와 비교)가 지킨다.

// ---------- 1. 연결 상태와 입력 방식 ----------
let isCableConnected = false;
let sessionCounter = 0;
let currentInputMode = 'manual';

let animFrameId = null;
let sweepProgress = 1.0;
let sweepStartTime = 0;
const SWEEP_DURATION_MS = 600;
let currentDisplayIntervals = [];
let currentDisplaySamples = [];
let currentTotalDisplayTime = 0;

function toggleCableConnection() {
  if (window.appHarness) return window.appHarness.toggle('RS-232');
  applyRsCableConnection(!isCableConnected);
}

function applyRsCableConnection(connected) {
  isCableConnected = connected;

  const initialCableAttention = document.getElementById('initialCableAttention');
  if (initialCableAttention) initialCableAttention.style.display = isCableConnected ? 'none' : '';

  if (isCableConnected) {
    addTerminalLog(
      'LINE LINK',
      '가상 RS-232 하네스 결속 상태 (Line Closed). 수동 통신 루프를 사용할 수 있습니다.',
      'pass'
    );

    document.getElementById('statusRxHw').className = 'status-val-ok';
    document.getElementById('statusRxHw').innerText = 'READY';
    document.getElementById('statusFraming').className = 'status-val-ok';
    document.getElementById('statusFraming').innerText = 'NOT SAMPLED';
    document.getElementById('statusParity').className = 'status-val-ok';
    document.getElementById('statusParity').innerText = 'NOT SAMPLED';
    document.getElementById('commBadge').innerText = 'LINE CLOSED';
    document.getElementById('commBadge').style.color = 'var(--accent-blue)';
    document.getElementById('commBadge').style.background = 'rgba(0, 210, 255, 0.15)';

    drawEmptyCanvas();
  } else {
    addTerminalLog(
      'LINE OPEN',
      '⚠️ 가상 케이블 OPEN · RS-232 수동 RX 샘플이 생성되지 않습니다.',
      'fail'
    );

    if (aisStreamPlaying) stopAisStream();

    document.getElementById('statusRxHw').className = 'status-val-err';
    document.getElementById('statusRxHw').innerText = 'LINE OPEN';
    document.getElementById('statusFraming').className = 'status-val-err';
    document.getElementById('statusFraming').innerText = 'NO SAMPLE';
    document.getElementById('statusParity').className = 'status-val-err';
    document.getElementById('statusParity').innerText = 'NO SAMPLE';
    document.getElementById('commBadge').innerText = 'NO CARRIER';
    document.getElementById('commBadge').style.color = 'var(--accent-red)';
    document.getElementById('commBadge').style.background = 'rgba(255, 61, 113, 0.15)';

    drawFloatingWaveform();
  }
}

function syncStreamUi(state = {}) {
  const file = document.getElementById('csvFileNameText');
  const progress = document.getElementById('streamProgressBar');
  const playBtn = document.getElementById('btnStreamPlayPause');
  const stopBtn = document.getElementById('btnStreamStop');
  const speedSelect = document.getElementById('streamSpeedSelect');
  const hint = document.getElementById('streamModeHint');
  if (!file || !progress || !playBtn || !stopBtn || !speedSelect || !hint) return;

  const mode = state.mode || 'idle';
  const loaded = !!state.loaded;
  const playing = !!state.playing;
  const completed = loaded && !!state.completed && !playing;
  const filename =
    state.filename ||
    (mode === 'flight'
      ? 'Flight UART dataset'
      : mode === 'ais'
        ? 'AIS dataset'
        : 'Data Hub에서 AIS / Flight 데이터셋 등록·선택');
  const progressPct = Math.max(0, Math.min(100, Number(state.progressPct) || 0));

  file.textContent = loaded ? `📄 ${filename}` : filename;
  file.style.color = loaded ? 'var(--accent-green)' : 'var(--accent-blue)';
  playBtn.disabled = !loaded;
  stopBtn.disabled = !loaded;
  playBtn.textContent = playing ? '⏸ 일시정지' : completed ? '✓ 재생 완료' : '▶ 재생';
  playBtn.title = completed ? '다시 재생하려면 클릭하세요.' : '';
  playBtn.style.background = playing ? '#e65100' : '#1b2a3a';
  progress.style.width = `${progressPct.toFixed(1)}%`;
  if (state.speed != null) speedSelect.value = String(state.speed);

  if (mode === 'flight' && loaded) {
    if (window.appRs232StreamKind === 'flight')
      document.getElementById('app-ais-link-dashboard')?.setAttribute('hidden', '');
    const label = state.progressLabel ? ` · ${state.progressLabel}` : '';
    hint.textContent = `Flight UART / RS-232 재생${label} · AIS와 동일한 Data Hub Stream UI 사용`;
  } else if (mode === 'gateway' && loaded) {
    const label = state.progressLabel ? ` · ${state.progressLabel}` : '';
    hint.textContent = `Flight CSV → RS-232 UART RX → CAN Gateway${label} · CAN 탭과 동일 세션 재생`;
  } else if (mode === 'ais' && loaded) {
    paintAisLinkObserver();
    restoreManualRs232Status();
    const label = state.progressLabel ? ` · ${state.progressLabel}` : '';
    hint.textContent = `AIS / RS-232 재생${label} · 기존 항만 재생 UI`;
  } else {
    restoreManualRs232Status();
    hint.textContent = 'AIS / Flight 선택 데이터셋의 재생 상태를 동일한 UI로 표시합니다.';
  }
}
window.appSyncRs232StreamUi = syncStreamUi;
// Virtual Flight UART evidence and manual/physical RS-232 registers share
// the existing four readouts but never the same underlying transport.
let manualRs232Registers = null;
const registerIds = ['statusDecoded', 'statusRxHw', 'statusFraming', 'statusParity'];
function snapshotManualRs232Status() {
  if (manualRs232Registers) return;
  manualRs232Registers = Object.fromEntries(
    registerIds.map(id => {
      const node = document.getElementById(id);
      return [id, { text: node.textContent, className: node.className }];
    })
  );
}
function restoreManualRs232Status() {
  if (!manualRs232Registers) return;
  for (const id of registerIds) {
    const node = document.getElementById(id);
    const saved = manualRs232Registers[id];
    if (node && saved) {
      node.textContent = saved.text;
      node.className = saved.className;
    }
  }
  manualRs232Registers = null;
}
window.appRestoreManualRs232Status = restoreManualRs232Status;
window.appUpdateFlightRxStatus = function (data) {
  if (
    (!isFlightStreamModeActive() && !isGatewayStreamModeActive()) ||
    currentInputMode !== 'stream'
  ) {
    restoreManualRs232Status();
    return;
  }
  snapshotManualRs232Status();
  const put = (id, value, cls) => {
    const node = document.getElementById(id);
    if (!node) return;
    if (node.textContent !== value) node.textContent = value;
    if (node.className !== cls) node.className = cls;
  };
  if (data && Number.isInteger(data.byteValue) && data.accepted) {
    const hex = data.byteValue.toString(16).toUpperCase().padStart(2, '0');
    put('statusDecoded', `0x${hex} (${data.type})`, 'status-val-ok');
    put('statusRxHw', 'VIRTUAL UART RX', 'status-val-ok');
    put('statusFraming', 'PASS (8N1)', 'status-val-ok');
    put('statusParity', 'N/A (None)', 'status-val-ok');
  } else if (data?.verifiedNoCapture) {
    // Receiver has accepted previous UART sentences, but the current
    // waveform byte is not retained. Never manufacture an RX byte.
    put('statusDecoded', '-- (RAW NOT RETAINED)', '');
    put('statusRxHw', 'VERIFIED UART RX HISTORY', 'status-val-ok');
    put('statusFraming', 'NO CURRENT CAPTURE', '');
    put('statusParity', 'N/A (None)', '');
  } else {
    put('statusDecoded', '--', '');
    put('statusRxHw', 'UART WAITING', '');
    put('statusFraming', 'WAITING', '');
    put('statusParity', 'N/A (None)', '');
  }
};

function isFlightStreamModeActive() {
  return window.appRs232StreamKind !== 'ais' && !!window.appIsFlightUartActive?.();
}

function isGatewayStreamModeActive() {
  return window.appRs232StreamKind !== 'ais' && !!window.appIsGatewayReplayActive?.();
}

function toggleStreamPlayPause() {
  if (isFlightStreamModeActive()) {
    window.appFlightUartToggle?.();
    return;
  }
  if (isGatewayStreamModeActive()) {
    window.appGatewayToggle?.();
    return;
  }
  toggleAisPlayPause();
}

function stopStreamPlayback() {
  if (isFlightStreamModeActive()) {
    window.appFlightUartPause?.();
    return;
  }
  if (isGatewayStreamModeActive()) {
    window.appGatewayPause?.();
    return;
  }
  stopAisStream();
}

function resetStreamPlayback() {
  if (isFlightStreamModeActive()) {
    window.appFlightUartReset?.();
    return;
  }
  if (isGatewayStreamModeActive()) {
    window.appGatewayReset?.();
    return;
  }
  resetAisStream();
}

function updateStreamSpeed() {
  const value = Number(document.getElementById('streamSpeedSelect').value) || 0.1;
  if (isFlightStreamModeActive()) {
    window.appFlightUartSetSpeed?.(value);
    return;
  }
  if (isGatewayStreamModeActive()) {
    window.appGatewaySetSpeed?.(value);
    return;
  }
  aisSpeedMultiplier = value;
  syncAisStreamUi();
}

// AIS route uses the existing manual UART frame emulator (lat -> 1 byte).
// This is NOT a real NMEA 0183 / AIVDM bitstream. Present observable counters only.
let lastAisObserverStamp = 0;
function paintAisLinkObserver(force = false) {
  const host = document.getElementById('app-ais-link-dashboard');
  if (!host) return;
  const active =
    currentInputMode === 'stream' && isAisLoaded && window.appRs232StreamKind === 'ais';
  host.hidden = !active;
  host.closest('.terminal-panel')?.classList.toggle('app-ais-rx-active', active);
  if (!active) return;
  const now = performance.now();
  if (!force && now - lastAisObserverStamp < 180) return;
  lastAisObserverStamp = now;
  const attempted = aisNextPacketIdx,
    accepted = aisAcceptedCount,
    notAccepted = Math.max(0, attempted - accepted);
  let last = null;
  for (const entry of aisReceivedMap.values())
    if (entry.latest && (!last || entry.latest.t > last.t)) last = entry.latest;
  const hex = last
    ? '0x' + (Math.round(last.lat) & 255).toString(16).toUpperCase().padStart(2, '0')
    : '—';
  host.innerHTML = `<div class="app-head"><div><h3>RS-232 / UART LINK OBSERVER</h3><span>AIS CSV → MAPPED BYTE → EXISTING UART FRAME SAMPLER</span></div><strong class="${accepted ? 'is-valid' : 'is-waiting'}">${aisStreamPlaying ? 'REPLAY ACTIVE' : attempted ? 'REPLAY HOLD' : 'WAITING'}</strong></div>
      <div class="app-stats"><div><small>SOURCE OBSERVATIONS</small><strong>${attempted} <em>/ ${aisPackets.length}</em></strong></div><div><small>UART RX ACCEPTED</small><strong>${accepted}</strong></div><div><small>NOT ACCEPTED</small><strong>${notAccepted}</strong></div><div><small>RX VESSELS</small><strong>${aisReceivedMap.size}</strong></div><div><small>VIRTUAL LINK</small><strong>${isCableConnected ? 'CLOSED' : 'OPEN'}</strong></div></div>
      <div class="app-ais-detail"><span>FRAME <b>${document.getElementById('txBaud').value} Bd · ${document.getElementById('txDataBits').value} data · ${document.getElementById('txParity').value} · ${document.getElementById('txStopBits').value} stop</b></span><span>LAST RX MMSI <b>${last?.mmsi || '—'}</b></span><span>LAST SAMPLE BYTE <b>${hex}</b></span><span>OBS TIME <b>${last ? new Date(last.t).toISOString() : '—'}</b></span></div>
      <p class="app-note">This AIS emulator maps an observation to one test byte (rounded latitude & 0xFF). Not an NMEA/AIVDM receiver. See waveform and original terminal journal for UART evidence; decoded vessel tracks are shown in AIS Radar.</p>`;
}
function syncAisStreamUi() {
  if (!isAisLoaded) return;
  paintAisLinkObserver();
  let progress = 0;
  if (aisTimeEnd > aisTimeBegin)
    progress = (aisTimeNow - aisTimeBegin) / (aisTimeEnd - aisTimeBegin);
  syncStreamUi({
    mode: 'ais',
    loaded: true,
    filename: window.appActiveAisFileName || 'AIS dataset',
    playing: aisStreamPlaying,
    completed: aisNextPacketIdx >= aisPackets.length && aisPackets.length > 0,
    progressPct: progress * 100,
    speed: aisSpeedMultiplier,
    progressLabel: `${aisAcceptedCount} RX / ${aisShips.size} vessels`
  });
}

// Presentation mode only: does not switch, synthesize, or alter any transport session.
window.appRs232StreamKind = null;
window.appSelectRs232StreamKind = function (kind) {
  if (kind !== 'flight' && kind !== 'ais') return;
  window.appRs232StreamKind = kind;
  if (kind === 'ais') {
    const flight = document.getElementById('app-flight-rx-dashboard');
    if (flight) flight.hidden = true;
    document.querySelector('#view-comm .terminal-panel')?.classList.remove('app-flight-rx-active');
  }
  paintAisLinkObserver(true);
};
function setInputMode(mode) {
  currentInputMode = mode;
  window.appRs232StreamMode = mode;
  document.getElementById('btnModeManual').classList.toggle('active', mode === 'manual');
  document.getElementById('btnModeStream').classList.toggle('active', mode === 'stream');
  document.getElementById('uiManualInput').style.display = mode === 'manual' ? 'flex' : 'none';
  document.getElementById('uiStreamInput').style.display = mode === 'stream' ? 'flex' : 'none';
  if (mode === 'manual') restoreManualRs232Status();
  if (mode === 'manual') {
    const flight = document.getElementById('app-flight-rx-dashboard');
    if (flight) flight.hidden = true;
    document.querySelector('#view-comm .terminal-panel')?.classList.remove('app-flight-rx-active');
  }
  paintAisLinkObserver(true);
  if (mode === 'stream') {
    queueMicrotask(() => window.appRefreshUartRxPanel?.());
    requestAnimationFrame(() => window.appFlightUartScopeRefresh?.());
    if (isFlightStreamModeActive() || isGatewayStreamModeActive()) window.appSyncFlightStreamUi?.();
    else if (isAisLoaded) syncAisStreamUi();
  }
}

// ---------- 2. 입력 해석과 UART 프레임 엔진 ----------
// 수신 설정으로 프레임 길이를 계산해 배지에 표시 (예: RX Frame: 11 Bits)
function updateLiveFrameSpecBadge() {
  const rxDataBits = parseInt(document.getElementById('rxDataBits').value);
  const rxParity = document.getElementById('rxParity').value;
  const rxStopBits = parseFloat(document.getElementById('rxStopBits').value);

  const hasParity = rxParity !== 'None';
  // 8 data bits + parity is a real 11-bit 8E1/8O1 frame: the parity bit is added, never taken from the data.
  const effectiveDataBits = rxDataBits;
  const padBits = hasParity ? Math.max(0, 7 - effectiveDataBits) : 8 - effectiveDataBits;

  let totalBits = 1 + effectiveDataBits + padBits + (hasParity ? 1 : 0) + rxStopBits;
  let padText = padBits > 0 ? ` + Pad ${padBits}` : '';
  let parityText = hasParity ? ' + Parity 1' : '';
  document.getElementById('frameSpecBadge').innerText =
    `RX Frame: ${totalBits} Bits (Start 1 + Data ${effectiveDataBits}${padText}${parityText} + Stop ${rxStopBits})`;
}

// 입력 한 개를 바이트 값(0~255)으로: 0x43, 0b01000011(P는 0), 67, 글자 하나 'C'. 아니면 null.
function parseInputDataStrict(text) {
  text = text.trim();
  if (text === '') return null;
  if (/^0[xX][0-9a-fA-F]{1,2}$/.test(text)) return parseInt(text, 16);
  if (/^0[bB][01Pp]{1,8}$/.test(text)) return parseInt(text.slice(2).replace(/[Pp]/g, '0'), 2);
  if (/^(0|[1-9][0-9]*)$/.test(text)) {
    const num = parseInt(text, 10);
    return num >= 0 && num <= 255 ? num : null;
  }
  return text.length === 1 ? text.charCodeAt(0) : null;
}

// 패리티 비트: 1의 개수를 세어 Even이면 전체 1의 개수가 짝수, Odd면 홀수가 되게 하는 값. None이면 null.
function computeParity(dataInt, bitLength, parityType) {
  if (parityType === 'None') return null;
  let ones = 0;
  for (let i = 0; i < bitLength; i++) {
    if ((dataInt >> i) & 1) ones++;
  }
  return parityType === 'Even' ? (ones % 2 === 0 ? 0 : 1) : ones % 2 === 0 ? 1 : 0;
}

function executeTransmission() {
  const rawInput = document.getElementById('txDataInput').value;
  // One byte (0x43, 67, C), a byte list (0x55 0xAA, 1,2,3) or a text string (Hello) sent one UART frame per byte.
  const single = parseInputDataStrict(rawInput);
  const tokens = rawInput
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  const list = tokens.map(t =>
    /^0[xX][0-9a-fA-F]{1,2}$|^0[bB][01Pp]{1,8}$|^(0|[1-9][0-9]*)$/.test(t)
      ? parseInputDataStrict(t)
      : null
  );
  // A number that is out of range (0x1FF, 300) is an input error, not text to send.
  const numeric = tokens.some(t => /^0[xX][0-9a-fA-F]+$|^0[bB][01Pp]+$|^[0-9]+$/.test(t));
  const bytes =
    single !== null
      ? [single]
      : list.length > 1 && list.every(b => b !== null)
        ? list
        : numeric
          ? []
          : [...rawInput.trim()].map(c => c.charCodeAt(0));
  if (!bytes.length || bytes.length > 32 || bytes.some(b => b > 255)) {
    addTerminalLog(
      'FAIL: INPUT',
      '유효하지 않은 입력 (바이트 0~255 / 0x00~0xFF, 공백·쉼표로 여러 개, 또는 32자 이하 ASCII 문자열)',
      'fail'
    );
    return;
  }
  // Silent-error option (modules/rs232/direct-input.mjs) may change the byte put on the line; the UART engine is unchanged.
  for (const b of bytes) {
    const fault = window.appRs232SilentFault?.(b) ?? { sent: b, note: '' };
    const accepted = executeTransmissionInternal(fault.sent, null);
    window.appRs232ReportSilent?.(b, fault.sent, fault.note, accepted, addTerminalLog);
  }
}

// 바이트 하나를 가상 RS-232 선로로 보내고 받는다. 수신기가 받아들였으면(오류 없음) true.
// 순서: ① 송신 비트열 만들기 → ② 선로 파형(시간별 0/1) → ③ 수신기가 자기 속도로 각 비트 한가운데를 읽기
//       → ④ 스톱 비트·패리티 검사 → ⑤ 기록 카드와 파형 표시
// streamObj: CSV 재생에서 온 바이트면 그 행 정보, 직접 입력이면 null
function executeTransmissionInternal(dataByte, streamObj) {
  sessionCounter++;
  const terminal = document.getElementById('terminalLog');
  const sessionBox = document.createElement('div');
  sessionBox.className = 'session-block';
  const clockText = new Date().toISOString().substring(11, 23);

  const txBaud = parseInt(document.getElementById('txBaud').value);
  const rxBaud = parseInt(document.getElementById('rxBaud').value);
  const txDataBits = parseInt(document.getElementById('txDataBits').value);
  const rxDataBits = parseInt(document.getElementById('rxDataBits').value);
  const txParity = document.getElementById('txParity').value;
  const rxParity = document.getElementById('rxParity').value;
  const txStopBits = parseFloat(document.getElementById('txStopBits').value);
  const rxStopBits = parseFloat(document.getElementById('rxStopBits').value);

  const logHeader = document.createElement('div');
  logHeader.className = 'session-header';
  logHeader.innerHTML = `<span><strong>[LOG #${sessionCounter}]</strong> ${clockText}</span><span>TX: ${txBaud}-${txDataBits}-${txParity[0]}-${txStopBits} | RX: ${rxBaud}-${rxDataBits}-${rxParity[0]}-${rxStopBits}</span>`;
  sessionBox.appendChild(logHeader);

  function addLog(tag, msg, level) {
    const card = document.createElement('div');
    card.className = `log-card card-${level}`;
    card.innerHTML = `<span class="tag-badge tag-${level}">${tag}</span><span>${msg}</span>`;
    sessionBox.appendChild(card);
  }

  // ① 송신 비트열: 데이터(LSB부터) + 남는 자리(Pad, 0) + 패리티. 7비트+패리티면 Pad 없이 8칸을 채운다.
  const txHasParity = txParity !== 'None';
  const txDataSlots = txDataBits;
  const txPadSlots = txHasParity ? Math.max(0, 7 - txDataSlots) : 8 - txDataSlots;

  const txMask = (1 << txDataSlots) - 1;
  const txEffectiveData = dataByte & txMask;

  let txPayloadArray = [];
  for (let i = 0; i < txDataSlots; i++) txPayloadArray.push((txEffectiveData >> i) & 1);
  for (let i = 0; i < txPadSlots; i++) txPayloadArray.push(0);

  let txParityBit = null;
  if (txHasParity) {
    txParityBit = computeParity(txEffectiveData, txDataSlots, txParity);
    txPayloadArray.push(txParityBit);
  }

  if (!isCableConnected) {
    window.appDiagnosis?.recordRS232({
      session: 'RS232_MANUAL',
      source: streamObj ? 'RS232_STREAM' : 'MANUAL_UART',
      types: ['LINE_DISCONNECTED'],
      raw: 'TX 0x' + txEffectiveData.toString(16).toUpperCase().padStart(2, '0') + ' / RX —',
      evidence: 'Virtual UART cable disconnected; no RX bits sampled',
      meta: { txBaud, rxBaud, txDataBits, rxDataBits, txParity, rxParity, txStopBits, rxStopBits }
    });
    addLog(
      'LINE OPEN',
      '⚠️ 물리 케이블 분리 상태: RX 핀 전압 부유(Floating). 프레임 수신 차단.',
      'fail'
    );
    finishExecution(sessionBox, '--', false, true, true);
    drawFloatingWaveform();
    return false;
  }

  // ② 선로 파형: 쉬는 비트(1) 6개 → Start(0) → 위 비트들 → Stop(1). 비트 하나의 길이는 1/보드레이트 초.
  const SHARED_IDLE_BITS = 6;
  const txBitSeconds = 1.0 / txBaud;
  const rxBitSeconds = 1.0 / rxBaud;

  const txStream = [];
  for (let i = 0; i < SHARED_IDLE_BITS; i++)
    txStream.push({ duration: txBitSeconds, bit: 1, type: 'idle' });
  txStream.push({ duration: txBitSeconds, bit: 0, type: 'start' });

  for (let i = 0; i < txPayloadArray.length; i++) {
    let bitType = 'data';
    if (i >= txDataSlots && i < txDataSlots + txPadSlots) bitType = 'pad';
    else if (i === txPayloadArray.length - 1 && txHasParity) bitType = 'parity';

    txStream.push({ duration: txBitSeconds, bit: txPayloadArray[i], type: bitType });
  }

  txStream.push({ duration: txStopBits * txBitSeconds, bit: 1, type: 'stop' });

  let totalTxTime = 0;
  const txIntervals = [];
  for (let i = 0; i < txStream.length; i++) {
    const item = txStream[i];
    txIntervals.push({
      startTime: totalTxTime,
      endTime: totalTxTime + item.duration,
      bit: item.bit
    });
    totalTxTime += item.duration;
  }

  function getLineVoltageAtTime(t) {
    for (let i = 0; i < txIntervals.length; i++) {
      if (t >= txIntervals[i].startTime && t < txIntervals[i].endTime) return txIntervals[i].bit;
    }
    return 1;
  }

  // ③ 수신기: 송신기와 별개로 자기 설정(rxBaud 등)대로 비트 칸을 나누고, 각 칸 한가운데 시각의 선로 값을 읽는다.
  //    두 쪽 속도가 다르면 읽는 시각이 어긋나 다른 값을 읽게 된다 (실제 UART와 같은 원리).
  const rxHasParity = rxParity !== 'None';
  const rxDataSlots = rxDataBits;
  const rxPadSlots = rxHasParity ? Math.max(0, 7 - rxDataSlots) : 8 - rxDataSlots;

  const rxDisplayIntervals = [];
  let cursorTime = 0;

  for (let i = 0; i < SHARED_IDLE_BITS; i++) {
    rxDisplayIntervals.push({
      startTime: cursorTime,
      endTime: cursorTime + rxBitSeconds,
      bit: 1,
      type: 'idle',
      label: 'Idle'
    });
    cursorTime += rxBitSeconds;
  }

  const startSlotBegin = cursorTime;
  const startSlotEnd = cursorTime + rxBitSeconds;
  const startSampleTime = startSlotBegin + 0.5 * rxBitSeconds;
  const startSampledBit = getLineVoltageAtTime(startSampleTime);

  rxDisplayIntervals.push({
    startTime: startSlotBegin,
    endTime: startSlotEnd,
    bit: startSampledBit,
    type: 'start',
    label: 'Start(0)'
  });
  cursorTime += rxBitSeconds;

  const rxSamples = [];
  rxSamples.push({ time: startSampleTime, sampledBit: startSampledBit, name: 'Start' });

  const rxSampledBits = [];
  for (let i = 0; i < rxDataSlots; i++) {
    const slotBegin = cursorTime;
    const slotEnd = cursorTime + rxBitSeconds;
    const sampleTime = slotBegin + 0.5 * rxBitSeconds;
    const b = getLineVoltageAtTime(sampleTime);

    let bitLabel = `D${i}`;
    if (i === 0) bitLabel = `D0 (LSB)`;
    else if (i === rxDataSlots - 1 && rxPadSlots === 0 && !rxHasParity) bitLabel = `D${i} (MSB)`;

    rxSampledBits.push(b);
    rxSamples.push({ time: sampleTime, sampledBit: b, name: `D${i}` });
    rxDisplayIntervals.push({
      startTime: slotBegin,
      endTime: slotEnd,
      bit: b,
      type: 'data',
      label: bitLabel
    });
    cursorTime += rxBitSeconds;
  }

  const rxPadBitsArray = [];
  for (let i = 0; i < rxPadSlots; i++) {
    const slotBegin = cursorTime;
    const slotEnd = cursorTime + rxBitSeconds;
    const sampleTime = slotBegin + 0.5 * rxBitSeconds;

    rxPadBitsArray.push(0);
    rxSamples.push({ time: sampleTime, sampledBit: 0, name: `Pad${i}` });
    rxDisplayIntervals.push({
      startTime: slotBegin,
      endTime: slotEnd,
      bit: 0,
      type: 'pad',
      label: `Pad(0)`
    });
    cursorTime += rxBitSeconds;
  }

  let rxParitySampledBit = null;
  if (rxHasParity) {
    const slotBegin = cursorTime;
    const slotEnd = cursorTime + rxBitSeconds;
    const sampleTime = slotBegin + 0.5 * rxBitSeconds;
    rxParitySampledBit = getLineVoltageAtTime(sampleTime);

    rxSamples.push({ time: sampleTime, sampledBit: rxParitySampledBit, name: 'Parity' });
    rxDisplayIntervals.push({
      startTime: slotBegin,
      endTime: slotEnd,
      bit: rxParitySampledBit,
      type: 'parity',
      label: 'Parity'
    });
    cursorTime += rxBitSeconds;
  }

  const stopSlotBegin = cursorTime;
  const stopSlotEnd = cursorTime + rxStopBits * rxBitSeconds;
  const stopSampleTime = stopSlotBegin + 0.5 * rxBitSeconds;

  // 속도가 같으면 스톱 비트는 항상 1로 읽힌다. 다를 때만 그 시각의 선로 값을 읽는다.
  const stopSampledBit = txBaud !== rxBaud ? getLineVoltageAtTime(stopSampleTime) : 1;

  rxSamples.push({ time: stopSampleTime, sampledBit: stopSampledBit, name: 'Stop' });
  rxDisplayIntervals.push({
    startTime: stopSlotBegin,
    endTime: stopSlotEnd,
    bit: stopSampledBit,
    type: 'stop',
    label: `Stop(${rxStopBits}b)`
  });
  cursorTime += rxStopBits * rxBitSeconds;

  let rxDecodedByte = 0;
  let rxRegisterBits = [];

  for (let i = 0; i < rxDataSlots; i++) {
    rxDecodedByte |= rxSampledBits[i] << i;
    rxRegisterBits.push(rxSampledBits[i]);
  }
  for (let i = 0; i < rxPadSlots; i++) rxRegisterBits.push(0);
  if (rxHasParity) rxRegisterBits.push(rxParitySampledBit !== null ? rxParitySampledBit : 0);

  let rxBinaryMsbFirst = '';
  for (let i = 7; i >= 0; i--) rxBinaryMsbFirst += rxRegisterBits[i];
  const rxHexStr = '0x' + rxDecodedByte.toString(16).toUpperCase().padStart(2, '0');

  // ④ 검사: Start가 0, Stop이 1이 아니면 프레이밍 오류(FE). 받은 데이터로 계산한 패리티와 받은 패리티 비트가 다르면 패리티 오류(PE).
  //    두 검사를 통과하면 값이 틀려도 받아들인다 — 이것이 "조용한 오류"가 생기는 이유다.
  let framingError = stopSampledBit !== 1 || startSampledBit !== 0;
  let parityError = false;
  let expectedParityBit = 0;

  if (rxHasParity) {
    expectedParityBit = computeParity(rxDecodedByte, rxDataSlots, rxParity);
    if (rxParitySampledBit !== expectedParityBit) parityError = true;
  }

  const hasReceiverError = framingError || parityError;
  const diagnosticTypes = [];
  if (framingError) diagnosticTypes.push('FRAMING_ERROR');
  if (parityError) diagnosticTypes.push('PARITY_ERROR');
  if (txBaud !== rxBaud) diagnosticTypes.push('BAUD_CONFIG_MISMATCH');
  if (txDataBits !== rxDataBits) diagnosticTypes.push('DATA_BITS_CONFIG_MISMATCH');
  if (txParity !== rxParity) diagnosticTypes.push('PARITY_CONFIG_MISMATCH');
  if (txStopBits !== rxStopBits) diagnosticTypes.push('STOP_BITS_CONFIG_MISMATCH');
  if (txEffectiveData !== rxDecodedByte) diagnosticTypes.push('DATA_MISMATCH');
  window.appDiagnosis?.recordRS232({
    session: 'RS232_MANUAL',
    source: streamObj ? 'RS232_STREAM' : 'MANUAL_UART',
    types: diagnosticTypes,
    raw:
      'TX 0x' + txEffectiveData.toString(16).toUpperCase().padStart(2, '0') + ' / RX ' + rxHexStr,
    evidence:
      'UART sampler: start=' +
      startSampledBit +
      ', stop=' +
      stopSampledBit +
      ', parityExpected=' +
      (rxHasParity ? expectedParityBit : 'N/A') +
      ', parityReceived=' +
      (rxHasParity ? rxParitySampledBit : 'N/A'),
    meta: {
      txBaud,
      rxBaud,
      txDataBits,
      rxDataBits,
      txParity,
      rxParity,
      txStopBits,
      rxStopBits,
      decoded: rxDecodedByte
    }
  });

  // ⑤ 기록 카드(터미널)와 파형
  addLog('1. LINE STATE', `선로 동기화 검출 완료 | 버스 전위 정상`, 'line');
  addLog(
    '2. RX REGISTER',
    `수신 시프트 레지스터 래칭 &rarr; <strong>${rxHexStr}</strong> [8-bit Reg: ${rxBinaryMsbFirst}]`,
    'reg'
  );

  let frameDescription = `프레임 구조: Start(0) + Data(${rxDataSlots}b: [${rxSampledBits.join('')}])`;
  if (rxPadSlots > 0)
    frameDescription += ` + ZeroPad(${rxPadSlots}b: [${rxPadBitsArray.join('')}])`;
  if (rxHasParity) frameDescription += ` + Parity(${rxParitySampledBit})`;
  frameDescription += ` + Stop(${rxStopBits}b)`;
  addLog('2-1. FRAME ARCH', frameDescription, 'pad');

  if (!hasReceiverError) {
    addLog(
      '3. RX EMULATOR',
      `수신 칩셋: 물리 에러 플래그(FE/PE) 없음 &rarr; <span style="color:#00e676; font-weight:bold;">NORMAL (ACK)</span>`,
      'emu'
    );
  } else {
    let errorDescriptions = [];
    if (framingError) errorDescriptions.push('Framing Error (스톱 비트 검출 실패)');
    if (parityError)
      errorDescriptions.push(
        `Parity Error (패리티 비트 불일치: 기대값 ${expectedParityBit} != 수신값 ${rxParitySampledBit})`
      );
    addLog(
      '3. RX HW FAULT',
      `<strong>[하드웨어 결함 검출]:</strong> ${errorDescriptions.join(' / ')} &rarr; 패킷 폐기(Drop)`,
      'fail'
    );
  }

  while (terminal.children.length > 40) terminal.removeChild(terminal.firstChild);

  finishExecution(sessionBox, rxHexStr, !hasReceiverError, framingError, parityError);
  manualScopeCache = { intervals: rxDisplayIntervals, totalTime: cursorTime, samples: rxSamples };
  startWaveformSweep(rxDisplayIntervals, cursorTime, rxSamples);

  return !hasReceiverError;
}

// ---------- 3. 터미널 기록과 파형 그리기 ----------
function addTerminalLog(tag, msg, level) {
  const terminal = document.getElementById('terminalLog');
  const card = document.createElement('div');
  card.className = `log-card card-${level}`;
  card.innerHTML = `<span class="tag-badge tag-${level}">${tag}</span><span>${msg}</span>`;
  terminal.appendChild(card);
  terminal.scrollTop = terminal.scrollHeight;

  while (terminal.children.length > 40) terminal.removeChild(terminal.firstChild);
}

function finishExecution(sessionBox, rxHexStr, rxOk, framingErr, parityErr) {
  const term = document.getElementById('terminalLog');
  term.appendChild(sessionBox);
  term.scrollTop = term.scrollHeight;

  document.getElementById('statusDecoded').innerText = rxHexStr;

  const statusFraming = document.getElementById('statusFraming');
  statusFraming.className = framingErr ? 'status-val-err' : 'status-val-ok';
  statusFraming.innerText = framingErr ? 'FE SET' : 'FE CLEAR';

  const statusParity = document.getElementById('statusParity');
  statusParity.className = parityErr ? 'status-val-err' : 'status-val-ok';
  statusParity.innerText =
    document.getElementById('rxParity').value === 'None'
      ? 'N/A (NONE)'
      : parityErr
        ? 'PE SET'
        : 'PE CLEAR';

  const statusRxHw = document.getElementById('statusRxHw');
  statusRxHw.className = rxOk ? 'status-val-ok' : 'status-val-err';
  statusRxHw.innerText = rxOk ? 'RX ACCEPTED' : 'RX NOT ACCEPTED';

  const badge = document.getElementById('commBadge');
  if (!isCableConnected || !rxOk) {
    badge.innerText = !isCableConnected ? 'LINE OPEN' : 'RX: NOT ACCEPTED';
    badge.style.color = 'var(--accent-red)';
    badge.style.background = 'rgba(255, 61, 113, 0.15)';
  } else {
    badge.innerText = 'RX: ACCEPTED';
    badge.style.color = 'var(--accent-green)';
    badge.style.background = 'rgba(0, 230, 118, 0.15)';
  }
}

function drawEmptyCanvas() {
  const canvas = document.getElementById('waveformCanvas');
  if (!canvas || canvas.width === 0) return;
  const ctx = canvas.getContext('2d');
  const pixelRatio = window.devicePixelRatio || 1;
  ctx.save();
  ctx.scale(pixelRatio, pixelRatio);
  const width = canvas.width / pixelRatio;
  const height = canvas.height / pixelRatio;
  ctx.clearRect(0, 0, width, height);

  ctx.strokeStyle = '#182030';
  ctx.beginPath();
  ctx.moveTo(80, 50);
  ctx.lineTo(width - 20, 50);
  ctx.moveTo(80, 100);
  ctx.lineTo(width - 20, 100);
  ctx.moveTo(80, 150);
  ctx.lineTo(width - 20, 150);
  ctx.stroke();

  ctx.fillStyle = '#6e7a91';
  ctx.font = '10px Consolas, monospace';
  ctx.fillText('Mark(1)', 25, 53);
  ctx.fillText('0V Ref', 25, 103);
  ctx.fillText('Space(0)', 25, 153);
  ctx.restore();
}

function drawFloatingWaveform() {
  const canvas = document.getElementById('waveformCanvas');
  if (!canvas || canvas.width === 0) return;
  const ctx = canvas.getContext('2d');
  const pixelRatio = window.devicePixelRatio || 1;
  ctx.save();
  ctx.scale(pixelRatio, pixelRatio);
  const width = canvas.width / pixelRatio;
  const height = canvas.height / pixelRatio;
  ctx.clearRect(0, 0, width, height);

  ctx.strokeStyle = '#ff3d71';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(80, 100);
  ctx.lineTo(width - 20, 100);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#ff80ab';
  ctx.font = '11px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('⚠️ OPEN LINE: NO CARRIER DETECTED (HIGH-Z FLOATING)', width / 2 + 30, 90);
  ctx.restore();
}

function startWaveformSweep(intervals, totalTime, samples, durationMs = SWEEP_DURATION_MS) {
  if (animFrameId) cancelAnimationFrame(animFrameId);
  currentDisplayIntervals = intervals;
  currentTotalDisplayTime = totalTime;
  currentDisplaySamples = samples;
  sweepProgress = 0.0;
  sweepStartTime = performance.now();

  function stepSweep(now) {
    const elapsed = now - sweepStartTime;
    sweepProgress = Math.min(1.0, elapsed / durationMs);
    renderWaveformFrame(sweepProgress);
    if (sweepProgress < 1.0) animFrameId = requestAnimationFrame(stepSweep);
    else animFrameId = null;
  }
  animFrameId = requestAnimationFrame(stepSweep);
}

function renderWaveformFrame(progress) {
  const canvas = document.getElementById('waveformCanvas');
  if (!canvas) return;
  const pixelRatio = window.devicePixelRatio || 1;
  // CSS dimensions change between direct/CSV modes. Never reuse stale
  // backing pixels: that was visually stretching the trace on each toggle.
  if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
    const w = Math.round(canvas.clientWidth * pixelRatio),
      h = Math.round(canvas.clientHeight * pixelRatio);
    if (Math.abs(canvas.width - w) > 1 || Math.abs(canvas.height - h) > 1) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  if (!canvas.width || !canvas.height) return;
  if (!currentDisplayIntervals?.length || !(currentTotalDisplayTime > 0)) {
    if (isCableConnected) drawEmptyCanvas();
    else drawFloatingWaveform();
    return;
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const width = canvas.width / pixelRatio;
  const height = canvas.height / pixelRatio;
  ctx.clearRect(0, 0, width, height);

  const paddingLeft = 80;
  const paddingRight = 20;
  const usableW = width - paddingLeft - paddingRight;
  const yHigh = 50;
  const yLow = 150;

  ctx.strokeStyle = '#182030';
  ctx.beginPath();
  ctx.moveTo(paddingLeft, yHigh);
  ctx.lineTo(width - paddingRight, yHigh);
  ctx.moveTo(paddingLeft, 100);
  ctx.lineTo(width - paddingRight, 100);
  ctx.moveTo(paddingLeft, yLow);
  ctx.lineTo(width - paddingRight, yLow);
  ctx.stroke();

  ctx.fillStyle = '#6e7a91';
  ctx.font = '10px Consolas, monospace';
  ctx.fillText('Mark(1)', 25, yHigh + 3);
  ctx.fillText('Space(0)', 25, yLow + 3);

  const totalTime = currentTotalDisplayTime * 1.05;
  function timeToX(t) {
    return paddingLeft + (t / totalTime) * usableW;
  }
  const curX = paddingLeft + progress * usableW;

  for (let i = 0; i < currentDisplayIntervals.length; i++) {
    const item = currentDisplayIntervals[i];
    const x1 = timeToX(item.startTime);
    const x2 = timeToX(item.endTime);
    if (x1 > curX) continue;
    const rx2 = Math.min(x2, curX);

    ctx.fillStyle =
      item.type === 'start'
        ? 'rgba(233,30,99,0.15)'
        : item.type === 'data'
          ? 'rgba(76,175,80,0.15)'
          : item.type === 'pad'
            ? 'rgba(2,136,209,0.2)'
            : item.type === 'parity'
              ? 'rgba(33,150,243,0.18)'
              : 'rgba(255,152,0,0.15)';
    ctx.fillRect(x1, 25, rx2 - x1, height - 45);

    if (curX >= (x1 + x2) / 2) {
      ctx.fillStyle =
        item.label.includes('LSB') ||
        item.label.includes('MSB') ||
        item.type === 'parity' ||
        item.type === 'pad'
          ? '#00d2ff'
          : '#90a4ae';
      ctx.font =
        item.label.includes('LSB') || item.label.includes('MSB')
          ? 'bold 8.5px Consolas, monospace'
          : '8px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(item.label, (x1 + x2) / 2, 20);

      ctx.font = 'bold 11px Consolas, monospace';
      ctx.fillStyle = item.bit === 1 ? '#00e676' : '#ff3d71';
      ctx.fillText(`${item.bit}`, (x1 + x2) / 2, 100 + (item.bit === 1 ? -16 : 20));
    }
  }

  ctx.beginPath();
  ctx.strokeStyle = '#00d2ff';
  ctx.lineWidth = 2.2;
  ctx.moveTo(timeToX(0), currentDisplayIntervals[0].bit === 1 ? yHigh : yLow);

  for (let i = 0; i < currentDisplayIntervals.length; i++) {
    const item = currentDisplayIntervals[i];
    const ty = item.bit === 1 ? yHigh : yLow;
    const x1 = timeToX(item.startTime);
    const x2 = timeToX(item.endTime);
    if (curX <= x1) break;
    ctx.lineTo(x1, ty);
    if (curX < x2) {
      ctx.lineTo(curX, ty);
      break;
    } else ctx.lineTo(x2, ty);
  }
  ctx.stroke();

  for (let j = 0; j < currentDisplaySamples.length; j++) {
    const s = currentDisplaySamples[j];
    const sx = timeToX(s.time);
    const sy = s.sampledBit === 1 ? yHigh : yLow;
    if (sx > curX) continue;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#00d2ff';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  ctx.restore();
}

// Flight and manual RS-232 share exactly the same legacy 8N1 scope renderer.
// Render only verified UART receiver evidence and never change the manual controls.
let offlineScopeRestore = null;
let manualScopeCache = null;
window.appRestoreUartScope = function () {
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (offlineScopeRestore) {
    [currentDisplayIntervals, currentTotalDisplayTime, currentDisplaySamples] = offlineScopeRestore;
    offlineScopeRestore = null;
  }
  // The last actual Direct input trace must survive visiting CSV replay.
  if (manualScopeCache) {
    currentDisplayIntervals = manualScopeCache.intervals;
    currentTotalDisplayTime = manualScopeCache.totalTime;
    currentDisplaySamples = manualScopeCache.samples;
  }
  renderWaveformFrame(1);
};
window.appSyncUartScope = function () {
  renderWaveformFrame(1);
};
window.appDrawVerifiedUartFrame = function (frame) {
  const canvas = document.getElementById('waveformCanvas');
  if (!canvas || !canvas.width || !frame || !frame.intervals?.length) return false;
  if (frame.offline && !offlineScopeRestore)
    offlineScopeRestore = [currentDisplayIntervals, currentTotalDisplayTime, currentDisplaySamples];
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  currentDisplayIntervals = frame.intervals;
  currentTotalDisplayTime = frame.totalTime;
  currentDisplaySamples = frame.samples;
  // Reveal only verified receiver bits from left to right. This is a visual
  // inspection sweep, NOT a change to UART baud rate or replay timestamps.
  if (frame.offline || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    renderWaveformFrame(1);
  } else {
    startWaveformSweep(frame.intervals, frame.totalTime, frame.samples, 240);
  }
  return true;
};

function clearResults() {
  sessionCounter = 0;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  document.getElementById('terminalLog').innerHTML =
    `<div class="log-card card-sys"><span class="tag-badge tag-sys">RESET</span><span>에뮬레이터 로그 및 캔버스가 초기화되었습니다.</span></div>`;
  if (isCableConnected) drawEmptyCanvas();
  else drawFloatingWaveform();
}

function resizeAllCanvases() {
  const pixelRatio = window.devicePixelRatio || 1;
  const wCanvas = document.getElementById('waveformCanvas');
  if (wCanvas && wCanvas.clientWidth > 0) {
    wCanvas.width = wCanvas.clientWidth * pixelRatio;
    wCanvas.height = wCanvas.clientHeight * pixelRatio;
  }
  if (isCableConnected) drawEmptyCanvas();
  else drawFloatingWaveform();
  window.appFlightUartScopeRefresh?.(true);
}
