// ARINC 429 lab main: dataset loading, replay, receiver checks and the diagnosis list.
import { ReceiverTimeline } from './receiver-timeline.mjs';
import { arincGet, useLocalDataset, localDataset } from './static-dataset.mjs';
import { signalKey } from './receiver-pipeline.mjs';
import { receiveTiming, timingInput } from './timing-demo.mjs';
import { detectWord } from './receiver.mjs';
import { evaluate } from './evaluator.mjs';
import { mountWorkbench, ladder, category } from './workbench.mjs';
import { runExperiment } from './field-faults.mjs';
import { mountFieldUI, fieldEvidence } from './field-ui.mjs';
import { arincRoot } from '../runtime-context.mjs';
import { buildIcdIndex, verifyNasaRow, decode429, readIcdBnr } from './nasa429.mjs';
import {
  NORMAL_WINDOW_LIMIT,
  changedBits,
  renderBitString,
  toDiagnosticEvent,
  selectDiagnosticEvents,
  diagnosticCsv,
  equipmentSummary
} from './diagnostics.mjs';
const $ = id => arincRoot.getElementById(id);
const state = {
  sessionId: crypto.randomUUID(),
  policies: {},
  ready: false,
  playing: false,
  clock: 0,
  speed: 5,
  total: 0,
  duration: 0,
  icd: null,
  scenarios: {},
  cursor: 0,
  queue: [],
  end: false,
  loading: false,
  generation: 0,
  loadPromise: null,
  decoded: 0,
  accepted: 0,
  rejected: 0,
  detected: 0,
  miss: 0,
  sourceRow: null,
  inspect: null,
  trace: [],
  failures: [],
  lastFrame: performance.now(),
  lastDraw: 0,
  previousTime: -1,
  previousRecord: 0,
  seekBusy: false,
  recentNormals: [],
  diagnosticView: 'FAULT',
  diagnosticOrdinal: 0,
  diagSelectedKey: null,
  diagEquipCacheKey: ''
};
const receiverTimeline = new ReceiverTimeline();
const pad = n => String(Math.floor(n)).padStart(2, '0');
const clockFmt = s => `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`;
const fmt = (v, d = 6) =>
  Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: d }) : '—';
