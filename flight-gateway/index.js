// Wires the CAN lab, Data Hub and Flight GCS screens together (initFlightGateway). Logic lives in can/, core/, ui/.
import { canSilent, canSilentNote as silentCanNote } from '../modules/common/silent-fault.mjs';
import { decodeObservedCanWire as chartRxWire } from './can/observed-rx.js';
import { decode as chartDbcDecode, messages as chartMessages } from './gateway/dbc-codec.js';
import { installRs232ResponsiveLayout } from './ui/rs232-responsive.js';
import { initDiagnosticPractice } from './ui/diagnostic-practice.js';
import { renderCanWorkspace } from './ui/can-workspace.js';
import {
  captureReplaySettings,
  exportReplaySettings,
  importReplaySettings,
  seekSourceRow,
  replaySnapshot
} from './core/replay-controller.js';
import { archiveAttempts } from './ui/error-archive.js';
import { configureFlightBus } from './core/can-session-controls.js';
import { initLiveOverlay } from './ui/live-api.js';
import { CanBusEmulator } from './can/bus.js';
import { getCanLesson, summarizeCanEvidence } from './can/protocol-lessons.js';
import {
  snapshotCanCounters,
  buildCanPracticeObservation,
  decorateCanPracticeMonitor
} from './ui/can-education-panel.js';
import {
  validateManualInput,
  txMarkup,
  busMarkup,
  injectPendingUartFault,
  uartControlsMarkup
} from './ui/can-lab.js';
import { mountCanBinaryEditor } from './ui/can-binary-editor.js';
import { FlightUartOnly } from './core/flight-uart-only.js';
import { drawFlightUartWaveform, legacyFrameFromEvidence } from './ui/flight-uart-waveform.js';
import { paintFlightRxMonitor } from './ui/rs232-flight-monitor.js';
import { initDataHub, getRegisteredDataset } from './ui/data-hub.js';
import { ROUTES, requireRoute } from './data/route-policy.js';
import { createFrame, receiveFrame, observeAck } from './can/frame.js';
import { parseFlightCSV } from './data/flight-csv-parser.js';
import { FlightSimulator } from './core/simulator.js';
import { DirectDBCSimulator } from './core/direct-dbc-simulator.js';
import { CanCsvSimulator, canCsvRows } from './core/can-csv-receiver.js';
import { aisReceive } from './core/uart-recovery.js';
import { aisSenderRecords } from './ui/record-inspector.js';
import { hex, messages } from './ui/helpers.js';
import { compareFlightRoutes } from './core/route-compare.js';
import { gcsSnapshot } from './ui/gcs-state.js';
import { inspectFlightRows } from './ui/app-fault-detection.mjs';
import { flightGcsFrame, flightGcsBasic, flightGcsSide } from './ui/flight-gcs.js';
import {
  updateFlightMap,
  releaseFlightMap,
  flightHistorySelection,
  resetFlightHistorySelection
} from './ui/flight-map.js';
import { formatHistoryTime, formatFlightReplayPosition } from './ui/flight-history.js';
let uartSim = null,
  sim = null,
  timer = null,
  active = 'bus',
  speed = 1,
  uartPlaybackRate = 0.05,
  selected = null,
  playCursor = 0;
let gcsView = 'basic',
  compareReport = null;
let flightSourceQuality = null;
let route = 'RS232_GATEWAY',
  currentSession = null;
const sessionArchive = [];
let sessionCounter = 0;
function archiveCurrent() {
  if (currentSession) {
    window.appDiagnosis?.archiveSession(currentSession?.session_id);
    sessionArchive.push(currentSession);
    if (sessionArchive.length > 20) sessionArchive.shift();
  }
}
function newSession(kind, datasetId = null) {
  archiveCurrent();
  resetFlightHistorySelection();
  compareReport = null;
  currentSession = {
    session_id: `local-${++sessionCounter}`,
    route: kind,
    dataset_id: datasetId,
    bus: { frames: [], tec: { FCC: 0, PWR: 0 }, rec: { FCC: 0, PWR: 0 } },
    trace: [],
    clockUs: 0
  };
  route = kind;
  return currentSession;
}
function gatewayDataset(kind = ROUTES.RS232_GATEWAY) {
  const id =
    kind === ROUTES.RS232_GATEWAY && ['FLIGHT_UART', 'RS232_GATEWAY'].includes(route)
      ? currentSession?.dataset_id
      : null;
  return requireRoute(getRegisteredDataset(id), kind);
}
function inspectSelectedFlightSource(dataset) {
  const rows = parseFlightCSV(dataset.text);
  flightSourceQuality = {
    datasetId: dataset.dataset_id,
    filename: dataset.file?.name || dataset.filename || 'Flight CSV',
    events: inspectFlightRows(rows)
  };
  return rows;
}
function startFlightUart(id) {
  const d = requireRoute(getRegisteredDataset(), ROUTES.FLIGHT_UART, id);
  pause();
  newSession('FLIGHT_UART', d.dataset_id);
  currentSession.dataset_name = d.filename;
  sim = null;
  uartSim = new FlightUartOnly(inspectSelectedFlightSource(d));
  currentSession.uartSim = uartSim;
  playCursor = 0;
  window.setInputMode?.('stream');
  window.appSelectRs232StreamKind?.('flight');
  render();
}
function runGateway() {
  try {
    const d = gatewayDataset();
    pause();
    window.appSelectRs232StreamKind?.('flight');
    window.setInputMode?.('stream');
    const previousUart =
      route === 'FLIGHT_UART' && currentSession?.dataset_id === d.dataset_id ? uartSim : null;
    newSession('RS232_GATEWAY', d.dataset_id);
    inspectSelectedFlightSource(d);
    currentSession.dataset_name = d.filename;
    uartSim = null;
    load(d.text);
    applyFlightControls();
    if (previousUart) sim.adoptVerifiedUart(previousUart);
    playCursor = sim.simUs / 1e6;
    window.switchMainTab('can');
    render();
    if (sim.index < sim.rows.length || sim.deliveries?.length) {
      play();
    }
  } catch (e) {
    alert(e.message);
  }
}
// CAN CSV -> virtual CAN bus -> GCS. The CSV is the frame log itself; no flight-record conversion.
function startCanCsvGcs(text, filename, datasetId = null) {
  pause();
  newSession('CAN_CSV', datasetId);
  currentSession.dataset_name = filename;
  flightSourceQuality = null;
  uartSim = null;
  sim = new CanCsvSimulator(canCsvRows(text), { sessionId: currentSession.session_id });
  currentSession.sim = sim;
  applyFlightControls();
  selected = null;
  playCursor = 0;
  render();
}
// Flight GCS plays the CSV the CAN lab is using (same file, from the lab's current position).
function labCanCsv() {
  const lab = window.appDiagnosis?.replayOf?.('CAN');
  return lab?.rows?.[0]?.checksum_profile === 'FLIGHT_CAN_DBC' ? lab : null;
}
function noFlightCsvReason() {
  const lab = window.appDiagnosis?.replayOf?.('CAN');
  return lab
    ? `CAN 실습 CSV ${lab.filename}에는 비행 DBC(flight_can.dbc) 프레임이 없어 비행 계기로 표시하지 않습니다 · CAN 실습에서 재생·진단하세요`
    : 'Data Hub에서 CAN CSV를 고르고 CAN 실습을 연 뒤 ▶을 누르세요';
}
function adoptLabCanCsv() {
  const lab = labCanCsv();
  if (!lab || (route === 'CAN_CSV' && currentSession?.dataset_name === lab.filename)) return false;
  startCanCsvGcs(lab.text, lab.filename);
  if (lab.cursor > 0 && lab.cursor < lab.rows.length - 1) seekReplay(lab.cursor);
  return true;
}
// AIS Radar plays what the RS-232 lab's CSV delivers: accepted sentences plus re-requested ones.
async function aisFromRs232Lab() {
  const lab = window.appDiagnosis?.replayOf?.('RS-232');
  if (!String(lab?.rows?.[0]?.sentence || '').startsWith('$AIS,')) return null;
  return { name: lab.filename, ...aisReceive(lab.rows, await aisSenderRecords()) };
}
function runDirect() {
  try {
    const d = gatewayDataset(ROUTES.DIRECT_DBC_CAN);
    pause();
    newSession('DIRECT_DBC_CAN', d.dataset_id);
    inspectSelectedFlightSource(d);
    uartSim = null;
    pause();
    sim = new DirectDBCSimulator(parseFlightCSV(d.text), { sessionId: currentSession.session_id });
    applyFlightControls();
    sim.runAll();
    currentSession.sim = sim;
    selected = null;
    el('ui-summary').textContent =
      `Direct DBC reference · ${sim.rows.length} rows · NO UART RX EVIDENCE`;
    currentSession.bus.frames = sim.frames.slice();
    currentSession.clockUs = sim.simUs;
    render();
  } catch (e) {
    alert(e.message);
  }
}
let highlightBit = null,
  scopeStart = 0;
