// MIL-STD-1553B direct practice: message setup, bit cells, fault injection, waveform and verdict.
import { mount1553DatasetViewer } from './dataset-ui.mjs';
import { mountBitCells, bitsValue, valueBits } from '../common/bit-cells.mjs';
import { getMil1553InputState } from './input-state.mjs';
import {
  MODELS,
  INJECTIONS,
  hex16,
  makeMessage,
  injectFault,
  receiveMessage,
  evaluateScenario,
  decodeCommand,
  decodeStatus,
  checkOddParity
} from './core.mjs';
import { encodeManchesterWord, decodeManchesterWord } from './waveform.mjs';
import { compareMessageFlow } from './message-flow.mjs';
import { describe1553Word } from './binary-view.mjs';
import { analyzeStatusWord } from './status-diagnostics.mjs';
import { MODE_LESSONS, modeLabInitial, rtModeState, simulateModeCommand } from './mode-lab.mjs';
let mounted = false;
const modelNames = {
  BC_TO_RT: 'BC → RT',
  RT_TO_BC: 'RT → BC',
  RT_TO_RT: 'RT → RT',
  RT_TO_ALL: 'RT → 전체 RT',
  BROADCAST: 'BC → 전체 RT',
  MODE_SYNC: 'Mode Code',
  MODE_CODE: 'Mode Code',
  MODE_CODE_BROADCAST: 'Broadcast Mode Code'
};
const kindNames = { COMMAND: 'COMMAND', DATA: 'DATA', STATUS: 'STATUS' };
const diagLabels = {
  PARITY_ERROR: '홀수 패리티 불일치',
  SYNC_ERROR: '동기 패턴 불일치',
  RT_MESSAGE_ERROR: 'RT가 메시지 오류 보고',
  RT_BUSY: 'RT 사용 중',
  RT_TERMINAL_FLAG: 'RT 단말 상태 이상',
  RT_SUBSYSTEM_FLAG: 'RT 하위 시스템 이상',
  STATUS_INSTRUMENTATION: 'STATUS 계측 비트 1 (예약 값 위반)',
  MESSAGE_LENGTH_MISMATCH: '워드 수 불일치',
  SIMULATED_RT_NO_RESPONSE: '가상 RT 상태 응답 누락',
  WORD_SEQUENCE_ERROR: '워드 순서 불일치',
  RT_STATUS_ADDRESS_MISMATCH: '응답 RT 주소 불일치',
  RT_TO_RT_COMMAND_MISMATCH: 'RT 간 명령 조건 불일치',
  RT_TO_ALL_COMMAND_MISMATCH: 'RT 전체 방송 명령 조건 불일치',
  STATUS_RESERVED: '상태 예약 비트 사용',
  UNSUPPORTED_MODE_CODE: '지원하지 않는 Mode Code (지원: 00000–00101, 01000)',
  MODE_BROADCAST_FORBIDDEN: '이 Mode Code는 Broadcast 불가',
  INVALID_BROADCAST_DIRECTION: 'Broadcast 방향 오류'
};
// Binary first: 0b0101010110101010 or 16 characters of 0/1/P (P = unused, sent as 0). HEX (55AA, 0x1234) is still accepted.
function parseWords(value) {
  const parts = value.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) throw Error('데이터를 입력해 줘. 예: 0b0101010110101010, 55AA');
  if (parts.length > 32) throw Error('최대 32개 Data Word를 지원해.');
  return parts.map(part => {
    const bin = part.match(/^(?:0b([01P]{1,16})|([01P]{16}))$/i);
    if (bin) return bitsValue((bin[1] ?? bin[2]).toUpperCase());
    if (!/^(?:0x)?[0-9a-fA-F]{1,4}$/i.test(part))
      throw Error('데이터는 2진수 16비트(0b…) 또는 4자리 이내 HEX로 입력해 줘.');
    return parseInt(part.replace(/^0x/i, ''), 16);
  });
}
function fieldLabels(word) {
  const v = word.value;
  if (word.kind === 'COMMAND') {
    const c = decodeCommand(v);
    return [
      ['RT', String(c.rt)],
      ['T/R', c.mode ? '1 · Mode 제어(데이터 없음)' : c.tr ? '송신' : '수신'],
      ['SA', String(c.sa)],
      [c.mode ? 'Mode Code' : '워드 수', String(c.mode ? c.modeCode : c.count)]
    ];
  }
  if (word.kind === 'STATUS') {
    const s = decodeStatus(v);
    return [
      ['RT', String(s.rt)],
      ['Message Error', s.flags.messageError ? '1' : '0'],
      ['Busy', s.flags.busy ? '1' : '0'],
      ['Terminal Flag', s.flags.terminalFlag ? '1' : '0']
    ];
  }
  return [
    ['Data', hex16(v)],
    ['Decimal', String(v)]
  ];
}
/** Word-level 1Mbps Manchester-II diagram: ideal +/- logic levels, not voltage acquisition. */
function addWaveform(detail, word) {
  const sample = encodeManchesterWord(word),
    decoded = decodeManchesterWord(sample.levels);
  const wrapper = document.createElement('div');
  wrapper.className = 'mil1553-wave-wrap';
  const heading = document.createElement('strong');
  heading.textContent = 'Manchester II · 선택 워드의 개념 파형 (20 μs)';
  wrapper.append(heading);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 700 104');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    '동기 신호 3마이크로초, 정보 16마이크로초, 패리티 1마이크로초의 이상화된 Manchester II 파형'
  );
  const make = (tag, attrs, content) => {
    const el = document.createElementNS(NS, tag);
    for (const [key, val] of Object.entries(attrs)) el.setAttribute(key, String(val));
    if (content !== undefined) el.textContent = content;
    svg.append(el);
    return el;
  };
  const x0 = 14,
    width = 670,
    dx = width / 40,
    yPos = 32,
    yNeg = 61;
  make('rect', { x: x0, y: 18, width: 6 * dx, height: 53, fill: '#234057', opacity: '.55' });
  make('rect', {
    x: x0 + 6 * dx,
    y: 18,
    width: 32 * dx,
    height: 53,
    fill: '#102336',
    opacity: '.8'
  });
  make('rect', {
    x: x0 + 38 * dx,
    y: 18,
    width: 2 * dx,
    height: 53,
    fill: '#38506e',
    opacity: '.6'
  });
  for (const [i, caption] of [
    [0, '0'],
    [6, '3 μs'],
    [40, '20 μs']
  ]) {
    const x = x0 + i * dx;
    make('line', {
      x1: x,
      y1: 16,
      x2: x,
      y2: 77,
      stroke: '#657b91',
      'stroke-dasharray': '2,3',
      'stroke-width': 0.7
    });
    make(
      'text',
      {
        x,
        y: 90,
        fill: '#9eb8ca',
        'font-size': 10,
        'text-anchor': i === 0 ? 'start' : i === 40 ? 'end' : 'middle'
      },
      caption
    );
  }
  let y = sample.levels[0] === 1 ? yPos : yNeg;
  let d = `M ${x0} ${y}`;
  for (let i = 0; i < sample.levels.length; i++) {
    const nx = x0 + (i + 1) * dx;
    d += ` H ${nx.toFixed(2)}`;
    if (i + 1 < sample.levels.length) {
      const nextY = sample.levels[i + 1] === 1 ? yPos : yNeg;
      if (nextY !== y) {
        d += ` V ${nextY}`;
        y = nextY;
      }
    }
  }
  make('path', {
    d,
    stroke: '#75d4f3',
    'stroke-width': 2,
    fill: 'none',
    'stroke-linejoin': 'round'
  });
  make(
    'text',
    { x: x0 + 3 * dx, y: 12, fill: '#cbdbe5', 'font-size': 10, 'text-anchor': 'middle' },
    'SYNC'
  );
  make(
    'text',
    { x: x0 + 22 * dx, y: 12, fill: '#cbdbe5', 'font-size': 10, 'text-anchor': 'middle' },
    'INFO 16 bits'
  );
  make(
    'text',
    { x: x0 + 39 * dx, y: 12, fill: '#cbdbe5', 'font-size': 10, 'text-anchor': 'middle' },
    'P'
  );
  wrapper.append(svg);
  const result = document.createElement('div');
  result.className = 'mil1553-wave-caption';
  const expectedSync = word.kind === 'DATA' ? 'DATA' : 'CMD/STATUS';
  const asExpected = decoded.syncType === expectedSync;
  result.textContent =
    `파형 독립 해독: ${decoded.value === null ? '해독 불가' : hex16(decoded.value)} · ` +
    `동기 ${decoded.syncType} · ${decoded.errors.length ? decoded.errors.join(', ') : '워드 검사 정상'}` +
    (asExpected ? '' : ' · 메시지 종류와 동기 신호 불일치');
  if (!decoded.ok || !asExpected) result.classList.add('mil1553-wave-warning');
  wrapper.append(result);
  const caution = document.createElement('div');
  caution.className = 'mil1553-wave-caution';
  caution.textContent =
    '소프트웨어 생성 디지털 파형 · 실제 전압, 배선, 버스 전환시간 및 오실로스코프 계측 아님';
  wrapper.append(caution);
  detail.append(wrapper);
}
export async function initMil1553UI() {
  if (mounted) return;
  mounted = true;
  const host = document.getElementById('view-mil1553');
  if (!host) {
    mounted = false;
    return;
  }
  const root = host.attachShadow({ mode: 'open' });
  try {
    const response = await fetch('./modules/mil1553/view.html');
    if (!response.ok) throw Error('WORKSPACE_HTTP_' + response.status);
    root.innerHTML =
      '<link rel="stylesheet" href="./modules/mil1553/style.css">' + (await response.text());
    const get = id => root.getElementById(id);
    const history = [];
    const state = { words: [], chosen: -1 };
    let modeLab = modeLabInitial();
    function selectedRoute() {
      const route = get('mil1553Model').value;
      const mode =
        (route === 'BC_TO_RT' || route === 'BROADCAST') &&
        get('mil1553PayloadKind').value === 'MODE_CODE';
      return {
        route,
        mode,
        model: mode ? 'MODE_SYNC' : route,
        broadcast: mode && route === 'BROADCAST'
      };
    }
    function updateMode() {
      const choice = selectedRoute();
      const { route, mode, model, broadcast } = choice;
      const kindWrap = get('mil1553PayloadKindWrap');
      const canChooseKind = route === 'BC_TO_RT' || route === 'BROADCAST';
      kindWrap.hidden = !canChooseKind;
      kindWrap.style.display = canChooseKind ? '' : 'none';
      get('mil1553PayloadKind').disabled = !canChooseKind;
      const codeSelect = get('mil1553ModeCode');
      // Broadcast is a route, never a free-floating Mode Code checkbox.
      // Codes 00000 and 00010 are not legal broadcasts; preserve command safety.
      for (const option of codeSelect.options) {
        const lesson = MODE_LESSONS[Number(option.value)];
        option.disabled = mode && broadcast && !lesson?.broadcast;
      }
      if (mode && broadcast && codeSelect.selectedOptions[0]?.disabled) codeSelect.value = '1';
      const modeCode = Number(codeSelect.value);
      const lesson = MODE_LESSONS[modeCode];
      const presentation = getMil1553InputState(model, broadcast);
      // Keep hidden field values intact when changing the message route.
      for (const [wrapperId, inputId, visible] of [
        ['mil1553RtWrap', 'mil1553Rt', presentation.showRt],
        ['mil1553SourceRtWrap', 'mil1553SourceRt', presentation.showSourceRt],
        ['mil1553SaWrap', 'mil1553Sa', presentation.showSa],
        ['mil1553DataWrap', 'mil1553Data', presentation.showData]
      ]) {
        const wrapper = get(wrapperId),
          input = get(inputId);
        wrapper.hidden = !visible;
        wrapper.style.display = visible ? '' : 'none';
        input.disabled = !visible;
      }
      for (const [id, visible] of [
        ['mil1553ModeCodeWrap', mode],
        ['mil1553ModeBusWrap', mode && (modeCode === 4 || modeCode === 5)],
        ['mil1553ModeAcceptWrap', mode && modeCode === 0]
      ]) {
        const wrapper = get(id);
        wrapper.hidden = !visible;
        wrapper.style.display = visible ? '' : 'none';
        wrapper.querySelector('select').disabled = !visible;
      }
      const tip = get('mil1553ModeTip');
      tip.hidden = !mode;
      if (mode) {
        const rt = Number(get('mil1553Rt').value);
        const old = Number.isInteger(rt) && rt >= 0 && rt <= 30 ? rtModeState(modeLab, rt) : null;
        const direction = broadcast
          ? 'BC → 전체 RT: COMMAND 1개 · RT STATUS 응답 없음'
          : `BC → RT${rt}: COMMAND 1개 · RT${rt} → BC: STATUS 1개`;
        tip.textContent =
          `${direction} · ${modeCode.toString(2).padStart(5, '0')} ${lesson.name} · ${lesson.description} ${lesson.effect}` +
          (old && !broadcast
            ? ` · RT${rt} 송신 A:${old.busA ? 'ON' : 'OFF'} B:${old.busB ? 'ON' : 'OFF'}`
            : '') +
          ' · T/R=1은 이 명령 형식의 규칙이며, 명령 발신자는 BC';
      }
      const needsData = new Set([
        'DATA_CORRUPT',
        'DATA_VALID_PARITY',
        'DATA_MISSING',
        'SYNC_ERROR'
      ]);
      const needsStatus = new Set(['STATUS_MISSING', 'STATUS_ERROR']);
      const showStatusScenario = route === 'BC_TO_RT' && (!mode || modeCode === 1);
      const statusWrap = get('mil1553StatusScenarioWrap'),
        statusSelect = get('mil1553StatusScenario');
      statusWrap.hidden = !showStatusScenario;
      statusWrap.style.display = showStatusScenario ? '' : 'none';
      statusSelect.disabled = !showStatusScenario;
      if (!showStatusScenario) statusSelect.value = 'NORMAL';
      for (const option of get('mil1553Fault').options)
        option.disabled =
          (mode && needsData.has(option.value)) ||
          ((route === 'BROADCAST' || (presentation.broadcast && model !== 'RT_TO_ALL')) &&
            needsStatus.has(option.value));
      if (get('mil1553Fault').selectedOptions[0]?.disabled) get('mil1553Fault').value = 'NONE';
    }
    function showWord(index) {
      const word = state.words[index];
      if (!word) return;
      state.chosen = index;
      get('mil1553Selected').textContent =
        `#${index + 1} · ${kindNames[word.kind]} · ${hex16(word.value)}`;
      const detail = get('mil1553Detail');
      detail.replaceChildren();
      const decodedBits = describe1553Word(word);
      const view = document.createElement('section');
      view.className = 'mil1553-binary-panel';
      view.setAttribute('aria-label', '16비트 원시 정보와 필드별 의미');
      const title = document.createElement('div');
      title.className = 'mil1553-binary-title';
      title.textContent = `16비트 정보 · ${decodedBits.kind} · 원본 확인 ${hex16(word.value)}`;
      view.append(title);
      const groups = document.createElement('div');
      groups.className = 'mil1553-binary-groups';
      for (const group of decodedBits.groups) {
        const block = document.createElement('span');
        block.className = `mil1553-binary-group mil1553-binary-group-${group.type}`;
        block.style.gridColumn = `span ${group.width}`;
        block.title = `${group.label} · 비트 ${group.msb}~${group.lsb} · ${group.description}`;
        block.textContent = group.short;
        groups.append(block);
      }
      view.append(groups);
      const strip = document.createElement('div');
      strip.className = 'mil1553-binary-strip';
      for (const bit of decodedBits.bits) {
        const cell = document.createElement('div');
        cell.className = `mil1553-binary-cell mil1553-binary-cell-${bit.type}`;
        cell.title = `비트 ${bit.position} · ${bit.role} · 값 ${bit.value} · ${bit.meaning}`;
        const index = document.createElement('small');
        index.textContent = String(bit.position);
        const value = document.createElement('strong');
        value.textContent = String(bit.value);
        cell.append(index, value);
        strip.append(cell);
      }
      view.append(strip);
      const syncParity = document.createElement('div');
      syncParity.className = 'mil1553-binary-sync';
      syncParity.textContent = `SYNC 3μs: ${decodedBits.sync} · 정보 16비트 · Parity 1비트: ${word.parity} (${decodedBits.parityValid ? '정상' : '오류'})`;
      if (!decodedBits.parityValid) syncParity.classList.add('mil1553-binary-parity-fail');
      view.append(syncParity);
      const legend = document.createElement('div');
      legend.className = 'mil1553-binary-legend';
      for (const group of decodedBits.groups) {
        const item = document.createElement('div');
        item.textContent = `${group.label} [${group.msb}${group.width > 1 ? '~' + group.lsb : ''}]: ${group.description}`;
        legend.append(item);
      }
      view.append(legend);
      if (word.kind === 'STATUS') {
        const diag = analyzeStatusWord(word);
        const panel = document.createElement('section');
        panel.className = 'mil1553-binary-panel';
        panel.setAttribute('aria-label', 'RT STATUS 독립 진단');
        const heading = document.createElement('div');
        heading.className = 'mil1553-binary-title';
        heading.textContent = `RT${diag.rt} STATUS 진단 · ${diag.raw} · ${diag.wordValid ? '워드 형식 정상' : '워드 형식 오류'}`;
        panel.append(heading);
        const summary = document.createElement('p');
        summary.textContent = `분류: ${diag.classification} · 홀수 패리티 ${diag.parityValid ? '정상' : '오류'} · 예약 비트 ${diag.reservedValid ? '000' : '오류'}`;
        panel.append(summary);
        const flags = document.createElement('div');
        flags.className = 'fields';
        if (diag.active.length === 0) {
          const item = document.createElement('span');
          item.textContent = '설정된 상태 플래그 없음';
          flags.append(item);
        }
        for (const flag of diag.active) {
          const item = document.createElement('span');
          item.textContent = `${flag.code}: ${flag.label} [${flag.severity}]`;
          item.title = `${flag.detail} · 다음 확인: ${flag.action}`;
          flags.append(item);
        }
        panel.append(flags);
        const caution = document.createElement('p');
        caution.textContent =
          '상태 비트는 RT의 보고이며, STATUS 자체의 손상과 별개입니다. RT 상태와 BC 후속 조치는 소프트웨어 시나리오이며 실제 장비 측정이 아닙니다.';
        panel.append(caution);
        detail.append(panel);
      }
      detail.append(view);
      const fields = document.createElement('div');
      fields.className = 'fields';
      for (const [label, value] of fieldLabels(word)) {
        const x = document.createElement('span');
        x.textContent = `${label}: ${value}`;
        fields.append(x);
      }
      detail.append(fields);
      const note = document.createElement('p');
      note.textContent = `송신 주체: ${word.sender} · 홀수 패리티: ${checkOddParity(word.value, word.parity) ? '정상' : '오류'} · 정보 16비트, 패리티 1비트`;
      detail.append(note);
      addWaveform(detail, word);
      for (const row of get('mil1553Stream').querySelectorAll('.mil1553-word'))
        row.classList.toggle('active', Number(row.dataset.index) === index);
    }
    function showStream(words) {
      state.words = words;
      const host = get('mil1553Stream');
      host.replaceChildren();
      words.forEach((w, i) => {
        const line = document.createElement('button');
        line.type = 'button';
        line.className = 'mil1553-word';
        line.dataset.index = String(i);
        for (const t of [
          String(i + 1).padStart(2, '0'),
          kindNames[w.kind],
          w.value.toString(2).padStart(16, '0'),
          w.sender,
          checkOddParity(w.value, w.parity) ? 'P✓' : 'P!'
        ]) {
          const cell = document.createElement('span');
          cell.textContent = t;
          if (t === 'P!') cell.className = 'word-bad';
          line.append(cell);
        }
        line.title = `${kindNames[w.kind]} ${hex16(w.value)} · 16비트 ${w.value.toString(2).padStart(16, '0')}`;
        line.addEventListener('click', () => showWord(i));
        host.append(line);
      });
      showWord(0);
    }
    function showMessageFlow(model, baseWords, receivedWords, opts) {
      const sequence = get('mil1553Stream');
      const trace = compareMessageFlow(model, baseWords, receivedWords, opts);
      const wrap = document.createElement('section');
      wrap.className = 'mil1553-message-flow';
      const title = document.createElement('div');
      title.className = 'mil1553-flow-title';
      title.textContent = 'BC / RT 전송 경로 · 예상 ↔ 수신';
      wrap.append(title);
      for (const part of trace.steps) {
        const item = document.createElement('div');
        item.className = 'mil1553-flow-line';
        item.dataset.change = part.change;
        const route = document.createElement('span');
        route.className = 'mil1553-flow-route';
        route.textContent = `${part.from} → ${part.to}`;
        item.append(route);
        const payload = document.createElement('span');
        payload.className = 'mil1553-flow-value';
        const ref = part.expectedValue == null ? '—' : hex16(part.expectedValue);
        const actual = part.actualValue == null ? '누락' : hex16(part.actualValue);
        let changeText = '';
        if (part.change === 'CHANGED') {
          const details = [];
          if (part.expectedValue !== part.actualValue) details.push(`${ref} → ${actual}`);
          if (part.expectedParity !== part.actualParity)
            details.push(`P${part.expectedParity}→P${part.actualParity}`);
          if (part.expectedSync !== part.actualSync)
            details.push(`SYNC ${part.expectedSync}→${part.actualSync}`);
          changeText = ' · ' + details.join(', ');
        }
        payload.textContent = `${part.kind} ${ref}${changeText}`;
        item.append(payload);
        const status = document.createElement('span');
        status.className = 'mil1553-flow-state';
        status.textContent = { MATCH: '일치', CHANGED: '변경', MISSING: '누락', EXTRA: '추가' }[
          part.change
        ];
        item.append(status);
        item.title = part.why;
        wrap.append(item);
      }
      const note = document.createElement('div');
      note.className = 'mil1553-flow-note';
      note.textContent =
        trace.monitor +
        ' 실제 RT 응답 지연·워드 간격은 구현하지 않았습니다. 위 비교는 시험용 기대 기록과 수신 기록의 차이이며 수신기의 검출 결과와 별개입니다.';
      wrap.append(note);
      sequence.append(wrap);
    }
    function renderHistory() {
      const div = get('mil1553History');
      div.replaceChildren();
      for (const e of history.slice(-25).reverse()) {
        const row = document.createElement('div');
        row.textContent = `${e.no} · ${e.model} · ${e.fault} → ${e.verdict} (${e.errors.join(', ') || '증상 없음'})`;
        div.append(row);
      }
    }
    function run() {
      try {
        const choice = selectedRoute();
        const { model, broadcast: modeBroadcast, route, mode } = choice;
        const fault = get('mil1553Fault').value;
        if (!Object.values(MODELS).includes(model) || !Object.values(INJECTIONS).includes(fault))
          throw Error('선택한 시험을 지원하지 않아.');
        const modeCode = Number(get('mil1553ModeCode').value);
        const rt = Number(get('mil1553Rt').value);
        const faultBlocksCommand = fault === 'COMMAND_PARITY';
        const statusScenario = get('mil1553StatusScenario').disabled
          ? 'NORMAL'
          : get('mil1553StatusScenario').value;
        const scenarioFlags = {
          NORMAL: {},
          SERVICE_REQUEST: { serviceRequest: true },
          BUSY: { busy: true },
          SUBSYSTEM_FLAG: { subsystemFlag: true },
          TERMINAL_FLAG: { terminalFlag: true }
        };
        if (!Object.hasOwn(scenarioFlags, statusScenario))
          throw Error('STATUS_SCENARIO_UNSUPPORTED');
        const projected =
          model === 'MODE_SYNC'
            ? simulateModeCommand(modeLab, {
                rt,
                modeCode,
                broadcast: modeBroadcast,
                bus: get('mil1553ModeBus').value,
                accept: get('mil1553ModeAccept').value === 'YES',
                statusFlags: scenarioFlags[statusScenario]
              })
            : null;
        const base = makeMessage(model, {
          rt,
          sourceRt: Number(get('mil1553SourceRt').value),
          sa: Number(get('mil1553Sa').value),
          broadcast: modeBroadcast,
          data: model === 'MODE_SYNC' ? [0x55aa] : parseWords(get('mil1553Data').value),
          statusFlags: scenarioFlags[statusScenario],
          modeCode,
          modeStatusValue: projected?.statusValue ?? undefined
        });
        const changed = injectFault(base, fault);
        const evaluated = evaluateScenario(base, changed);
        const rx = evaluated.result;
        // If the COMMAND itself is invalid, the RT must not execute this mode.
        // STATUS corruption/loss after a valid COMMAND does not cancel the RT action.
        if (projected && !faultBlocksCommand) modeLab = projected.next;
        if (projected) updateMode();
        get('mil1553Verdict').textContent = rx.verdict === 'ACCEPT' ? '수신 승인' : '수신 거부';
        get('mil1553Verdict').className = rx.verdict === 'ACCEPT' ? 'good' : 'bad';
        get('mil1553Layout').textContent = mode
          ? modeBroadcast
            ? 'BC → 전체 RT · Mode'
            : 'BC → RT · Mode'
          : modelNames[rx.layout] || rx.layout;
        get('mil1553Count').textContent = String(rx.words.length);
        get('mil1553ErrCount').textContent = String(rx.errors.length);
        const actuatorCandidate =
          model === MODELS.BC_TO_RT &&
          Number(get('mil1553Rt').value) === 5 &&
          Number(get('mil1553Sa').value) === 1;
        get('mil1553Actuator').textContent = actuatorCandidate
          ? rx.details?.actuatorActivated
            ? '동작'
            : '미동작'
          : model === MODELS.BC_TO_RT
            ? '대상 외'
            : '해당 없음';
        showStream(changed.words);
        showMessageFlow(model, base.words, changed.words, {
          rt: Number(get('mil1553Rt').value),
          sourceRt: Number(get('mil1553SourceRt').value)
        });
        const bin16 = w => w.value.toString(2).padStart(16, '0');
        let dataNo = -1;
        const silentDiff = base.words
          .map((w, i) =>
            w.kind === 'DATA' &&
            ++dataNo >= 0 &&
            changed.words[i] &&
            changed.words[i].value !== w.value
              ? `DATA ${dataNo}: 보내려던 ${bin16(w)} → 받은 ${bin16(changed.words[i])}`
              : ''
          )
          .filter(Boolean)
          .join(' / ');
        const extra = evaluated.missed
          ? ` · ⚠ 조용한 오류: 수신기는 승인했지만 값이 바뀜${silentDiff ? ' · ' + silentDiff : ''} · 패리티 검사로는 검출 불가.`
          : evaluated.detected
            ? ' · 수신기가 변경된 워드를 거부함.'
            : '';
        const goodNote =
          model === MODELS.MODE_SYNC
            ? faultBlocksCommand
              ? '명령 패리티 오류: RT는 Mode Code를 수행하지 않음.'
              : projected.display +
                ` · BC → ${modeBroadcast ? '전체 RT' : `RT${rt}`} COMMAND ${modeCode.toString(2).padStart(5, '0')} (T/R=1) · DATA 없음. ` +
                (modeBroadcast ? 'Broadcast: STATUS 응답 없음.' : `RT${rt} → BC: STATUS 응답.`)
            : model === MODELS.BROADCAST
              ? 'Broadcast: 수신 RT는 STATUS를 송신하지 않음(규격상 정상). 개별 RT 수신 확인은 별도 필요.'
              : model === MODELS.RT_TO_ALL
                ? 'RT→전체 RT Broadcast: BC가 전체에 RECEIVE 명령, 송신 RT에 TRANSMIT 명령을 보냄. 송신 RT STATUS 1개와 DATA만 버스에 나타나며 수신 RT는 STATUS를 회신하지 않음. 개별 수신 성공은 이 기록만으로 확인 불가.'
                : '규격상 수신 검사 통과.';
        const receivedStatus = changed.words
          .filter(w => w.kind === 'STATUS')
          .map(analyzeStatusWord);
        const statusNotes = receivedStatus
          .map(
            d =>
              `RT${d.rt} STATUS ${d.raw}: ${d.classification} (${d.wordValid ? '워드 형식 정상' : '워드 형식 오류'})`
          )
          .join(' / ');
        get('mil1553Diagnosis').textContent =
          (rx.errors.length
            ? rx.errors.map(e => diagLabels[e] || e).join(' / ') +
              extra +
              (model === MODELS.MODE_SYNC ? ' · ' + goodNote : '')
            : goodNote + extra) + (statusNotes ? ' · ' + statusNotes : '');
        window.appDiagnosis?.ingestMILResult({
          session: 'MIL1553_SOFTWARE_LAB',
          sequence: history.length + 1,
          model,
          rt,
          sourceRt: Number(get('mil1553SourceRt').value),
          faultRequested: fault,
          missed: evaluated.missed,
          verdict: rx.verdict,
          errors: [...rx.errors],
          words: changed.words,
          baseWords: base.words,
          evidence: statusNotes,
          provenance: 'SOFTWARE_MODEL',
          time: new Date().toISOString()
        });
        history.push({
          no: history.length + 1,
          model: mode
            ? `${modeBroadcast ? 'BC→전체 RT' : 'BC→RT'} Mode ${modeCode.toString(2).padStart(5, '0')}`
            : model,
          fault,
          statusScenario,
          verdict: rx.verdict,
          errors: rx.errors,
          words: rx.words.map(w => hex16(w.value)).join(' '),
          missed: evaluated.missed,
          status: statusNotes
        });
        if (history.length > 200) history.shift();
        renderHistory();
      } catch (e) {
        get('mil1553Verdict').textContent = '입력 확인';
        get('mil1553Verdict').className = 'bad';
        get('mil1553Diagnosis').textContent = e.message;
      }
    }
    get('mil1553Model').addEventListener('change', updateMode);
    get('mil1553PayloadKind').addEventListener('change', updateMode);
    get('mil1553ModeCode').addEventListener('change', updateMode);
    get('mil1553Rt').addEventListener('change', updateMode);
    get('mil1553ModeBus').addEventListener('change', updateMode);
    get('mil1553ModeAccept').addEventListener('change', updateMode);
    get('mil1553Send').addEventListener('click', run);
    // Binary-first editor: RT, Subaddress and each DATA word as bit cells (0 -> 1 -> P). The number/text inputs stay in sync.
    const bitHost = root.ownerDocument.createElement('div');
    bitHost.className = 'mil1553-bitcells';
    get('mil1553DirectToolbar').after(bitHost);
    const dataBits = () => {
      try {
        return parseWords(get('mil1553Data').value).map(v => valueBits(v, 16));
      } catch {
        return null;
      }
    };
    const fieldsFor = words => [
      { key: 'rt', label: 'RT 주소', width: 5, bits: valueBits(get('mil1553Rt').value, 5) },
      { key: 'sa', label: 'Subaddress', width: 5, bits: valueBits(get('mil1553Sa').value, 5) },
      ...words.map((bits, i) => ({ key: 'd' + i, label: 'DATA ' + i, width: 16, bits }))
    ];
    const cells = mountBitCells(bitHost, {
      fields: fieldsFor(dataBits() ?? ['0101010110101010']),
      onChange: (key, bits, all) => {
        if (key === 'rt' || key === 'sa') {
          get(key === 'rt' ? 'mil1553Rt' : 'mil1553Sa').value = String(bitsValue(bits));
          if (key === 'rt') updateMode();
        } else
          get('mil1553Data').value = Object.keys(all)
            .filter(k => k[0] === 'd')
            .map(k => '0b' + all[k])
            .join(' ');
      }
    });
    get('mil1553Data').value =
      dataBits()
        ?.map(b => '0b' + b)
        .join(' ') ?? get('mil1553Data').value;
    get('mil1553Data').addEventListener('input', () => {
      const words = dataBits();
      if (words) cells.setFields(fieldsFor(words));
    });
    for (const id of ['mil1553Rt', 'mil1553Sa'])
      get(id).addEventListener('input', () =>
        cells.set(id === 'mil1553Rt' ? 'rt' : 'sa', valueBits(get(id).value, 5))
      );
    const showCells = () => {
      bitHost.hidden = !!get('mil1553DataWrap').hidden && !!get('mil1553RtWrap').hidden;
    };
    for (const id of ['mil1553Model', 'mil1553PayloadKind'])
      get(id).addEventListener('change', showCells);
    get('mil1553Export').addEventListener('click', () => {
      const lines = [
        [
          'sequence',
          'model',
          'injection',
          'receiver_verdict',
          'observed_errors',
          'word_hex',
          'injection_missed',
          'modeled_status_scenario',
          'status_diagnosis'
        ],
        ...history.map(x => [
          x.no,
          x.model,
          x.fault,
          x.verdict,
          x.errors.join('|'),
          x.words,
          x.missed,
          x.statusScenario,
          x.status
        ])
      ];
      const csv =
        '\ufeff' +
        lines
          .map(row => row.map(cell => '"' + String(cell).replace(/"/g, '""') + '"').join(','))
          .join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'MIL1553B_SOFTWARE_TEST_RESULTS.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });
    updateMode();
    mount1553DatasetViewer(root);
  } catch (e) {
    host.textContent = 'MIL-STD-1553B 화면을 불러오지 못했습니다: ' + e.message;
    mounted = false;
  }
}