function banner(msg, bad = false) {
  $('lastStatus').textContent = msg;
  $('lastStatus').style.color = bad ? '#ffb0a2' : '#94b6c1';
}
const api = arincGet; // static files: same data locally and on GitHub Pages
function disableReplay(v) {
  for (const id of ['play', 'step', 'restart', 'seek']) $(id).disabled = v;
}
function renderBitInspector() {
  const item = state.inspect;
  if (!item || !item.v.word) {
    const host = $('inspectHex');
    host.removeAttribute('title');
    host.parentNode.querySelector('[data-rx-hex-secondary]')?.remove();
    return;
  }
  const { row, v } = item;
  $('inspectWordLabel').textContent =
    item.kind === 'FAULT'
      ? '합성 오류 워드 · 32비트 이진수'
      : '원본 수신 워드 · 32비트 이진수 (bit 32→1)';
  const bitHost = $('inspectHex');
  bitHost.textContent = v.word.binary;
  bitHost.title =
    '원본 그대로의 32비트 표시 · HEX 0x' +
    v.word.hex +
    ' · 전송 비트 순서와 화면 bit 32→1 순서는 구별';
  let hexSecondary = bitHost.parentNode.querySelector('[data-rx-hex-secondary]');
  if (!hexSecondary) {
    hexSecondary = document.createElement('small');
    hexSecondary.dataset.rxHexSecondary = 'true';
    hexSecondary.className = 'rx-hex-secondary';
    bitHost.insertAdjacentElement('afterend', hexSecondary);
  }
  hexSecondary.textContent = '보조 HEX 0x' + v.word.hex;
  $('inspectSource').textContent =
    `${row.equipment_name} (${row.equipment_id}) · BUS ${row.bus_index_0based} · ${item.kind === 'FAULT' ? 'SYNTHETIC_INJECTION' : row.reference_source === 'LOCAL_CSV' ? 'LOCAL_CSV' : 'NASA_DERIVED'}`;
  $('inspectParity').textContent = v.word.oddParity ? 'ODD PARITY: VALID' : 'ODD PARITY: INVALID';
  $('inspectParity').style.color = v.word.oddParity ? '#8ce4b8' : '#ff9992';
  $('inspectFields').textContent =
    `${v.word.label} / ${v.word.sdi} / ${v.word.ssm.toString(2).padStart(2, '0')}`;
  $('inspectName').textContent =
    v.definition?.name ??
    (v.blind ? '미등록 Label · 의미 미확인' : (row.parameter_name ?? 'UNMAPPED'));
  const bnr = v.definition?.format === 'BNR' ? readIcdBnr(v.word.raw, v.definition) : null;
  $('inspectValue').textContent = bnr
    ? v.accepted
      ? `BNR ${bnr.bits} · ${fmt(bnr.value)} ${v.definition.unit}`
      : `BNR 비트 ${bnr.bits} · 수신 거부 (${v.status})`
    : 'UNMAPPED / DATA BLOCKED';
  $('inspectValue').title = bnr
    ? `ICD bit ${bnr.msb}부터 ${bnr.msb - bnr.length + 1}까지 · ${bnr.length}비트 signed=${bnr.signed} · BNR 계산값=${fmt(bnr.value)} ${v.definition.unit} · 패리티/SSM 검사와 구분`
    : '';
  $('inspectRef').textContent = `${row.engineering_value} ${row.unit}`;
  const grid = $('bitGrid');
  grid.replaceChildren();
  for (let i = 0; i < 32; i++) {
    const c = document.createElement('i');
    c.className = i === 0 ? 'bpar' : i < 3 ? 'bssm' : i < 22 ? 'bdata' : i < 24 ? 'bsdi' : 'blabel';
    c.textContent = v.word.binary[i];
    c.title = `Bit ${32 - i}`;
    grid.append(c);
  }
  $('rxGate').textContent = v.accepted ? '검증 통과' : '오류 검출';
  $('rxGate').className = 'state-tag ' + (v.accepted ? 'accepted' : 'rejected');
  $('compareResult').textContent = v.blind
    ? '수신기 판정: ' + v.status + ' · 원본과의 의미 비교는 필드 시험 결과 참조'
    : v.accepted
      ? `정상 · ${v.definition?.equipment ?? 'LOCAL_CSV'}/${v.word.label} · Δ ${v.details}`
      : `차단: ${v.status}`;
  $('compareResult').className = 'compare ' + (v.accepted ? 'ok' : 'fail');
}
function renderTrace() {
  const body = $('traceRows');
  body.replaceChildren();
  for (const e of state.failures.slice(-4).reverse()) {
    const tr = document.createElement('tr');
    [
      e.record,
      e.time.toFixed(2),
      e.equipment_id,
      e.label,
      e.scenario,
      e.outcome ?? (e.success ? 'DETECTED' : 'MISMATCH')
    ].forEach((x, i) => {
      const td = document.createElement('td');
      td.textContent = x;
      if (i === 5) td.className = e.success ? 'good' : 'bad';
      tr.append(td);
    });
    tr.addEventListener('click', () => {
      arincRoot.getElementById('tabFms').click();
      $('diagDetail').textContent =
        `${e.equipment_name} · ${e.parameter} · ${e.scenario} · ${e.detected}`;
    });
    body.append(tr);
  }
  if (!body.children.length)
    body.innerHTML = '<tr><td colspan="6">아직 검출된 오류가 없습니다.</td></tr>';
  $('traceLabel').textContent =
    `최근 ${Math.min(4, state.failures.length)}건 / 오류 누적 ${state.failures.length.toLocaleString()}건`;
}