// Presentation only: never changes the CAN bus simulation or controller counters.
let latestCanPractice = null;
function manualBus() {
  if (!currentSession.manualBus) {
    const bus = new CanBusEmulator({
      bitrate: Number(el('ui-manual-bitrate').value),
      sessionId: currentSession.session_id
    });
    bus.registerNode('TX_A', { filter: () => false });
    bus.registerNode('TX_B', { isListenOnly: true, filter: () => false });
    bus.registerNode('RX', { filter: () => !el('ui-filter')?.checked });
    currentSession.manualBus = bus;
  }
  const bus = currentSession.manualBus;
  bus.bitrate = Number(el('ui-manual-bitrate').value);
  bus.bitTimeUs = 1e6 / bus.bitrate;
  const rx = bus.nodes instanceof Map ? bus.nodes.get('RX') : bus.nodes?.RX;
  if (rx) {
    rx.isListenOnly = el('ui-listen').checked;
    rx.filter = () => !el('ui-filter')?.checked;
  }
  return bus;
}
function manualSend(mode = 'single') {
  latestCanPractice = null;
  try {
    const lessonStatus = el('ui-lesson-evidence');
    if (lessonStatus) {
      lessonStatus.removeAttribute('data-matched');
      lessonStatus.textContent = '실제 CAN 버스 시험 처리 중...';
    }
    const input = validateManualInput(
      el('ui-manual-id').value,
      el('ui-manual-dlc').value,
      el('ui-manual-hex').value,
      el('ui-manual-bitrate').value
    );
    if (mode === 'arbitrate')
      validateManualInput(
        el('ui-node-b-id').value,
        el('ui-manual-dlc').value,
        el('ui-manual-hex').value,
        el('ui-manual-bitrate').value
      );
    if (route !== 'MANUAL_CAN') {
      pause();
      newSession('MANUAL_CAN');
      sim = null;
      uartSim = null;
    }
    const silent = canSilent(
        input.bytes,
        mode === 'single' ? el('ui-silent-fault')?.value : 'NONE'
      ),
      bus = manualBus(),
      frame = createFrame(input.id, silent.sent),
      fault = el('ui-fault').value || null,
      options = {
        fault,
        startUs: currentSession.clockUs,
        retryLimit: Math.max(0, Math.min(3, Number(el('ui-retry').value) || 0))
      };
    bus.nodes.get('TX_B').isListenOnly = mode !== 'arbitrate';
    const before = bus.attempts.length;
    const transmission = { nodeId: 'TX_A', frame, sessionId: currentSession.session_id };
    if (mode === 'arbitrate')
      bus.transmitBatch(
        [
          transmission,
          {
            nodeId: 'TX_B',
            frame: createFrame(Number(el('ui-node-b-id').value), input.bytes),
            sessionId: currentSession.session_id
          }
        ],
        options
      );
    else if (mode === 'busoff') {
      for (let i = 0; i < 32; i++)
        bus.transmit(transmission, { ...options, fault: 'BIT_ERROR', retryLimit: 0 });
    } else bus.transmitBatch([transmission], options);
    for (const a of bus.attempts.slice(before)) {
      const f = a.frame || frame;
      currentSession.bus.frames.push({
        ...a,
        id: f.id ?? input.id,
        bytes: f.data || input.bytes,
        source: a.nodeId || 'TX_A',
        timeUs: a.startUs,
        endUs: a.endUs,
        bits: f.wire.length,
        stuffedBits: f.wire.filter(b => b.stuff).length,
        crc: f.crc,
        frame: f,
        bitrate: input.bitrate,
        delivered: !!a.ok && !!a.acked && !!a.accepted,
        attempt_id: a.attemptId || a.attempt_id || currentSession.bus.frames.length + 1
      });
      currentSession.clockUs = Math.max(currentSession.clockUs, a.endUs || 0);
    }
    selected =
      mode === 'arbitrate'
        ? Math.max(0, currentSession.bus.frames.length - (bus.attempts.length - before))
        : currentSession.bus.frames.length - 1;
    highlightBit = null;
    scopeStart = 0;
    if (mode === 'arbitrate') {
      const lost = bus.events.filter(x => x.type === 'ARBITRATION_LOST').at(-1);
      if (Number.isInteger(lost?.bitIndex)) scopeStart = Math.floor(lost.bitIndex / 24) * 24;
    }
    el('ui-manual-result').textContent =
      `MANUAL_CAN · ${bus.attempts.length - before} actual bus attempt(s) · Flight GCS isolated` +
      silentCanNote(
        input.bytes,
        silent,
        bus.attempts.slice(before).some(a => a.ok && a.acked && a.accepted)
      );
    render();
  } catch (e) {
    el('ui-manual-result').textContent = 'INVALID / TX BLOCKED: ' + e.message;
  }
}
function runCanLesson(id) {
  const lesson = getCanLesson(id),
    status = el('ui-lesson-evidence');
  if (!lesson) {
    if (status) status.textContent = '알 수 없는 CAN 시나리오';
    return;
  }
  try {
    for (const [name, val] of [
      ['ui-manual-id', lesson.idText],
      ['ui-manual-hex', lesson.hex],
      ['ui-manual-dlc', '2'],
      ['ui-manual-bitrate', '500000'],
      ['ui-node-b-id', lesson.nodeB || '0x080'],
      ['ui-fault', lesson.fault],
      ['ui-retry', '0']
    ])
      el(name).value = val;
    window.appSyncCanBinaryEditor?.();
    el('ui-listen').checked = lesson.listenOnly;
    el('ui-filter').checked = lesson.filterReject;
    // Changing protocol lessons must not propagate fault settings to Flight routes.
    el('ui-apply-flight').checked = false;
    const priorBus = route === 'MANUAL_CAN' ? currentSession?.manualBus : null;
    const attemptsBefore = priorBus?.attempts.length || 0,
      eventsBefore = priorBus?.events.length || 0;
    const beforeCounters = snapshotCanCounters(priorBus);
    manualSend(lesson.mode);
    if (route !== 'MANUAL_CAN' || !currentSession?.manualBus)
      throw Error('MANUAL_CAN 세션 생성 실패');
    const bus = currentSession.manualBus;
    const lessonAttempts = bus.attempts.slice(priorBus === bus ? attemptsBefore : 0);
    const lessonEvents = bus.events.slice(priorBus === bus ? eventsBefore : 0);
    const evidence = summarizeCanEvidence(id, lessonAttempts, lessonEvents);
    latestCanPractice = buildCanPracticeObservation(
      lesson,
      evidence,
      lessonAttempts,
      lessonEvents,
      beforeCounters,
      snapshotCanCounters(bus)
    );
    latestCanPractice.sessionId = currentSession.session_id;
    if (status) {
      status.replaceChildren();
      const heading = document.createElement('b');
      heading.textContent = lesson.label + ' · ' + evidence.summary;
      status.append(heading);
      const details = document.createElement('details');
      details.className = 'ui-lesson-details';
      if (!evidence.matched) details.open = true;
      const summary = document.createElement('summary');
      summary.textContent = '관측 근거 ' + evidence.facts.length + '항목 펼치기';
      details.append(summary);
      for (const f of evidence.facts) {
        const item = document.createElement('div');
        item.textContent = f;
        details.append(item);
      }
      status.append(details);
      status.dataset.matched = String(evidence.matched);
    }
    // Rebuild the CAN observation exactly once after evidence arrives. The shared
    // render() path provides the SAME observedFrame to the lesson CRC and waveform.
    // Avoid re-decorating a decorated DOM: it can lose CRC and nested history.
    lastCanPresentationKey = '';
    render();
  } catch (err) {
    if (status) {
      status.dataset.matched = 'false';
      status.textContent = '실습 실행 실패: ' + err.message;
    }
  }
}
function applyFlightControls() {
  configureFlightBus(sim, {
    enabled: !!el('ui-apply-flight')?.checked,
    fault: el('ui-fault')?.value,
    listenOnly: !!el('ui-listen')?.checked,
    reject: !!el('ui-filter')?.checked,
    retryLimit: el('ui-retry')?.value,
    seedEnabled: !!el('ui-seed-enabled')?.checked,
    seed: el('ui-seed')?.value,
    faultRate: el('ui-fault-rate')?.value
  });
}
function displayFrames() {
  return route === 'MANUAL_CAN' ? currentSession?.bus.frames || [] : sim?.frames || [];
}

const el = id => document.getElementById(id);
const fmt = (num, n = 2) => (Number.isFinite(num) ? Number(num).toFixed(n) : '—');
// B11: Reparent only the four optional tool panels into one viewport-bound modal.
// Do not clone the inputs: CAN bus/replay event handlers remain attached to originals.
function mountCanToolDialogs() {
  const ids = ['ui-advanced', 'diagnostic-practice', 'ui-replay-details', 'can-engineering'];
  document.getElementById('modal-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'modal-overlay';
  overlay.className = 'modal-overlay';
  overlay.hidden = true;
  overlay.innerHTML =
    '<div class="modal-dialog" role="dialog" aria-modal="true" aria-label="CAN advanced tools"><div class="modal-dialog-bar"><strong id="modal-title">CAN 실습 / 진단</strong><button type="button" id="modal-close" aria-label="닫기">✕ 닫기</button></div><div id="modal-dialog-content" class="modal-dialog-content"></div></div>';
  document.body.append(overlay);
  const host = overlay.querySelector('#modal-dialog-content');
  const close = overlay.querySelector('#modal-close');
  const state = new Map();
  let active = null;
  const dismiss = () => {
    if (active) active.open = false;
  };
  close.addEventListener('click', dismiss);
  overlay.addEventListener('click', ev => {
    if (ev.target === overlay) dismiss();
  });
  document.addEventListener('keydown', ev => {
    if (!active) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      dismiss();
    } else if (ev.key === 'Tab') {
      const focusable = [
        ...overlay.querySelectorAll(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex=\"-1\"])'
        )
      ].filter(node => node.getClientRects().length);
      if (!focusable.length) return;
      const first = focusable[0],
        last = focusable.at(-1);
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  });
  for (const id of ids) {
    const panel = el(id);
    if (!panel) continue;
    panel.addEventListener('toggle', () => {
      if (panel.open) {
        if (active && active !== panel) {
          active.open = false;
        }
        let record = state.get(panel);
        if (!record) {
          const marker = document.createComment('B11 panel location: ' + id);
          panel.parentNode.insertBefore(marker, panel);
          record = { marker };
          state.set(panel, record);
        }
        active = panel;
        host.append(panel);
        panel.classList.add('modal-panel');
        overlay.querySelector('#modal-title').textContent =
          panel.querySelector('summary')?.textContent.trim() || 'CAN 실습 / 진단';
        overlay.hidden = false;
        close.focus();
      } else {
        const record = state.get(panel);
        if (record?.marker?.parentNode)
          record.marker.parentNode.insertBefore(panel, record.marker.nextSibling);
        panel.classList.remove('modal-panel');
        if (active === panel) {
          active = null;
          overlay.hidden = true;
          panel.querySelector('summary')?.focus();
        }
      }
    });
  }
}

function markup() {
  el('view-can').innerHTML = `<div class="ui-shell can-shell layout-shell">
 <header class="ui-title layout-header"><div><h2>◇ Classical CAN 2.0A / Communication Emulator</h2><div class="ui-muted">가상 CAN 버스 · TX / RX 독립 · 3채널 파형</div></div><div class="layout-link"><span class="ui-status">● VIRTUAL CAN BUS</span></div></header>
 ${txMarkup()}<div id="ui-content"></div>
 <section class="ui-panel can-stream" aria-label="CAN 송신 및 Data Hub Stream 조작">
  <div class="can-mode-buttons"><button id="ui-focus-tx" class="ui-mode-selected">Direct Input</button><button id="ui-hub">Data Hub Stream</button></div>
  <div class="can-dataset" id="ui-route-label">Route: RS232_GATEWAY · NO SESSION</div>
  <div class="can-progress-track"><div id="can-progress" class="can-progress-fill"></div></div>
  <div class="can-play-buttons"><button id="ui-play">▶ 재생</button><button id="ui-stop">■ 정지</button><button id="ui-step">+1 행</button><button id="ui-reset">↺ 리셋</button><select id="ui-speed" aria-label="재생 속도"><option value="0.01">0.01×</option><option value="0.05">0.05×</option><option value="0.1">0.1×</option><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="5">5×</option><option value="10">10×</option><option value="60">60×</option><option value="300">300×</option></select></div>
  <div class="can-session"><label>경로/세션 <select id="ui-session-select"></select></label></div>
  <div id="ui-clock" class="ui-status">NO DATA</div><div id="ui-summary" class="ui-muted">Data Hub에서 Flight CSV 선택 또는 Gateway 전환</div>
 </section></div>`;
  el('ui-replay-host').innerHTML = replayMarkup();
  initDiagnosticPractice();
  wireReplayControls();
  mountCanToolDialogs();
  el('view-flight').innerHTML = flightMarkup();
  wireFlight();
  initLiveOverlay();
  el('ui-manual-send').onclick = () => manualSend();
  window.appSyncCanBinaryEditor = mountCanBinaryEditor(document);
  document
    .querySelectorAll('[data-can-lesson]')
    .forEach(b => (b.onclick = () => runCanLesson(b.dataset.canLesson)));
  el('ui-arbitrate').onclick = () => manualSend('arbitrate');
  el('ui-busoff').onclick = () => manualSend('busoff');
  el('ui-recover').onclick = () => {
    if (currentSession?.manualBus) {
      const b = currentSession.manualBus;
      b.requestRecovery('TX_A');
      b.observeRecessiveBits(128 * 11);
      render();
      el('ui-manual-result').textContent = 'Recovery sequence observed: 128 × 11 recessive bits';
    }
  };
  for (const id of ['ui-manual-id', 'ui-manual-dlc', 'ui-manual-hex', 'ui-manual-bitrate'])
    el(id).oninput = () => {
      try {
        validateManualInput(
          el('ui-manual-id').value,
          el('ui-manual-dlc').value,
          el('ui-manual-hex').value,
          el('ui-manual-bitrate').value
        );
        el('ui-manual-send').disabled = false;
        el('ui-manual-result').textContent = 'TX ready · MANUAL_CAN isolated';
      } catch (e) {
        el('ui-manual-send').disabled = true;
        el('ui-manual-result').textContent = e.message;
      }
    };
  el('ui-session-select').onchange = e => {
    const id = e.target.value;
    const session = [...sessionArchive, currentSession].find(x => x?.session_id === id);
    if (session && session !== currentSession) {
      pause();
      resetFlightHistorySelection();
      archiveCurrent();
      currentSession = session;
      const i = sessionArchive.indexOf(session);
      if (i >= 0) sessionArchive.splice(i, 1);
      route = session.route;
      sim = session.sim || null;
      uartSim = session.uartSim || null;
      syncFlightSettings();
      playCursor =
        (route === 'FLIGHT_UART' ? uartSim?.simUs : sim?.simUs || currentSession.clockUs || 0) /
        1e6;
      selected = null;
      scopeStart = 0;
      render();
    }
  };
  el('ui-hub').onclick = () => window.switchMainTab('datahub');
  el('ui-focus-tx').onclick = () => {
    document.querySelector('.ui-manual-editor').open = true;
    el('ui-binary-id').focus();
  };
  el('ui-stop').onclick = () => {
    pause();
    render();
  };
  el('ui-play').onclick = toggle;
  el('ui-step').onclick = () => {
    pause();
    if (route === 'FLIGHT_UART' && uartSim) {
      uartSim.next();
      render();
    } else if (sim && route !== 'MANUAL_CAN') {
      applyFlightControls();
      sim.next();
      render();
    }
  };
  el('ui-reset').onclick = () => {
    pause();
    if (route === 'MANUAL_CAN') {
      currentSession.bus.frames = [];
      currentSession.manualBus = null;
      currentSession.clockUs = 0;
      selected = null;
    } else if (route === 'FLIGHT_UART') uartSim?.reset();
    else sim?.reset();
    selected = null;
    highlightBit = null;
    scopeStart = 0;
    playCursor = 0;
    render();
  };
  el('ui-speed').onchange = e => {
    speed = Number(e.target.value);
    if (timer) {
      pause();
      play();
    }
  };
  render();
}

function replayEngine() {
  return route === 'FLIGHT_UART' ? uartSim : route === 'MANUAL_CAN' ? null : sim;
}
function replayMarkup() {
  return `<details id="ui-replay-details" class="ui-panel ui-replay-details"><summary>Replay / Seek / settings JSON</summary><div class="ui-actions"><label>Consumed source rows<input id="ui-seek-row" type="number" min="0" value="0" step="1"></label><button id="ui-seek-apply">Seek / reconstruct RX</button><span id="ui-replay-status" class="ui-muted" role="status">NO SESSION</span></div><p class="ui-muted">0 = reset, N = N개 원본 행 처리. UART wire / receiver / CAN bus / GCS를 처음부터 재구성하며 pending 수신은 그대로 남습니다. Seeded faults는 Flight opt-in에서만 source row + CAN ID별로 적용됩니다.</p><label class="ui-settings-label">Settings JSON · paste to restore the selected route<textarea id="ui-settings-json" rows="4" spellcheck="false" aria-label="Flight replay settings JSON"></textarea></label><div class="ui-actions"><button id="ui-settings-save">Save / download settings JSON</button><button id="ui-settings-apply">Apply pasted settings + reconstruct</button></div></details>`;
}
function syncFlightSettings() {
  const engine = replayEngine();
  if (!engine?.bus) return;
  const c = captureReplaySettings(engine).can;
  for (const [id, key] of [
    ['ui-apply-flight', 'enabled'],
    ['ui-listen', 'listenOnly'],
    ['ui-filter', 'reject'],
    ['ui-seed-enabled', 'seedEnabled']
  ])
    el(id).checked = c[key];
  for (const [id, key] of [
    ['ui-fault', 'fault'],
    ['ui-retry', 'retryLimit'],
    ['ui-seed', 'seed'],
    ['ui-fault-rate', 'faultRate']
  ])
    el(id).value = c[key];
}
function seekReplay(row) {
  const engine = replayEngine();
  if (!engine) throw Error('Flight replay session required');
  pause();
  resetFlightHistorySelection();
  seekSourceRow(engine, Number(row));
  selected = null;
  highlightBit = null;
  scopeStart = 0;
  playCursor = engine.simUs / 1e6;
  render();
}
function renderReplayControls() {
  const engine = replayEngine(),
    input = el('ui-seek-row');
  if (!input) return;
  input.max = engine?.rows.length || 0;
  if (document.activeElement !== input) input.value = engine?.index || 0;
  for (const id of ['ui-seek-row', 'ui-seek-apply', 'ui-settings-save', 'ui-settings-apply'])
    el(id).disabled = !engine;
  el('ui-replay-status').textContent = engine
    ? `${route} · ${engine.index}/${engine.rows.length} source rows · deterministic RX reconstruction`
    : 'Flight CSV 세션을 Data Hub에서 선택하세요.';
}
function wireReplayControls() {
  const showError = e => (el('ui-replay-status').textContent = 'REPLAY ERROR: ' + e.message);
  el('ui-seek-apply').onclick = () => {
    try {
      applyFlightControls();
      seekReplay(el('ui-seek-row').value);
    } catch (e) {
      showError(e);
    }
  };
  el('ui-settings-save').onclick = () => {
    try {
      applyFlightControls();
      const json = exportReplaySettings(replayEngine());
      el('ui-settings-json').value = json;
      const a = document.createElement('a'),
        url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.href = url;
      a.download = 'flight-replay-settings.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      showError(e);
    }
  };
  el('ui-settings-apply').onclick = () => {
    try {
      const engine = replayEngine(),
        row = engine.index;
      importReplaySettings(engine, el('ui-settings-json').value);
      syncFlightSettings();
      seekReplay(row);
    } catch (e) {
      showError(e);
    }
  };
  for (const id of [
    'ui-apply-flight',
    'ui-fault',
    'ui-listen',
    'ui-filter',
    'ui-retry',
    'ui-seed-enabled',
    'ui-seed',
    'ui-fault-rate'
  ])
    el(id).addEventListener('change', () => applyFlightControls());
  window.appFlightReplay = {
    seek: row => {
      seekReplay(row);
      return replaySnapshot(replayEngine());
    },
    snapshot: () => replaySnapshot(replayEngine()),
    exportSettings: () => exportReplaySettings(replayEngine()),
    importSettings: json => {
      const engine = replayEngine(),
        row = engine.index;
      importReplaySettings(engine, json);
      syncFlightSettings();
      seekReplay(row);
      return replaySnapshot(engine);
    }
  };
}

function load(csv) {
  try {
    pause();
    const rows = parseFlightCSV(csv);
    sim = new FlightSimulator(rows, { sessionId: currentSession?.session_id });
    if (currentSession) currentSession.sim = sim;
    selected = null;
    playCursor = 0;
    el('ui-summary').textContent =
      `${rows.length.toLocaleString()} source rows · ${fmt(rows[0].t_s)}–${fmt(rows.at(-1).t_s)}s · original timestamps`;
    render();
  } catch (e) {
    el('ui-summary').textContent = 'CSV ERROR: ' + e.message;
    syncLegacyStreamUi();
  }
}
function play() {
  const engine = route === 'FLIGHT_UART' ? uartSim : sim;
  if (engine && route !== 'FLIGHT_UART') applyFlightControls();
  if (!engine || route === 'MANUAL_CAN' || timer) return;
  if (engine.index >= engine.rows.length) {
    if (route === 'FLIGHT_UART') engine.flush();
    else
      engine.processThrough(
        Math.max(engine.simUs, ...engine.pending.map(e => e.time), engine.busFreeUs)
      );
    render();
    return;
  }
  let last = performance.now();
  playCursor = Math.max(playCursor, engine.simUs / 1e6);
  timer = setInterval(() => {
    const now = performance.now();
    const activeRate = route === 'FLIGHT_UART' ? uartPlaybackRate : speed;
    playCursor += ((now - last) / 1000) * activeRate;
    const target = playCursor;
    last = now;
    let n = 0;
    while (
      engine.index < engine.rows.length &&
      engine.rows[engine.index].t_s <= target &&
      n++ < 3000
    )
      engine.next();
    if (engine.index >= engine.rows.length) {
      if (route === 'FLIGHT_UART') engine.flush();
      else
        engine.processThrough(
          Math.max(engine.simUs, ...engine.pending.map(e => e.time), engine.busFreeUs)
        );
      pause();
    }
    render();
  }, 50);
  el('ui-play').textContent = 'Ⅱ 일시정지';
  syncLegacyStreamUi();
}
function pause() {
  if (timer) clearInterval(timer);
  timer = null;
  if (el('ui-play')) el('ui-play').textContent = '▶ 재생';
  syncLegacyStreamUi();
}
function toggle() {
  timer ? pause() : play();
}
function gcsData(id) {
  return gcsSnapshot(route === 'FLIGHT_UART' ? uartSim : sim, route, id);
}
function gcsLabel() {
  return route === 'FLIGHT_UART' ? 'UART RX' : 'CAN RX';
}
function quality(id) {
  const q = gcsData(id);
  return [
    q.validity,
    q.validity === 'VALID' ? 'ui-status' : q.validity === 'STALE' ? 'ui-warn' : 'ui-error'
  ];
}
function metric(id, key, label, unit, digits = 2) {
  const snapshot = gcsData(id);
  const s = snapshot.validity === 'INVALID' ? null : snapshot.signal,
    v = s?.[key],
    [q, cls] = quality(id);
  return `<div class="ui-panel"><h3>${label}</h3><div class="ui-metric">${v === undefined ? '—' : fmt(v, digits)} <small style="font-size:12px">${unit}</small></div><div class="ui-muted">${gcsLabel()} ${route === 'FLIGHT_UART' ? ['ATT', 'AIR', 'GPS', 'GPS', 'PWR'][[16, 32, 48, 64, 80].indexOf(id)] : '0x' + id.toString(16).padStart(3, '0').toUpperCase()} · ${s ? fmt(s.receivedUs / 1e6, 3) + 's' : 'NO RX'}</div><div class="${cls}">${q}${s ? ' · age ' + fmt(snapshot.ageSeconds, 2) + 's' : ''}</div></div>`;
}
function gcs() {
  return `<div class="ui-grid">${metric(16, 'ROLL', 'Roll', '°')}${metric(16, 'PITCH', 'Pitch', '°')}${metric(16, 'YAW', 'Yaw', '°')}${metric(16, 'HEADING', 'Heading', '°', 1)}${metric(32, 'AIRSPEED', 'Airspeed', 'm/s')}${metric(32, 'GROUNDSPEED', 'Groundspeed', 'm/s')}${metric(32, 'CLIMB', 'Climb rate', 'm/s')}${metric(32, 'THROTTLE', 'Throttle', '%', 0)}${metric(48, 'ALT_MSL', 'MSL Altitude', 'm')}${metric(48, 'ALT_REL', 'Relative Altitude', 'm')}${metric(64, 'LAT', 'Latitude', '°', 7)}${metric(64, 'LON', 'Longitude', '°', 7)}${metric(32, 'GPS_FIX', 'GPS Fix', '', 0)}${metric(80, 'GPS_SATS', 'GPS Satellites', '', 0)}${metric(80, 'BATT_V', 'Battery Voltage', 'V')}${metric(80, 'BATT_A', 'Battery Current', 'A')}${metric(80, 'BATT_PCT', 'Battery', '%', 0)}</div><div class="ui-panel" style="margin-top:10px"><div class="ui-muted">Airspeed: estimated / not pitot-verified (원본 자료에서 ground speed 복제). 음수 고도는 원본 부호 유지. 표시 값은 검증된 ${gcsLabel()} 디코딩 결과만 사용.</div></div>`;
}
function miniPfd() {
  const aq = gcsData(16),
    bq = gcsData(32),
    att = aq.validity === 'INVALID' ? null : aq.signal,
    air = bq.validity === 'INVALID' ? null : bq.signal;
  const aok = att && Number.isFinite(att.ROLL) && Number.isFinite(att.PITCH),
    hok = att && Number.isFinite(att.HEADING);
  const sp = air && Number.isFinite(air.AIRSPEED);
  return `<div class="ui-panel ui-mini-pfd"><h3>PFD / ${gcsLabel()} · 간략 계기 <span class="${aq.validity === 'VALID' ? 'ui-status' : 'ui-warn'}">${aq.validity}${aq.signal ? ' · age ' + fmt(aq.ageSeconds, 2) + 's' : ''}</span></h3><div class="ui-pfd-row"><div class="ui-attitude" style="--roll:${aok ? att.ROLL : 0}deg;--pitch:${aok ? att.PITCH : 0}px"><div class="ui-horizon"><div class="ui-horizon-sky"></div><div class="ui-horizon-earth"></div></div><div class="ui-attitude-cross">${aok ? '＋' : '<small style="font-size:12px">NO DATA</small>'}</div></div><div class="ui-pfd-details"><div>ROLL / PITCH <b>${aok ? `${fmt(att.ROLL, 1)}° / ${fmt(att.PITCH, 1)}°` : 'NO DATA'}</b></div><div class="ui-heading-row"><svg class="ui-compass" viewBox="0 0 50 50" role="img" aria-label="Heading compass ${hok ? att.HEADING : 0} degrees"><circle cx="25" cy="25" r="21" fill="#0a1828" stroke="#678aa2"/><text x="25" y="10" text-anchor="middle" fill="#a4cce4" font-size="8">N</text><path d="M25 13 L20 32 L25 29 L30 32 Z" fill="${hok ? '#67dfef' : '#687580'}" transform="rotate(${hok ? att.HEADING : 0} 25 25)"/></svg>HEADING <b>${hok ? `${fmt(att.HEADING, 1)}°` : 'NO DATA'}</b></div><div>AIRSPEED <b>${sp ? `${fmt(air.AIRSPEED, 2)} m/s` : 'NO DATA'}</b> <small>${bq.validity}</small></div><div class="ui-muted">각 계기는 검증된 ${gcsLabel()} 상태별로 갱신 · 추정 공기속도</div></div></div></div>`;
}
function basic() {
  return flightGcsBasic(gcsLabel());
}
function uartEngine() {
  return route === 'FLIGHT_UART' ? uartSim : route === 'RS232_GATEWAY' ? sim : null;
}
function uart() {
  return `<section class="ui-panel"><h3>Flight UART / Gateway · 실제 RX 실험</h3>${uartControlsMarkup(uartEngine())}</section>`;
}
function renderUartControls() {
  const host = el('can-uart-tools');
  if (host) {
    const engine = uartEngine();
    host.innerHTML = engine
      ? uartControlsMarkup(engine)
      : '<span class="ui-muted">UART 세션에서 채널 실습이 가능합니다.</span>';
  }
}
function wireUartControls() {
  const engine = uartEngine();
  if (!engine) return;
  document.querySelectorAll('[data-baud]').forEach(s => {
    s.onchange = () => {
      engine.channels[s.dataset.baud].baud = Number(s.value);
      render();
    };
  });
  document.querySelectorAll('[data-rx-follow]').forEach(
    c =>
      (c.onchange = () => {
        engine.channels[c.dataset.rxFollow].rxFollowTx = c.checked;
        render();
      })
  );
  document.querySelectorAll('[data-rx-baud]').forEach(
    s =>
      (s.onchange = () => {
        engine.channels[s.dataset.rxBaud].rxBaud = Number(s.value);
        render();
      })
  );
  document.querySelectorAll('[data-connect]').forEach(
    c =>
      (c.onchange = () => {
        engine.channels[c.dataset.connect].connected = c.checked;
        render();
      })
  );
  document.querySelectorAll('[data-uart-fault]').forEach(
    b =>
      (b.onclick = () => {
        pause();
        try {
          const host = b.closest('.ui-uart-controls,.ui-panel');
          const channel = host.querySelector('#ui-uart-fault-channel').value;
          injectPendingUartFault(engine, channel, b.dataset.uartFault);
        } catch (e) {
          engine.trace.push({
            stage: 'UART_FAULT_INJECTED',
            type: 'UI',
            fault: 'NOT_APPLIED',
            reason: e.message,
            outcome: e.message
          });
        }
        render();
      })
  );
  document.querySelectorAll('[data-uart-flush]').forEach(
    b =>
      (b.onclick = () => {
        pause();
        if (engine.flush) engine.flush();
        else
          engine.processThrough(
            Math.max(engine.simUs, ...engine.pending.map(e => e.time), engine.busFreeUs)
          );
        render();
      })
  );
}
function canWave() {
  const frames = displayFrames();
  const f = frames[selected ?? frames.length - 1];
  if (!f)
    return `<div class="ui-panel"><h3>CAN Physical Waveform · CAN_H / CAN_L / Vdiff</h3><div class="ui-muted">${route === 'FLIGHT_UART' ? '현재 FLIGHT_UART 세션은 CAN 버스를 사용하지 않습니다. Flight GCS에서 232 → CAN 전환을 선택하거나, 아래 수동 CAN TX를 실행하세요.' : 'CAN RX 프레임이 없습니다. 수신된 프레임을 선택하면 비트 엔진 wire 데이터로 표시합니다.'} · 이상화 전압 / 실측 아님</div></div>`;
  const bits = f.frame.wire.slice(0, 180),
    step = 9;
  const segments = bits.map((b, i) => {
    const x = i * step;
    const h = b.bit ? 2.5 : 3.5,
      l = b.bit ? 2.5 : 1.5,
      d = h - l;
    return { x, h, l, d, bit: b.bit, field: b.field };
  });
  const shape = (k, base, scale) =>
    segments.map((v, i) => `${i ? 'L' : 'M'}${v.x},${base - v[k] * scale}H${v.x + step}`).join(' ');
  return `<div class="ui-panel"><h3>CAN Physical Waveform · CAN_H / CAN_L / Vdiff</h3><div class="ui-muted">Frame 0x${f.id.toString(16).padStart(3, '0')} · ${f.bits}bit · ${fmt(f.timeUs / 1e6, 6)}s · 500kbps / 2µs per bit · 이상적 참조 전압 (측정 아님)</div><div class="ui-wave-scroll"><svg viewBox="0 0 ${Math.max(600, bits.length * step)} 175" width="${Math.max(600, bits.length * step)}" height="175" aria-label="CAN bus bit driven voltage waveform"><path d="${shape('h', 56, 12)}" fill="none" stroke="#ff9b50" stroke-width="2"/><path d="${shape('l', 112, 12)}" fill="none" stroke="#4ba8ff" stroke-width="2"/><path d="${shape('d', 157, 12)}" fill="none" stroke="#4ee9ac" stroke-width="2"/>${segments
    .filter((v, i) => i === 0 || bits[i].field !== bits[i - 1].field)
    .map(v => `<text x="${v.x}" y="12" fill="#9ba9c5" font-size="8">${v.field}</text>`)
    .join(
      ''
    )}</svg></div><div class="ui-muted">주황 CAN_H (recessive 2.5 V / dominant 3.5 V) · 파랑 CAN_L (2.5 / 1.5 V) · 초록 Vdiff (0 / 2 V) · 필드 경계는 bit trace 기준</div></div>`;
}
function bus() {
  return busMarkup(displayFrames(), {
    route,
    selected,
    highlight: highlightBit,
    bus: route === 'MANUAL_CAN' ? currentSession?.manualBus : sim?.bus,
    clockUs: route === 'MANUAL_CAN' ? currentSession?.clockUs : sim?.simUs
  });
}
function timeline() {
  const frames = displayFrames();
  let frame = frames[selected ?? frames.length - 1];
  if (!frame)
    return '<div class="ui-panel">선택된 CAN 프레임이 없습니다. 데이터를 재생하세요.</div>';
  const f = frame;
  return `<div class="ui-panel"><table class="ui-table"><tr><th>Selected DLC</th><td>${f.bytes.length}</td></tr></table><h3>Frame ${messages[frame.id]?.name || 'MANUAL'} · 0x${frame.id.toString(16)} · CRC 0x${frame.crc.toString(16).toUpperCase()}</h3><div class="ui-muted">SOF → arbitration → control → data → CRC → ACK → EOF → IFS. 오렌지 = inserted stuff bits, 실측 전압 아님</div><div style="overflow:auto;max-height:370px;margin-top:12px">${frame.frame.wire.map((x, i) => `<span class="ui-bit" title="bit #${i} · ${x.field} #${x.fieldIndex ?? 0}" data-field="${x.field}">${x.bit}</span>`).join('')}</div><div class="ui-muted">${frame.bits} total bits · ${(frame.endUs - frame.timeUs).toFixed(1)} µs @500kbps · stuffed ${frame.stuffedBits}bits · transmitted CRC15 0x${frame.crc.toString(16)}</div></div>`;
}
const escapeHtml = s =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function engineer() {
  return `<div class="ui-grid"><div class="ui-panel"><h3>Protocol Topology</h3><div class="ui-readout">UART ATT/AIR/GPS/PWR → Gateway<br>FCC [0x010,020,030,040] ─┐<br>PWR [0x050] ──────────────┼ CAN BUS<br>GCS (ACK/RX) ─────────────┤<br>MON (Listen Only) ────────┘</div></div><div class="ui-panel"><h3>Evidence & Trace</h3><div class="ui-metric">${sim?.trace.length || 0}</div><div class="ui-muted">Local demonstrator · 실제 역할 인증/정답 보호 없음.<br>실제 선택 세션의 버스 이벤트와 전송 결과 기록</div><button id="ui-export">Export observed trace JSON</button><button id="ui-compare">Compare Gateway / Direct / Reference</button></div><div class="ui-panel"><h3>Controller status</h3><div class="ui-readout">TX / RX counter 상태는 CAN TX/RX 메인에 표시<br>Fault injection: 상단 Advanced / Error Injection<br>오류 위치: 선택 프레임 진단 → 비트 강조</div></div></div><div class="ui-panel" style="margin-top:10px"><h3>Golden/reference comparison</h3><div id="ui-compare-result" class="ui-readout">${compareReport ? escapeHtml(JSON.stringify(compareReport, null, 2)) : 'Run comparison on the registered Flight CSV; sessions remain separate.'}</div></div><div class="ui-panel" style="margin-top:10px"><h3>Observed event log (recent 30)</h3><div class="ui-readout">${(
    sim?.trace || []
  )
    .slice(-30)
    .map(e => JSON.stringify(e))
    .join('\n')}</div></div>`;
}
function drawFlightMap() {
  if (gcsView !== 'basic') return;
  updateFlightMap(
    el('ui-flight-map'),
    route === 'MANUAL_CAN'
      ? []
      : route === 'FLIGHT_UART'
        ? uartSim?.positions || []
        : sim?.frames || [],
    gcsLabel(),
    { position: gcsData(64), altitude: gcsData(48), attitude: gcsData(16) },
    currentSession?.session_id ?? null
  );
}
function flightMarkup() {
  return flightGcsFrame({ source: gcsLabel(), session: currentSession?.session_id, route });
}
// The flight deck has no expand dialogs or telemetry inspector.
// Navigation buttons are the only GCS controls; all 17 signals are always visible.
function g9Engine() {
  return route === 'FLIGHT_UART' ? uartSim : route === 'MANUAL_CAN' ? null : sim;
}
function updateG9Transport() {
  const engine = g9Engine(),
    max = engine?.rows?.length || 0,
    idx = Math.min(max, engine?.index || 0);
  const seek = el('g9-seek'),
    label = el('g9-progress-label'),
    time = el('g9-time'),
    playButton = el('g9-play');
  if (!seek) return;
  seek.max = String(max);
  seek.disabled = !max;
  if (document.activeElement !== seek) seek.value = String(idx);
  if (label)
    label.textContent = engine
      ? `${route === 'FLIGHT_UART' ? 'UART RX' : route === 'RS232_GATEWAY' ? 'UART → CAN RX' : route === 'DIRECT_DBC_CAN' ? 'DIRECT CAN' : 'RX'} · ${idx.toLocaleString()} / ${max.toLocaleString()} ROWS`
      : labCanCsv()
        ? `CAN 실습 CSV ${labCanCsv().filename} · ▶ PLAY로 수신 시작`
        : 'NO RX REPLAY · ' + noFlightCsvReason();
  if (time) {
    const current = Number.isFinite(engine?.simUs) ? engine.simUs / 1e6 : null,
      total = Number.isFinite(engine?.rows?.at(-1)?.t_s) ? engine.rows.at(-1).t_s : null;
    time.textContent = `${current === null ? '—' : fmt(current, 2)} / ${total === null ? '—' : fmt(total, 2)} s`;
  }
  if (playButton)
    playButton.textContent = timer ? 'Ⅱ PLAYING' : max && idx >= max ? '↻ REPLAY' : '▶ PLAY';
  for (const id of ['g9-play', 'g9-pause', 'g9-step', 'g9-restart'])
    if (el(id)) el(id).disabled = !max && !(id === 'g9-play' && labCanCsv());
  const rate = el('g9-speed');
  if (rate) {
    rate.disabled = !max;
    const actual = route === 'FLIGHT_UART' ? uartPlaybackRate : speed;
    if (document.activeElement !== rate)
      rate.value = [...rate.options].some(o => Number(o.value) === actual) ? String(actual) : '1';
  }
}
function wireG9Transport() {
  const on = id => el(id);
  on('g9-play').onclick = () => {
    adoptLabCanCsv();
    const engine = g9Engine();
    if (!engine) {
      on('ui-flight-source').textContent = noFlightCsvReason();
      return;
    }
    if (timer) {
      pause();
    } else {
      if (engine.index >= engine.rows.length && engine.rows.length) seekReplay(0);
      play();
    }
    render();
  };
  on('g9-pause').onclick = () => {
    pause();
    render();
  };
  on('g9-step').onclick = () => {
    const engine = g9Engine();
    if (!engine) return;
    pause();
    if (route !== 'FLIGHT_UART') applyFlightControls();
    engine.next();
    render();
  };
  on('g9-restart').onclick = () => {
    if (g9Engine()) seekReplay(0);
  };
  on('g9-speed').onchange = e => {
    const v = Number(e.target.value);
    if (!Number.isFinite(v)) return;
    if (route === 'FLIGHT_UART') uartPlaybackRate = v;
    else speed = v;
    if (timer) {
      pause();
      play();
    }
    render();
  };
  // Seek while stopped or playing: stop first, then rebuild the receiver state from the
  // selected source row. A CSV row is NOT a received frame until the engine processes it.
  const seek = on('g9-seek');
  seek.addEventListener('input', () => {
    on('g9-progress-label').textContent = `SEEK PREVIEW · SOURCE ROW ${seek.value} / ${seek.max}`;
  });
  // Rebuilding up to a far row takes up to a second: do it in slices so the page keeps responding.
  let seekJob = 0;
  seek.addEventListener('change', () => {
    const engine = g9Engine();
    if (!engine) return;
    const row = Number(seek.value),
      job = ++seekJob;
    pause();
    if (row < engine.index) seekSourceRow(engine, 0);
    const slice = () => {
      if (job !== seekJob) return;
      if (engine.index + 2000 < row) {
        seekSourceRow(engine, engine.index + 2000);
        on('g9-progress-label').textContent =
          `SEEKING · ${engine.index.toLocaleString()} / ${row.toLocaleString()} ROWS`;
        setTimeout(slice, 0);
      } else seekReplay(row);
    };
    slice();
  });
}
function wireFlight() {
  el('ui-flight-uart-step').onclick = () => window.appFlightUartStep?.();
  el('ui-flight-uart-play').onclick = () => window.appFlightUartToggle?.();
  el('ui-flight-uart-convert').onclick = runGateway;
}
function flightDiagnostic() {
  const ids = [16, 32, 48, 64, 80];
  return `<div class="ui-panel"><h3>Signal validity · session-scoped ${gcsLabel()}</h3><div class="ui-muted">VALID=정상 ${gcsLabel()} + 데이터 수신 후 유효시간 이내 / STALE=마지막 수신 후 시간 초과 / NO DATA=해당 세션의 수신값 없음. 원본 CSV를 직접 표시하지 않습니다.</div><div class="ui-table-scroll"><table class="ui-table"><thead><tr><th>CAN ID</th><th>Message</th><th>Validity</th><th>Age</th><th>Received time</th><th>Reasons</th></tr></thead><tbody>${ids
    .map(id => {
      const v = gcsData(id);
      return `<tr><td>0x${id.toString(16).padStart(3, '0')}</td><td>${messages[id].name}</td><td>${v.validity}</td><td>${v.signal ? fmt(v.ageSeconds, 3) + 's' : '—'}</td><td>${v.signal ? fmt(v.signal.receivedUs / 1e6, 3) + 's' : '—'}</td><td>${escapeHtml((v.reasons || []).join(', '))}</td></tr>`;
    })
    .join('')}</tbody></table></div></div>`;
}
// GCS: keep the instrument DOM and observer canvas during RX updates.
// Patch only text/attributes on stable elements; never recreate a live canvas.
function reconcileInstrumentNode(current, next) {
  if (current.nodeType !== next.nodeType || current.nodeName !== next.nodeName) {
    current.replaceWith(next.cloneNode(true));
    return;
  }
  if (current.nodeType === 3) {
    if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
    return;
  }
  if (current.nodeType !== 1) return;
  if (current.tagName === 'CANVAS') return;
  for (const a of [...current.attributes])
    if (!next.hasAttribute(a.name)) current.removeAttribute(a.name);
  for (const a of [...next.attributes])
    if (current.getAttribute(a.name) !== a.value) current.setAttribute(a.name, a.value);
  const a = [...current.childNodes],
    b = [...next.childNodes];
  if (
    a.length !== b.length ||
    a.some((n, i) => n.nodeType !== b[i].nodeType || n.nodeName !== b[i].nodeName)
  ) {
    // Replace only localized presentation elements; no modal buttons persist.
    current.replaceChildren(...b.map(n => n.cloneNode(true)));
    return;
  }
  for (let i = 0; i < a.length; i++) reconcileInstrumentNode(a[i], b[i]);
}
const acceptedFrameCounts = new WeakMap();
function observedAcceptedFrameCount(frames) {
  if (!Array.isArray(frames)) return 0;
  let entry = acceptedFrameCounts.get(frames);
  if (
    !entry ||
    entry.length > frames.length ||
    (entry.length > 0 && entry.last !== frames[entry.length - 1])
  )
    entry = { length: 0, count: 0, last: null };
  for (let i = entry.length; i < frames.length; i++) if (frames[i]?.delivered) entry.count++;
  entry.length = frames.length;
  entry.last = frames.at(-1);
  acceptedFrameCounts.set(frames, entry);
  return entry.count;
}
let lastSidePaintAt = 0,
  lastSidePaintKey = '',
  lastMapPaintAt = 0;
function paintFlightInstruments(root, force = false) {
  const side = root.querySelector('.ui-gcs-right');
  if (!side) return;
  const selection = flightHistorySelection(),
    snap = id => (selection ? selection.telemetry[id] : gcsData(id));
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const key = `${route}:${currentSession?.session_id || ''}:${selection?.position?.timeUs ?? 'LIVE'}`;
  if (!force && side.children.length && key === lastSidePaintKey && now - lastSidePaintAt < 110)
    return;
  // Update existing receiver instrumentation while preserving the separate map DOM.
  const markup = flightGcsSide({
    att: snap(16),
    air: snap(32),
    alt: snap(48),
    pos: snap(64),
    power: snap(80),
    source: selection
      ? `${gcsLabel()} · HISTORY RX ${formatHistoryTime(selection.position.timeUs)}`
      : `${gcsLabel()} · LIVE`
  });
  const template = document.createElement('div');
  template.innerHTML = markup;
  if (side.children.length === template.children.length && side.children.length) {
    const current = [...side.children],
      next = [...template.children];
    for (let i = 0; i < current.length; i++) reconcileInstrumentNode(current[i], next[i]);
  } else side.replaceChildren(...template.children);
  lastSidePaintAt = now;
  lastSidePaintKey = key;
}
function renderFlight() {
  const root = el('ui-flight-content');
  if (!root) return;
  const session = el('ui-flight-session');
  if (session) session.textContent = `${currentSession?.session_id || 'NONE'} · ${route}`;
  for (const id of ['ui-flight-uart-step', 'ui-flight-uart-play', 'ui-flight-uart-convert']) {
    const control = el(id);
    if (control) control.style.display = 'none';
  }
  const source = el('ui-flight-source');
  if (source)
    source.textContent =
      route === 'FLIGHT_UART' && uartSim
        ? `UART RX · ${uartSim.validRx || 0} valid`
        : sim
          ? `CAN RX · ${observedAcceptedFrameCount(sim.frames)} accepted`
          : 'NO VALID RECEIVER DATA';
  const transport = el('gcs-transport-mode');
  if (transport)
    transport.textContent =
      route === 'MANUAL_CAN'
        ? 'MANUAL CAN · VIRTUAL BUS'
        : route === 'FLIGHT_UART'
          ? 'CSV REPLAY · FLIGHT UART'
          : route === 'DIRECT_DBC_CAN'
            ? 'CSV REPLAY · DIRECT CAN'
            : route === 'CAN_CSV'
              ? 'CAN CSV REPLAY · 가상 CAN 수신'
              : 'CSV REPLAY · RS-232 → CAN';
  const playback = route === 'FLIGHT_UART' ? uartSim : sim;
  const selection = flightHistorySelection();
  // Reconcile both timelines only after the initial GCS DOM has mounted.
  // A pinned history position is an RX timestamp; the CSV row remains LIVE.
  updateG9Transport();
  if (
    root.dataset.view !== 'g4' ||
    !root.querySelector('.ui-gcs-right') ||
    !root.querySelector('#ui-flight-map')
  ) {
    releaseFlightMap();
    root.innerHTML = basic();
    root.dataset.view = 'g4';
    lastSidePaintKey = '';
    lastMapPaintAt = 0;
    wireG9Transport();
    // The transport DOM was just mounted: immediately reconcile real engine state.
    updateG9Transport();
  }
  let quality = el('g15-flight-source-evidence');
  if (!quality) {
    quality = document.createElement('div');
    quality.id = 'g15-flight-source-evidence';
    quality.style.cssText =
      'margin:5px 10px;padding:6px 10px;border:1px solid #365b6a;border-radius:5px;background:#112330;color:#a8d9da;font:11px/1.5 Consolas,monospace';
    root.parentElement?.insertBefore(quality, root);
  }
  const consumed = Math.max(0, playback?.index || 0);
  if (flightSourceQuality?.datasetId === currentSession?.dataset_id) {
    const found = flightSourceQuality.events.filter(e => e.sourceRow <= consumed + 1);
    const last = found.at(-1);
    quality.textContent = `FLIGHT SOURCE CSV · ${consumed}/${playback?.rows?.length || 0} checked · source anomalies ${found.length}/${flightSourceQuality.events.length} · ${last ? `row ${last.sourceRow}: ${last.field}=${last.value} outside ${last.limit}` : 'no anomaly detected yet'} · CSV_DERIVED, NOT BUS RX CHECK`;
    quality.style.borderColor = found.length ? '#ad6259' : '#365b6a';
  } else if (route === 'CAN_CSV' && sim?.recovery) {
    const seen = sim.recovery,
      done = seen.filter(x => x.recoveredUs !== null).length,
      last = seen.at(-1),
      hex = id =>
        id === null ? 'ID 판독 불가' : '0x' + id.toString(16).toUpperCase().padStart(3, '0');
    quality.textContent = `CAN 수신 검사 · ${consumed}/${playback.rows.length} 프레임 · 오류 ${seen.length}건 · 복구 ${done}/${seen.length} · ${last ? `최근: ${hex(last.id)} ${last.reason} → ${last.action === 'RESYNC' ? '누락 구간 후 재동기화' : '프레임 폐기 · 마지막 정상값 유지'}${last.recoveredUs !== null ? ` · ${((last.recoveredUs - last.timeUs) / 1e3).toFixed(0)} ms 뒤 다음 주기 프레임으로 복구` : ' · 다음 주기 프레임 대기'}` : '오류 없음'} · 모의 수신기, 원본 CSV 불변`;
    quality.style.borderColor = last && last.recoveredUs === null ? '#ad6259' : '#365b6a';
  } else
    quality.textContent =
      'Flight source integrity: NO ACTIVE MATCHING FLIGHT CSV · no source fault verdict';
  const positionLabel = el('gcs-replay-position');
  if (positionLabel) positionLabel.textContent = formatFlightReplayPosition(playback, selection);
  paintFlightInstruments(root);
  const subtitle = root.querySelector('.gcs-map-footer span:first-child');
  if (subtitle) subtitle.textContent = `${gcsLabel()} · OBSERVED POSITIONS ONLY`;
  if (!root.dataset.historyListener) {
    root.addEventListener('flight-history-selection', () => renderFlight());
    root.dataset.historyListener = '1';
  }
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!lastMapPaintAt || now - lastMapPaintAt >= 80) {
    drawFlightMap();
    lastMapPaintAt = now;
  }
}