function addTrace(row, v, kind = 'NASA') {
  state.trace.push({ row, v, kind });
  if (state.trace.length > 40) state.trace.shift();
  state.inspect = { row, v, kind };
}
function addFailure(base, modified, offline, scenario, expected, replay = false) {
  const receiver = detectWord(
    modified.raw_hex,
    {
      bus: Number(base.bus_index_0based),
      equipment: base.equipment_id,
      clock: {
        seconds: Number(base.time_seconds_relative),
        timebase: 'recording',
        epoch: String(state.generation)
      },
      policies: state.policies
    },
    state.icd
  );
  const layer =
    scenario === 'REFERENCE_TAMPER'
      ? 'REFERENCE'
      : scenario === 'CH10_FORMAT_FLAG'
        ? 'RECORDING'
        : null;
  const evaluation = evaluate(receiver, {
    layer,
    changed: layer ? true : modified.raw_hex !== base.raw_hex,
    detectability: layer ? 'UNOBSERVABLE' : 'DETECTABLE',
    scenario,
    originalHex: base.raw_hex,
    modifiedHex: modified.raw_hex,
    referenceChange:
      layer === 'REFERENCE'
        ? { original: base.engineering_value, modified: modified.engineering_value }
        : null,
    recordingFlags: layer === 'RECORDING' ? modified.ch10_format_error : null
  });
  const event = {
    time: Number(base.time_seconds_relative),
    record: Number(base.record_index),
    equipment_id: base.equipment_id,
    equipment_name: base.equipment_name,
    label: receiver.word?.label ?? base.label_octal,
    parameter: base.parameter_name,
    scenario,
    detected: layer ? offline.status : receiver.status,
    expected: layer ? 'OFFLINE_REFERENCE_COMPARISON' : '',
    original: base.raw_hex,
    received: modified.raw_hex,
    success: evaluation.detected,
    kind: 'FAULT',
    origin: 'SYNTHETIC_INJECTION',
    replay,
    ordinal: ++state.diagnosticOrdinal,
    receiver,
    evaluation,
    layer: evaluation.layer,
    outcome: evaluation.outcome
  };
  state.failures.push(event);
  workbench.persist(event, base);
  window.dispatchEvent(
    new CustomEvent('app-arinc-diagnostic-event', {
      detail: { ...event, bus: Number(base.bus_index_0based) }
    })
  );
  if (event.success) state.detected++;
  else if (event.outcome === 'NOT_DETECTED') state.miss++;
}
const expectedCodes = {
  PARITY_BIT_FLIP: 'PARITY_ERROR',
  SSM_FAILURE_WARNING: 'SSM_FAILURE_WARNING',
  SSM_NO_COMPUTED_DATA: 'SSM_NO_COMPUTED_DATA',
  REFERENCE_TAMPER: 'REFERENCE_MISMATCH',
  LABEL_BIT_FLIP: 'PARITY_ERROR',
  CH10_FORMAT_FLAG: 'CH10_FORMAT_ERROR'
};
function processRow(row) {
  const t = Number(row.time_seconds_relative),
    ri = Number(row.record_index);
  let v = verifyNasaRow(row, state.icd);
  if (!Number.isFinite(t) || t < state.previousTime || ri <= state.previousRecord)
    v = { ...v, accepted: false, status: 'TIME_OR_SEQUENCE_ERROR', reading: null };
  else {
    state.previousTime = t;
    state.previousRecord = ri;
  }
  state.decoded++;
  if (v.accepted) state.accepted++;
  else state.rejected++;
  state.sourceRow = row;
  addTrace(row, v);
  const key = signalKey(
    { bus: Number(row.bus_index_0based), equipment: row.equipment_id },
    decode429(row.raw_hex)
  );
  const receiver = detectWord(
    row.raw_hex,
    {
      bus: Number(row.bus_index_0based),
      equipment: row.equipment_id,
      clock: { seconds: t, timebase: 'recording', epoch: String(state.generation) },
      previous: receiverTimeline.previous(key),
      policies: row.reference_source === 'LOCAL_CSV' ? localPolicies() : state.policies
    },
    state.icd
  );
  if (state.playing && !state.seekBusy)
    for (const p of Object.values(state.policies.signals ?? {})) {
      if (!p.schedule) continue;
      for (const gap of receiverTimeline.advance(
        { seconds: t, timebase: 'recording', epoch: String(state.generation), active: true },
        p.schedule,
        state.policies.enabled?.STALE_OR_MISSING_UPDATE !== false
      )) {
        const prior = receiverTimeline.previous(gap.key);
        if (!prior?.word) continue;
        const r = receiveTiming(
          {
            lastReceived: { rawHex: prior.word.hex, channel: prior.channel, clock: prior.clock },
            now: gap.clock,
            schedule: p.schedule
          },
          state.icd
        );
        const event = {
          ...toDiagnosticEvent(row, r, ++state.diagnosticOrdinal),
          equipment_id: r.channel.equipment,
          equipment_name: r.definition?.equipmentName ?? r.channel.equipment,
          label: prior.word.label,
          parameter: r.definition?.name ?? '',
          kind: 'SOURCE_ANOMALY',
          receiver: r,
          layer: 'WORD_LAYER',
          scenario: 'MISSING_ARRIVAL',
          received: null,
          original: null,
          success: true
        };
        state.failures.push(event);
        workbench.persist(event, row);
      }
    }

  receiverTimeline.accept(receiver);
  if (v.accepted) {
    state.recentNormals.push({
      ...toDiagnosticEvent(row, v, ++state.diagnosticOrdinal),
      receiver,
      layer: 'WORD_LAYER'
    });
    if (state.recentNormals.length > NORMAL_WINDOW_LIMIT + 600)
      state.recentNormals.splice(0, state.recentNormals.length - NORMAL_WINDOW_LIMIT);
  } else {
    state.failures.push({
      time: t,
      record: ri,
      equipment_id: row.equipment_id,
      equipment_name: row.equipment_name,
      label: row.label_octal,
      parameter: row.parameter_name,
      receiver,
      layer: v.status.startsWith('CH10') ? 'RECORDING_LAYER' : 'OFFLINE_REFERENCE_COMPARISON',
      scenario: 'SOURCE_RECORD_REJECTED',
      detected: v.status,
      expected: '',
      original: row.raw_hex,
      received: row.raw_hex,
      success: false,
      kind: 'SOURCE_ANOMALY',
      origin: row.reference_source === 'LOCAL_CSV' ? 'LOCAL_CSV' : 'NASA_DERIVED',
      ordinal: ++state.diagnosticOrdinal
    });
  }

  if (receiver.symptoms.length) {
    const event = {
      ...toDiagnosticEvent(row, receiver, ++state.diagnosticOrdinal),
      kind: 'SOURCE_ANOMALY',
      receiver,
      layer: 'WORD_LAYER',
      scenario: 'RECEIVER_OBSERVATION',
      replay: true,
      success: true
    };
    state.failures.push(event);
    workbench.persist(event, row);
  }
  const scenario = state.scenarios[String(ri)];
  if (scenario) {
    const altered = { ...row, ...scenario.overrides };
    const fault = verifyNasaRow(altered, state.icd);
    addFailure(row, altered, fault, scenario.scenario, expectedCodes[scenario.scenario], true);
    addTrace(altered, fault, 'FAULT');
  }
  $('faultParity').disabled = false;
  $('faultRef').disabled = false;
  return v;
}
function addManualFault(type) {
  if (!state.sourceRow) return;
  const row = state.sourceRow;
  const changed =
    type === 'PARITY_BIT_FLIP'
      ? {
          raw_hex: ((decode429(row.raw_hex).raw ^ 1) >>> 0)
            .toString(16)
            .toUpperCase()
            .padStart(8, '0')
        }
      : { engineering_value: String(Number(row.engineering_value) + 123.456) };
  const altered = { ...row, ...changed };
  const v = verifyNasaRow(altered, state.icd);
  addFailure(row, altered, v, type, expectedCodes[type]);
  addTrace(altered, v, 'FAULT');
  banner(
    type === 'REFERENCE_TAMPER'
      ? 'OFFLINE_REFERENCE_COMPARISON · 참조 무결성 시험'
      : `수신 시험: ${v.status} · 원본 보존`,
    true
  );
  render();
}
async function fill() {
  if (!state.ready || state.loading || state.end || state.cursor >= state.total)
    return state.loadPromise;
  state.loading = true;
  const g = state.generation;
  const p = (async () => {
    try {
      const page = await api(`/api/arinc429/rows?from=${state.cursor}&count=512`);
      if (g !== state.generation) return;
      if (page.from !== state.cursor) throw Error('PAGE_CURSOR_MISMATCH');
      state.cursor = page.next;
      state.queue.push(...page.rows);
      state.end = page.end;
    } catch (e) {
      if (g === state.generation) {
        state.playing = false;
        banner(`READ FAILURE: ${e.message}`, true);
      }
    } finally {
      if (g === state.generation) {
        state.loading = false;
        state.loadPromise = null;
      }
    }
  })();
  state.loadPromise = p;
  return p;
}
function resetSession() {
  receiverTimeline.reset();
  state.generation++;
  state.playing = false;
  state.cursor = 0;
  state.queue = [];
  state.end = false;
  state.loading = false;
  state.loadPromise = null;
  state.accepted = 0;
  state.rejected = 0;
  state.decoded = 0;
  state.sourceRow = null;
  state.inspect = null;
  state.trace = [];
  state.recentNormals = [];
  state.diagSelectedKey = null;
  state.previousTime = -1;
  state.previousRecord = 0;
  $('faultParity').disabled = true;
  $('faultRef').disabled = true;
  $('bitGrid').replaceChildren();
  for (const id of [
    'inspectHex',
    'inspectSource',
    'inspectFields',
    'inspectValue',
    'inspectName',
    'inspectRef'
  ])
    $(id).textContent = '—';
  $('inspectParity').textContent = '대기';
  $('rxGate').textContent = '수신 대기';
  $('compareResult').textContent = '첫 ARINC 워드를 기다리고 있습니다.';
}
async function seekTo(seconds) {
  if (!state.ready || state.seekBusy) return;
  state.seekBusy = true;
  disableReplay(true);
  resetSession();
  state.clock = seconds;
  try {
    const pt = await api(`/api/arinc429/seek?seconds=${seconds}`);
    state.cursor = pt.from;
    await fill();
    while (state.queue.length && Number(state.queue[0].time_seconds_relative) <= seconds)
      processRow(state.queue.shift());
    banner(`시간 이동 ${clockFmt(seconds)} · 누적 오류 로그 보존`);
  } catch (e) {
    banner(`SEEK FAILED: ${e.message}`, true);
  } finally {
    state.seekBusy = false;
    disableReplay(false);
    render();
  }
}
function currentEvents() {
  const normals = state.recentNormals.slice(-NORMAL_WINDOW_LIMIT);
  const all = [...normals, ...state.failures].sort((a, b) => a.ordinal - b.ordinal);
  return all.filter(
    e =>
      state.diagnosticView === 'ALL' ||
      (state.diagnosticView === 'NORMAL' && category(e) === 'NORMAL') ||
      (state.diagnosticView === 'FAULT' && category(e) === 'DETECTED') ||
      (state.diagnosticView === 'MISSED' && category(e) === 'MISSED') ||
      (state.diagnosticView === 'LAYER' && category(e) === 'LAYER')
  );
}
function downloadDiagnosticCsv(rows, name) {
  const blob = new Blob([diagnosticCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function updateDiagnosticDetail(e) {
  if (!e) return;
  state.diagSelectedKey = e.ordinal;
  const parent = $('diagDetail');
  parent.replaceChildren();
  const evidence = document.createElement('div');
  evidence.innerHTML = ladder(e);
  parent.append(evidence);
  const intro = document.createElement('div');
  intro.className = 'diag-detail-heading';
  intro.textContent = `${e.kind === 'NORMAL' ? '정상 수신' : e.kind === 'FAULT' ? '합성 오류 주입' : '원본 이상'} · #${e.record} · ${e.equipment_name} (${e.equipment_id}) · Label ${e.label} · ${e.parameter}`;
  parent.append(intro);
  const facts = document.createElement('div');
  facts.className = 'diag-detail-facts';
  for (const [name, value] of [
    ['실험 시나리오 (수신 입력 아님)', e.scenario || '없음 (정상)'],
    ['계층별 관측', e.detected],
    ['오프라인 참조 분류', e.expected || '해당 없음'],
    [
      '판정',
      e.outcome === 'NOT_DETECTED'
        ? '검출 안 됨 (수신 수용)'
        : e.outcome === 'NO_CHANGE'
          ? '비트 변경 없음'
          : e.kind === 'NORMAL'
            ? '정상'
            : e.success
              ? '검출 일치'
              : '원인 확인 필요'
    ]
  ]) {
    const el = document.createElement('span');
    el.textContent = `${name}: ${value}`;
    facts.append(el);
  }
  parent.append(facts);
  // ARINC 429 is one transmitter broadcasting to receivers: there is no re-request path, so recovery is hold-last-valid until the label's next periodic word.
  if (e.kind !== 'NORMAL' && e.success) {
    const rec = document.createElement('div');
    rec.className = 'diag-recovery';
    rec.innerHTML =
      '<strong>복구 절차 · 모의</strong><ol><li>수신기가 이 워드를 거부 · 값으로 쓰지 않음</li><li>ARINC 429는 단방향 방송이라 재전송 요청 경로 없음</li><li>Label ' +
      String(e.label).replace(/[<>&"]/g, '') +
      '의 마지막 정상값을 유지 (표시에 유지값임을 표시)</li><li>송신기가 같은 Label을 주기적으로 다시 보내므로 다음 정상 워드 수신 시 갱신 · 복구</li></ol><small>원본 워드 ' +
      String(e.original).replace(/[<>&"]/g, '') +
      '는 손상 전 송신값 · 실제 항공기 버스 제어 아님</small>';
    parent.append(rec);
  }
  if (e.analysis) {
    const section = document.createElement('div');
    section.innerHTML = fieldEvidence(e.analysis);
    parent.append(section);
  }
  const diffs = changedBits(e.original, e.received),
    before = renderBitString(e.original),
    after = renderBitString(e.received);
  if (before && after) {
    const words = document.createElement('div');
    words.className = 'diag-bit-compare';
    for (const [title, hex, binary] of [
      ['원본 워드', e.original, before],
      ['수신/시험 워드', e.received, after]
    ]) {
      const line = document.createElement('div');
      line.className = 'diag-bitline';
      const label = document.createElement('strong');
      label.textContent = `${title} ${hex}`;
      line.append(label);
      const bitbox = document.createElement('div');
      bitbox.className = 'diag-bitgrid';
      for (let i = 0; i < 32; i++) {
        const bit = document.createElement('i');
        bit.textContent = binary[i];
        bit.title = `Bit ${32 - i}`;
        if (diffs.includes(32 - i)) bit.className = 'changed';
        bitbox.append(bit);
      }
      line.append(bitbox);
      words.append(line);
    }
    parent.append(words);
  }
  const message = document.createElement('p');
  message.className = 'diag-bit-explanation';
  message.textContent = diffs.length
    ? `변경된 비트: ${diffs.map(x => 'Bit ' + x).join(', ')}. 비트 변경은 검출 증상의 원인 후보일 뿐, 검출기만으로 고장 장비를 확정할 수 없습니다.`
    : e.kind === 'FAULT'
      ? '32비트 워드는 동일합니다. SSM/CH10 메타데이터 또는 검증용 참조값 변경을 확인해야 합니다.'
      : '변경 비트 없음 · 검증된 원본 수신';
  parent.append(message);
}
function renderDiagnostics() {
  const events = state.failures;
  $('diagNormal').textContent = state.accepted.toLocaleString();
  $('diagTotal').textContent = events.length.toLocaleString();
  $('diagEquip').textContent = new Set(events.map(e => e.equipment_id)).size;
  $('diagMiss').textContent = state.miss;
  $('diagStatus').textContent =
    `독립 수신 검출 ${events.filter(e => category(e) === 'DETECTED').length}건 · 실험 미검출 ${events.filter(e => category(e) === 'MISSED').length}건`;
  $('faultViewCount').textContent = events
    .filter(e => category(e) === 'DETECTED')
    .length.toLocaleString();
  $('normalViewCount').textContent = state.accepted.toLocaleString();
  $('allViewCount').textContent = (
    state.decoded + events.filter(e => e.kind === 'FAULT').length
  ).toLocaleString();
  const rows = currentEvents();
  const selection = {
    view: state.diagnosticView,
    text: $('diagSearch').value,
    equipment: $('diagEquipment').value,
    status: $('diagFilter').value
  };
  const found = selectDiagnosticEvents(rows, selection);
  const visible = found.slice(-85).reverse();
  const body = $('failureRows');
  body.replaceChildren();
  for (const e of visible) {
    const tr = document.createElement('tr');
    tr.className =
      (e.kind === 'NORMAL' ? 'row-normal' : 'row-fault') +
      (e.ordinal === state.diagSelectedKey ? ' row-selected' : '');
    const columns = [
      e.time.toFixed(3),
      category(e) === 'NORMAL'
        ? '정상'
        : category(e) === 'LAYER'
          ? '기록/참조'
          : category(e) === 'MISSED'
            ? '실험 미검출'
            : '수신 검출',
      `${e.equipment_name} (${e.equipment_id})`,
      e.label,
      e.parameter,
      e.detected,
      e.received
    ];
    columns.forEach((text, i) => {
      const td = document.createElement('td');
      td.textContent = text;
      if (i === 1) td.className = e.kind === 'NORMAL' ? 'good' : 'bad';
      if (i === 5) td.className = e.kind === 'NORMAL' ? 'good' : e.success ? 'warning' : 'bad';
      tr.append(td);
    });
    tr.addEventListener('click', () => {
      updateDiagnosticDetail(e);
      renderDiagnostics();
    });
    body.append(tr);
  }
  if (!body.children.length) {
    const tr = document.createElement('tr'),
      td = document.createElement('td');
    td.colSpan = 7;
    td.textContent = '조회 조건에 맞는 데이터가 없습니다.';
    tr.append(td);
    body.append(tr);
  }
  const oldest = state.recentNormals.length ? state.recentNormals[0].record : 0;
  $('diagWindowNote').textContent =
    `조회 ${found.length.toLocaleString()}건 중 최근 ${visible.length}건 표시 · 정상 원본은 누적 ${state.accepted.toLocaleString()}건 중 최근 ${Math.min(state.recentNormals.length, NORMAL_WINDOW_LIMIT).toLocaleString()}건만 조회·내보내기 (첫 보관 레코드 #${oldest}) · 이상/시험은 세션 누적 보존 · 로컬 기록 동의 시 재시작 후 저장 이력 조회 · 미동의 기록은 종료 전 CSV 저장`;
  const summary = equipmentSummary(events),
    key = summary.map(x => x.id + ':' + x.count).join(',');
  if (key !== state.diagEquipCacheKey) {
    state.diagEquipCacheKey = key;
    const parent = $('diagEquipSummary');
    parent.replaceChildren();
    if (!summary.length) parent.textContent = '아직 누적 오류가 없습니다.';
    else
      for (const it of summary) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'equip-chip';
        chip.textContent = `${it.name} (${it.id}) · ${it.count}`;
        chip.addEventListener('click', () => {
          $('diagEquipment').value = it.id;
          renderDiagnostics();
        });
        parent.append(chip);
      }
  }
  const equipSelect = $('diagEquipment');
  const available = new Set([...events, ...state.recentNormals].map(e => e.equipment_id));
  for (const eq of available) {
    if (![...equipSelect.options].some(o => o.value === eq)) {
      const row = [...events, ...state.recentNormals].find(e => e.equipment_id === eq),
        o = document.createElement('option');
      o.value = eq;
      o.textContent = `${row.equipment_name} (${eq})`;
      equipSelect.append(o);
    }
  }
}
function render() {
  fieldUI.update();
  $('rxCount').textContent = state.decoded.toLocaleString();
  $('passCount').textContent = state.accepted.toLocaleString();
  $('failCount').textContent = state.rejected.toLocaleString();
  $('fmsCount').textContent = state.failures
    .filter(e => category(e) === 'DETECTED')
    .length.toLocaleString();
  $('clock').textContent = clockFmt(state.clock);
  $('seek').value = String(Math.floor(state.clock));
  $('transportState').textContent = state.playing ? '재생 중' : '일시정지';
  $('play').textContent = state.playing ? '❚❚ 일시정지' : '▶ 재생';
  renderBitInspector();
  renderTrace();
  renderDiagnostics();
}
function loop(t) {
  const dt = Math.min(0.5, Math.max(0, (t - state.lastFrame) / 1000));
  state.lastFrame = t;
  if (state.playing && !state.seekBusy) {
    state.clock = Math.min(state.duration, state.clock + dt * state.speed);
    let n = 0;
    while (
      state.queue.length &&
      n < 10000 &&
      Number(state.queue[0].time_seconds_relative) <= state.clock
    ) {
      processRow(state.queue.shift());
      n++;
    }
    if (state.queue.length < 220 && !state.loading && !state.end) void fill();
    if (state.end && !state.queue.length) {
      state.playing = false;
      banner('기록 재생 완료');
    }
  }
  if (t - state.lastDraw > 200) {
    state.lastDraw = t;
    render();
  }
  requestAnimationFrame(loop);
}
$('play').addEventListener('click', async () => {
  if (state.playing) {
    state.playing = false;
    render();
    return;
  }
  if (state.end && !state.queue.length) await seekTo(0);
  if (!state.queue.length) await fill();
  state.playing = true;
  render();
});
$('step').addEventListener('click', async () => {
  state.playing = false;
  if (!state.queue.length) await fill();
  const row = state.queue.shift();
  if (row) {
    state.clock = Number(row.time_seconds_relative);
    processRow(row);
  }
  if (state.queue.length < 120) void fill();
  render();
});
$('restart').addEventListener('click', () => void seekTo(0));
$('seek').addEventListener('change', e => void seekTo(Number(e.target.value)));
$('speed').addEventListener('change', e => {
  state.speed = Number(e.target.value);
});
$('faultParity').addEventListener('click', () => addManualFault('PARITY_BIT_FLIP'));
$('faultRef').addEventListener('click', () => addManualFault('REFERENCE_TAMPER'));
for (const b of arincRoot.querySelectorAll('[data-view]'))
  b.addEventListener('click', () => {
    state.diagnosticView = b.dataset.view;
    state.diagSelectedKey = null;
    for (const el of arincRoot.querySelectorAll('[data-view]')) {
      const on = el === b;
      el.classList.toggle('active', on);
      el.setAttribute('aria-pressed', String(on));
    }
    if (
      state.diagnosticView === 'NORMAL' &&
      $('diagFilter').value !== 'ALL' &&
      $('diagFilter').value !== 'ACCEPT'
    )
      $('diagFilter').value = 'ALL';
    if (state.diagnosticView === 'FAULT' && $('diagFilter').value === 'ACCEPT')
      $('diagFilter').value = 'ALL';
    renderDiagnostics();
  });
$('diagFilter').addEventListener('change', renderDiagnostics);
$('diagEquipment').addEventListener('change', renderDiagnostics);
$('diagSearch').addEventListener('input', renderDiagnostics);
$('clearFailures').addEventListener('click', async () => {
  if (
    !confirm(
      '현재 세션 로그를 비우시겠습니까? 미저장 기록은 사라집니다. 저장된 이력은 삭제하지 않고 보관 처리합니다. 먼저 CSV를 내보낼 수 있습니다.'
    )
  )
    return;
  try {
    await clearSessionLog();
  } catch (e) {
    banner('보관 처리 실패: ' + e.message, true);
    return;
  }
  $('diagDetail').textContent =
    '현재 세션 로그 초기화 · 저장 이력은 보관 처리. 보관 이력 포함으로 다시 조회할 수 있습니다.';
  render();
});
$('exportFailures').addEventListener('click', () =>
  downloadDiagnosticCsv(state.failures, 'ARINC429_ALL_FAILURES_SESSION.csv')
);
$('exportVisible').addEventListener('click', () => {
  const selected = selectDiagnosticEvents(currentEvents(), {
    view: state.diagnosticView,
    text: $('diagSearch').value,
    equipment: $('diagEquipment').value,
    status: $('diagFilter').value
  });
  downloadDiagnosticCsv(selected, `ARINC429_${state.diagnosticView}_FILTERED_RECENT_SESSION.csv`);
});

const fieldUI = mountFieldUI(
  arincRoot,
  () => ({ row: state.sourceRow, icd: state.icd }),
  q => {
    if (!state.sourceRow || !state.icd) throw Error('원본 워드 없음');
    state.playing = false;
    if (q.timing) {
      const base = state.sourceRow,
        receiver = receiveTiming(timingInput(base, q.timing, state.policies), state.icd),
        evaluation = evaluate(receiver, {
          changed: true,
          detectability: q.timing === 'gap' ? 'DETECTABLE' : 'UNOBSERVABLE',
          timing: q.timing,
          negativeControl: q.timing !== 'gap'
        });
      const event = {
        time: Number(base.time_seconds_relative) + 4,
        record: Number(base.record_index),
        equipment_id: base.equipment_id,
        equipment_name: base.equipment_name,
        label: base.label_octal,
        parameter: base.parameter_name,
        kind: 'FAULT',
        origin: 'SYNTHETIC_INJECTION',
        scenario: 'TIMING_' + q.timing,
        detected: receiver.status,
        original: null,
        received: null,
        receiver,
        evaluation,
        layer: 'WORD_LAYER',
        outcome: evaluation.outcome,
        success: evaluation.detected,
        ordinal: ++state.diagnosticOrdinal
      };
      state.failures.push(event);
      workbench.persist(event, base);
      render();
      return { timingEvidence: ladder(event) };
    }
    q = {
      ...q,
      epoch: String(state.generation),
      policies: {
        ...(Object.keys(q.policies ?? {}).length
          ? q.policies
          : { signals: state.policies.signals }),
        enabled: state.policies.enabled
      }
    };
    const a = runExperiment(state.sourceRow, q, state.icd),
      base = state.sourceRow;
    const event = {
      time: a.time,
      source_timestamp: String(base.time_seconds_relative),
      injected_at: new Date().toISOString(),
      session_id: state.sessionId,
      record: a.sourceRecord,
      equipment_id: base.equipment_id,
      equipment_name: base.equipment_name,
      label: a.received.word.label,
      original_label: a.original.word.label,
      parameter: a.received.definition?.name ?? '미등록 Label',
      scenario: 'FIELD_' + a.field,
      field: a.field,
      injection_mode: a.mode,
      detected: a.received.status,
      detected_symptoms: a.received.symptoms.join(' | '),
      outcome: a.outcome,
      expected: '',
      original: a.originalHex,
      received: a.injected,
      numeric_delta: a.delta,
      original_value: a.original.value,
      received_value: a.received.value,
      original_unit: a.original.unit,
      received_unit: a.received.unit,
      receiver: a.received,
      evaluation: a.evaluation,
      layer: 'WORD_LAYER',
      policies: a.policies,
      analysis: a,
      success: a.evaluation.detected,
      kind: 'FAULT',
      origin: 'SYNTHETIC_INJECTION',
      ordinal: ++state.diagnosticOrdinal
    };
    state.failures.push(event);
    workbench.persist(event, base);
    if (event.success) state.detected++;
    else if (a.outcome === 'NOT_DETECTED') state.miss++;
    addTrace(
      { ...base, raw_hex: a.injected },
      { ...a.received, blind: true, details: '독립 참조 없는 수신 판정' },
      'FAULT'
    );
    window.dispatchEvent(
      new CustomEvent('app-arinc-diagnostic-event', {
        detail: { ...event, bus: Number(base.bus_index_0based) }
      })
    );
    banner(
      '필드 시험: ' + a.outcome + ' · 실제 검출 ' + a.received.status,
      a.outcome !== 'NO_CHANGE'
    );
    render();
    return a;
  }
);

const workbench = mountWorkbench(arincRoot, state, () => {
  renderDiagnostics();
});
// A local CSV has no publisher ICD: an unknown label there is not a fault, so those two rules are off for its rows.
const localPolicies = () => ({
  ...state.policies,
  enabled: { ...state.policies.enabled, UNKNOWN_LABEL: false, UNMAPPED_ICD: false }
});
// A later init (local CSV loaded while the first NASA init is still loading) wins; the older one stops.
let initGen = 0;
async function init() {
  const gen = ++initGen;
  if (!state.started) {
    state.started = true;
    requestAnimationFrame(loop);
  }
  try {
    const [meta, icd, faults] = await Promise.all([
      api('/api/arinc429/meta'),
      api('/api/arinc429/icd'),
      api('/api/arinc429/faults')
    ]);
    if (gen !== initGen) return;
    if (!meta.csvHashVerified) throw Error('DATASET_HASH_FAILED');
    state.icd = buildIcdIndex(icd.entries);
    state.scenarios = faults.scenarios;
    state.total = meta.rows;
    state.duration = meta.durationSeconds;
    $('seek').max = String(Math.floor(meta.durationSeconds));
    $('sourceTotal').textContent = meta.rows.toLocaleString();
    $('duration').textContent = '/ ' + clockFmt(meta.durationSeconds);
    state.ready = true;
    disableReplay(false);
    await fill();
    if (gen !== initGen) return;
    $('sourceStatus').textContent = meta.local
      ? `로컬 CSV ${meta.dataset} · SHA-256 ${meta.csvHash.slice(0, 12)}… · 합성 오류 없음`
      : `NASA 원본 SHA-256 확인 · 가상 오류 ${faults.count.toLocaleString()}건`;
    $('sourceDot').className = 'source-dot ready';
    banner(
      meta.local
        ? '로컬 ARINC CSV 준비 · 패리티·필드·SSM 구조 검사 (ICD 기준값 없음)'
        : '정상 NASA 데이터 + 별도 가상 오류 시나리오 준비 완료'
    );
    render();
  } catch (e) {
    $('sourceStatus').textContent = '초기화 실패';
    $('sourceDot').className = 'source-dot error';
    banner(e.message, true);
  }
}
// Archive (not delete) the session log, then empty it: used by the clear button and when the source CSV changes.
async function clearSessionLog() {
  await workbench.archive();
  state.failures = [];
  state.detected = 0;
  state.miss = 0;
  state.diagEquipCacheKey = '';
  state.diagSelectedKey = null;
  window.dispatchEvent(new CustomEvent('app-arinc-failures-cleared'));
}
async function reloadDataset() {
  await clearSessionLog().catch(e => banner('보관 처리 실패: ' + e.message, true));
  state.ready = false;
  disableReplay(true);
  resetSession();
  state.clock = 0;
  await init();
}
$('loadDataset').addEventListener('click', () => {
  useLocalDataset(null);
  return reloadDataset();
});
// Data Hub hands over a local ARINC CSV (canonical rows) and opens the replay on it.
window.appArincLoadLocal = async (rows, info) => {
  useLocalDataset(rows, info);
  await reloadDataset();
  arincRoot.getElementById('arincShowNasa')?.click();
  return localDataset();
};
void init();