let lastScopeEvidence = null,
  lastScopeDrawAt = 0,
  lastCanVisualKey = null;
// View-only cache: same CAN frame and controller state should not be decoded or
// remounted 20 times per second just because the CSV replay clock advanced.
let lastCanPresentationKey = '';

function refreshFlightUartScope(force = false) {
  if (el('view-comm')?.classList.contains('csv-replaying')) {
    window.appDiagnosis?.paintReplay('RS-232');
    return;
  }
  const canvas = el('waveformCanvas'),
    comm = el('view-comm');
  if (!canvas || !comm?.classList.contains('active')) return false;
  if (!el('btnModeStream')?.classList.contains('active')) return false;
  const engine = route === 'FLIGHT_UART' ? uartSim : route === 'RS232_GATEWAY' ? sim : null;
  const previousAccepted = Object.values(engine?.channels || {}).reduce(
    (count, channel) => count + (channel.received || 0),
    0
  );
  if (!engine?.lastUartWire) {
    window.appUpdateFlightRxStatus?.(previousAccepted ? { verifiedNoCapture: true } : null);
    return false;
  }
  // The GCS renders every 50 ms. Restarting a sweep each render would make
  // its left-to-right motion invisible. Sample the latest real RX evidence at
  // a human-readable interval, without changing replay or receiver behavior.
  const evidence = engine.lastUartWire,
    now = performance.now();
  if (!force && evidence === lastScopeEvidence) return true;
  if (!force && lastScopeEvidence && now - lastScopeDrawAt < 800) return true;
  lastScopeEvidence = evidence;
  lastScopeDrawAt = now;
  const drawn = drawFlightUartWaveform(canvas, el('app-rx-scope-source'), evidence);
  if (route === 'FLIGHT_UART' || route === 'RS232_GATEWAY') {
    const frame = legacyFrameFromEvidence(engine.lastUartWire);
    window.appUpdateFlightRxStatus?.(
      frame
        ? { accepted: true, byteValue: frame.byteValue, type: frame.type }
        : previousAccepted
          ? { verifiedNoCapture: true }
          : null
    );
  }
  return drawn;
}
function syncLegacyStreamUi() {
  if (typeof window.appSyncRs232StreamUi !== 'function' || window.appRs232StreamKind === 'ais')
    return;
  if (route === 'FLIGHT_UART' && uartSim) {
    const total = uartSim.rows?.length || 0;
    const progressPct = total ? (uartSim.index / total) * 100 : 0;
    window.appSyncRs232StreamUi({
      mode: 'flight',
      loaded: true,
      filename: currentSession?.dataset_name || 'Flight UART dataset',
      playing: !!timer,
      progressPct,
      speed: uartPlaybackRate,
      completed: total > 0 && uartSim.index >= total && !uartSim.pending?.length,
      progressLabel: `${uartSim.index}/${total} rows · ${uartSim.validRx} RX`
    });
    return;
  }
  if (route === 'RS232_GATEWAY' && sim) {
    // One replay session is shared by CAN and the RS-232 receive observer.
    // Do not display a misleading unregistered-dataset state while RX is active.
    const total = sim.rows?.length || 0;
    const received = Object.values(sim.channels || {}).reduce((n, ch) => n + (ch.received || 0), 0);
    const remaining = (sim.pending?.length || 0) + (sim.deliveries?.length || 0);
    window.appSyncRs232StreamUi({
      mode: 'gateway',
      loaded: true,
      filename: `${currentSession?.dataset_name || 'Flight CSV'} · RS-232 → CAN Gateway`,
      playing: !!timer,
      progressPct: total ? (sim.index / total) * 100 : 0,
      speed,
      completed: total > 0 && sim.index >= total && !remaining,
      progressLabel: `${sim.index}/${total} rows · UART RX ${received} · CAN RX ${sim.canRx || 0}`
    });
    return;
  }
  if (route === 'DIRECT_DBC_CAN' || route === 'MANUAL_CAN' || route === 'RS232_GATEWAY') {
    window.appSyncRs232StreamUi({ mode: 'idle' });
    window.appRestoreManualRs232Status?.();
    return;
  }
  window.appSyncRs232StreamUi({ mode: 'idle' });
}
function syncProtocolDiagnostics() {
  const diag = window.appDiagnosis;
  if (!diag || !currentSession) return;
  const id = currentSession.session_id;
  if (route === 'FLIGHT_UART' && uartSim)
    diag.ingestUART({ sessionId: id, route, trace: uartSim.trace || [] });
  else if (route === 'RS232_GATEWAY' && sim)
    diag.ingestUART({ sessionId: id, route, trace: sim.trace || [] });
  if (route !== 'FLIGHT_UART') {
    const frames = displayFrames();
    const bus = route === 'MANUAL_CAN' ? currentSession.manualBus : sim?.bus;
    diag.ingestCAN({ sessionId: id, route, frames, events: bus?.events || [] });
  }
}
function render() {
  for (const [p, id] of [
    ['RS-232', 'view-comm'],
    ['CAN', 'view-can']
  ]) {
    const view = el(id);
    if (view?.classList.contains('active') && view.classList.contains('csv-replaying')) {
      window.appDiagnosis?.paintReplay(p);
      return;
    }
  }
  if (!el('ui-content')) return;
  syncProtocolDiagnostics();
  renderReplayControls();
  const canTabActive = !!el('view-can')?.classList.contains('active');
  const rs232TabActive = !!el('view-comm')?.classList.contains('active');
  if (canTabActive) renderUartControls();
  if (el('can-comparison'))
    el('can-comparison').textContent = compareReport
      ? JSON.stringify(compareReport).slice(0, 900)
      : '비교 미실행';
  syncLegacyStreamUi();
  if (rs232TabActive)
    paintFlightRxMonitor(
      el('app-flight-rx-dashboard'),
      window.appRs232StreamMode !== 'stream' || window.appRs232StreamKind === 'ais'
        ? null
        : route === 'FLIGHT_UART'
          ? uartSim
          : route === 'RS232_GATEWAY'
            ? sim
            : null,
      { route, session: currentSession?.session_id, playing: !!timer }
    );
  const sels = [...sessionArchive, currentSession].filter(Boolean);
  const chooser = el('ui-session-select');
  if (chooser) {
    const options = sels
      .map(
        x =>
          `<option value="${x.session_id}" ${x === currentSession ? 'selected' : ''}>${x.route} · ${x.session_id}</option>`
      )
      .join('');
    if (chooser.innerHTML !== options) chooser.innerHTML = options;
  }
  if (el('ui-route-label'))
    el('ui-route-label').textContent =
      `${currentSession?.dataset_name || '수동 CAN'} · ${route === 'RS232_GATEWAY' ? 'RS-232 → CAN Gateway' : route === 'DIRECT_DBC_CAN' ? 'Direct CAN' : route === 'FLIGHT_UART' ? 'UART 수신 전용' : 'Manual CAN'}`;
  el('ui-route-label').title =
    `${route} · ${currentSession?.dataset_id || 'no dataset'} · isolated virtual bus`;
  el('ui-clock').textContent = sim
    ? `SIM ${fmt(Number.isFinite(sim.simUs) ? sim.simUs / 1e6 : sim.rows.at(-1).t_s, 3)}s · ${sim.index}/${sim.rows.length} rows`
    : uartSim
      ? `UART ${fmt(uartSim.simUs / 1e6, 3)}s · ${uartSim.index}/${uartSim.rows.length} rows`
      : route === 'MANUAL_CAN'
        ? `BUS ${fmt(currentSession.clockUs, 1)} µs · ${displayFrames().length} attempt(s)`
        : 'NO DATA';
  const playback = route !== 'MANUAL_CAN' && !!(sim || uartSim);
  el('ui-play').disabled = !playback;
  el('ui-step').disabled = !playback;
  for (const id of ['ui-play', 'ui-step'])
    el(id).title = playback
      ? '선택 세션의 실제 source row 재생'
      : route === 'MANUAL_CAN'
        ? '수동 프레임은 CAN TX로 전송합니다. CSV 재생 세션과 분리되어 있습니다.'
        : 'Data Hub에서 Flight CSV 경로를 선택하세요.';
  if (route === 'MANUAL_CAN')
    el('ui-summary').textContent = 'MANUAL CAN · No CSV · Flight GCS isolated';
  else if (sim)
    el('ui-summary').textContent = `${sim.rows.length.toLocaleString()} source rows · ${route}`;
  else if (uartSim)
    el('ui-summary').textContent =
      `${uartSim.rows.length.toLocaleString()} UART source rows · CAN frame=0`;
  const source = route === 'FLIGHT_UART' ? uartSim : route === 'MANUAL_CAN' ? null : sim;
  const done = !!source && source.rows.length > 0 && source.index >= source.rows.length;
  const percent = source?.rows.length
    ? Math.max(0, Math.min(100, (source.index / source.rows.length) * 100))
    : 0;
  if (el('can-progress')) el('can-progress').style.width = percent + '%';
  if (el('ui-play') && !timer) el('ui-play').textContent = done ? '✓ 재생 완료' : '▶ 재생';
  const observedFrames = displayFrames();
  const observedFrame = observedFrames[selected ?? observedFrames.length - 1];
  const observedBus = route === 'MANUAL_CAN' ? currentSession?.manualBus : sim?.bus;
  const observedNodes =
    observedBus?.nodes instanceof Map
      ? [...observedBus.nodes.values()].map(n => `${n.id}:${n.tec}:${n.rec}:${n.state}`).join(',')
      : '';
  const canVisible = canTabActive;
  const canPresentationKey = canVisible
    ? JSON.stringify([
        route,
        currentSession?.session_id,
        observedFrames.length,
        observedFrame?.attemptId ?? observedFrame?.attempt_id,
        observedFrame?.delivered,
        observedFrame?.acked,
        observedFrame?.frame?.wire?.map(b => b.bit).join(''),
        selected,
        highlightBit,
        scopeStart,
        observedBus?.events?.length || 0,
        observedNodes
      ])
    : lastCanPresentationKey;
  const canNeedsPaint =
    canVisible &&
    (canPresentationKey !== lastCanPresentationKey ||
      !el('ui-content').querySelector('.can-workspace-grid'));
  if (canNeedsPaint) {
    el('ui-content').innerHTML = renderCanWorkspace({
      frames: observedFrames,
      selected,
      bit: highlightBit,
      scopeStart,
      route,
      bus: observedBus,
      clockUs: route === 'MANUAL_CAN' ? currentSession?.clockUs : sim?.simUs
    });
    decorateCanPracticeMonitor(
      el('view-can'),
      latestCanPractice?.sessionId === currentSession?.session_id && route === 'MANUAL_CAN'
        ? latestCanPractice
        : null,
      observedFrame
    );
    lastCanPresentationKey = canPresentationKey;
  }
  // Hidden tabs are refreshed on activation. Do not rebuild CAN or GCS DOM
  // during an RS-232-only replay merely because the simulation clock advanced.
  if (el('view-flight')?.classList.contains('active')) renderFlight();
  refreshFlightUartScope();
  if (canVisible || rs232TabActive) wireUartControls();
  if (!canNeedsPaint) return;
  const canFrames = displayFrames(),
    canFrame = canFrames[selected ?? canFrames.length - 1];
  const canVisualKey = canFrame
    ? `${currentSession?.session_id}:${canFrame.attemptId ?? canFrame.attempt_id ?? canFrames.length}:${scopeStart}`
    : null;
  const canTrace = el('ui-content').querySelector('.can-traces');
  if (canTrace && canVisualKey) {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Continuous playback must never hide repeatedly replaced SVG paths.
    // A single manual/seek frame gets an autonomous CSS sweep instead.
    canTrace.style.clipPath = 'none';
    if (!reduced && !timer && canVisualKey !== lastCanVisualKey)
      canTrace.style.animation = 'ui-reveal 650ms ease-out both';
  }
  lastCanVisualKey = canVisualKey;
  el('ui-content')
    .querySelectorAll('[data-scope-shift]')
    .forEach(
      b =>
        (b.onclick = () => {
          const frames = displayFrames(),
            frame = frames[selected ?? frames.length - 1];
          scopeStart = Math.max(
            0,
            Math.min(
              (frame?.frame?.wire?.length || 24) - 1,
              scopeStart + Number(b.dataset.scopeShift)
            )
          );
          highlightBit = null;
          render();
        })
    );
  el('ui-content')
    .querySelectorAll('[data-wire-bit]')
    .forEach(
      b =>
        (b.onclick = () => {
          highlightBit = Number(b.dataset.wireBit);
          render();
        })
    );
  el('ui-content')
    .querySelectorAll('[data-event-bit]')
    .forEach(
      b =>
        (b.onclick = () => {
          const frames = displayFrames();
          let i = frames.findIndex(
            f => String(f.attemptId ?? f.attempt_id) === b.dataset.eventAttempt
          );
          if (i < 0)
            i = frames.findIndex(
              f => f.timeUs <= Number(b.dataset.eventTime) && f.endUs >= Number(b.dataset.eventTime)
            );
          if (i >= 0) selected = i;
          highlightBit = Number(b.dataset.eventBit);
          scopeStart = Math.floor(highlightBit / 24) * 24;
          render();
          el('ui-content')
            .querySelector('.is-error')
            ?.scrollIntoView({ block: 'nearest', inline: 'center' });
        })
    );
  el('ui-content')
    .querySelectorAll('[data-error-bit]')
    .forEach(
      b =>
        (b.onclick = () => {
          highlightBit = Number(b.dataset.errorBit);
          scopeStart = Math.floor(highlightBit / 24) * 24;
          render();
          el('ui-content')
            .querySelector('.is-error')
            ?.scrollIntoView({ block: 'nearest', inline: 'center' });
        })
    );
  el('ui-content')
    .querySelectorAll('[data-bit]')
    .forEach(
      b =>
        (b.onclick = () => {
          const f = displayFrames()[selected ?? displayFrames().length - 1];
          el('ui-bit-detail').textContent =
            ` · bit ${b.dataset.bit}: ${f.frame.wire[Number(b.dataset.bit)].field}`;
        })
    );
  el('ui-content')
    .querySelectorAll('[data-frame]')
    .forEach(
      tr =>
        (tr.onclick = () => {
          selected = Number(tr.dataset.frame);
          highlightBit = null;
          scopeStart = 0;
          render();
        })
    );
  if (el('ui-compare'))
    el('ui-compare').onclick = () => {
      try {
        const d = gatewayDataset(ROUTES.RS232_GATEWAY);
        compareReport = compareFlightRoutes(parseFlightCSV(d.text));
      } catch (e) {
        compareReport = { error: e.message };
      }
      render();
    };
  if (el('ui-export'))
    el('ui-export').onclick = () => {
      const data = new Blob(
        [
          JSON.stringify(
            {
              session_id: currentSession?.session_id,
              route,
              simTimeUs: sim?.simUs,
              trace: sim?.trace || uartSim?.trace || [],
              bus_events:
                (route === 'MANUAL_CAN' ? currentSession.manualBus : sim?.bus)?.events || [],
              message_archive: archiveAttempts(displayFrames()),
              frames: displayFrames()
            },
            null,
            2
          )
        ],
        { type: 'application/json' }
      );
      const a = document.createElement('a');
      a.href = URL.createObjectURL(data);
      a.download = 'flight_trace.json';
      a.click();
      URL.revokeObjectURL(a.href);
    };
}
export function initFlightGateway() {
  installRs232ResponsiveLayout();
  markup();
  window.appRefreshUartRxPanel = render;
  window.appRefreshCanObservation = () => {
    lastCanPresentationKey = '';
    render();
  };
  window.appFlightGcsResize = renderFlight;
  window.appFlightUartScopeRefresh = () => {
    render();
    refreshFlightUartScope(true);
  };
  window.appSyncFlightStreamUi = syncLegacyStreamUi;
  newSession('RS232_GATEWAY');
  window.appStartFlightUart = startFlightUart;
  window.appStartCanCsvGcs = startCanCsvGcs;
  window.appIsFlightUartActive = () => route === 'FLIGHT_UART' && !!uartSim;
  window.appFlightUartStep = () => {
    if (route !== 'FLIGHT_UART' || !uartSim) return;
    pause();
    uartSim.next();
    render();
  };
  window.appFlightUartToggle = () => {
    if (route !== 'FLIGHT_UART') return;
    if (!timer && uartSim?.index >= uartSim?.rows.length && uartSim?.rows.length) {
      uartSim.reset();
      playCursor = 0;
    }
    toggle();
    render();
  };
  window.appFlightUartPause = () => {
    if (route !== 'FLIGHT_UART') return;
    pause();
    render();
  };
  window.appFlightUartSetSpeed = value => {
    uartPlaybackRate = Math.max(0.01, Math.min(300, Number(value) || 0.05));
    syncLegacyStreamUi();
  };
  window.appIsGatewayReplayActive = () => route === 'RS232_GATEWAY' && !!sim;
  window.appGatewayToggle = () => {
    if (route !== 'RS232_GATEWAY' || !sim) return;
    if (!timer && sim.index >= sim.rows.length && sim.rows.length) {
      sim.reset();
      playCursor = 0;
    }
    toggle();
    render();
  };
  window.appGatewayPause = () => {
    if (route !== 'RS232_GATEWAY' || !sim) return;
    pause();
    render();
  };
  window.appGatewayReset = () => {
    if (route !== 'RS232_GATEWAY' || !sim) return;
    pause();
    sim.reset();
    playCursor = 0;
    selected = null;
    highlightBit = null;
    scopeStart = 0;
    render();
  };
  window.appGatewaySetSpeed = value => {
    if (route !== 'RS232_GATEWAY' || !sim) return;
    speed = Math.max(0.01, Math.min(300, Number(value) || 1));
    if (el('ui-speed')) el('ui-speed').value = String(speed);
    if (timer) {
      pause();
      play();
    }
    syncLegacyStreamUi();
  };
  window.appAisFromRs232Lab = aisFromRs232Lab;
  window.appFlightUartReset = () => {
    if (route !== 'FLIGHT_UART' || !uartSim) return;
    pause();
    uartSim.reset();
    playCursor = 0;
    render();
  };
  window.appPrepareGateway = id => {
    requireRoute(getRegisteredDataset(), ROUTES.RS232_GATEWAY, id);
  };
  window.appRunGateway = runGateway;
  window.appStartDirectComparison = runDirect;
  initDataHub({
    openFlight: load,
    openAIS: (csv, name, id) => {
      requireRoute(getRegisteredDataset(), ROUTES.AIS_RS232, id);
      window.appLoadHubAIS(csv, name, id);
    }
  });
  render();
}

window.appProtocolChartSnapshot = () => ({
  session_id: currentSession?.session_id,
  route,
  playing: !!timer,
  consumedRows: (route === 'FLIGHT_UART' ? uartSim : sim)?.index ?? 0,
  source: 'SOFTWARE_SIMULATION',
  dataset_id: currentSession?.dataset_id,
  frames: displayFrames()
    .slice(-5000)
    .map(f => {
      const rx = chartRxWire(f.frame?.wire ?? f.wire);
      return {
        id: rx.id ?? f.id,
        delivered: f.delivered === true && rx.valid,
        timeUs: f.timeUs ?? f.endUs,
        rawPayload: rx.data ?? [],
        values:
          f.delivered === true && rx.valid && rx.dlc === 8 && chartMessages[rx.id]
            ? chartDbcDecode(rx.id, rx.data)
            : null
      };
    })
});
