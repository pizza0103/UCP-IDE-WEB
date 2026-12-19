// ARINC 429 direct practice: binary field input, bit cells, decode, field faults and silent error.
import { arincRoot } from '../runtime-context.mjs';
/** Standalone logical ARINC429 training bus. NEVER writes to NASA RX/FMS. */
import {
  LAB_ICD,
  SSM,
  encodeBnr,
  encodeBcd,
  decodeWord,
  interpret,
  timingPlan,
  injectBitFlip,
  injectTwoBitFlip,
  numberToLabel
} from './training-engine.mjs';
import { compareTrainingWords, fieldOfBit, FIELD_MEANING } from './word-education.mjs';
import { buildWordGuide } from './word-guide.mjs';
import {
  EXAMPLE_GROUND_SPEED_WORD,
  FIELD_WIDTHS,
  parseBinaryWord,
  fieldBitsFromWord,
  composeFieldWord,
  decodeTeachingWord,
  bitsOf
} from './word-input.mjs';
import { mountBitCells, bitsValue } from '../../common/bit-cells.mjs';
import {
  TARGET_FIELDS,
  FIELD_ORDER,
  fieldBits,
  injectTargetFault,
  wireCompare
} from './field-fault-lab.mjs';
import { describeFieldFaultImpact } from './field-fault-impact.mjs';
const el = id => arincRoot.getElementById(id);
let tx = null,
  last = null,
  origin = 'TX';
const label = el('labLabel'),
  value = el('labValue'),
  ssm = el('labSsm'),
  sdi = el('labSdi');
// Insert the bit inspector inside the isolated lab in standalone and unified views.
const labInspector = document.createElement('div');
labInspector.className = 'arinc-edu-inspector';
labInspector.id = 'labEduInspector';
const advancedSignal = el('labWave').closest('.arinc-advanced-signal');
advancedSignal.insertBefore(labInspector, advancedSignal.querySelector('.wave-title'));
advancedSignal.addEventListener('toggle', () => {
  if (advancedSignal.open) requestAnimationFrame(draw);
});

/** One A→B→C teaching surface, reusing real inputs and one shared SVG. */
function makeStage(name, title) {
  const section = document.createElement('section');
  section.className = `arinc-stage arinc-stage-${name}`;
  const h = document.createElement('h3');
  h.textContent = title;
  section.append(h);
  return section;
}
function mountTeachingSurface() {
  const lab = arincRoot.querySelector('.lab-panel'),
    advanced = el('arincAdvancedPanel');
  const surface = document.createElement('div');
  surface.className = 'arinc-teaching-surface';
  const a = makeStage('input', 'A · 수신 워드 입력과 해석');
  const b = makeStage('wave', 'B · 비트 파형 (Bipolar RZ)');
  const c = makeStage('fault', 'C · 필드별 오류 비교');
  surface.append(a, b, c);
  lab.append(surface);
  a.append(lab.querySelector('.arinc-word-input'));
  const verdict = document.createElement('div');
  verdict.id = 'arincCompactVerdict';
  verdict.className = 'arinc-compact-verdict pending';
  verdict.setAttribute('role', 'status');
  verdict.setAttribute('aria-live', 'polite');
  verdict.textContent = '워드를 입력하고 디코딩하면 수신 판정이 표시됩니다.';
  a.append(verdict);
  const fault = el('arincTargetedFault');
  c.append(fault);
  const fast = document.createElement('div');
  fast.id = 'arincFaultSummary';
  fast.className = 'arinc-fault-summary';
  fast.setAttribute('aria-live', 'polite');
  fast.textContent =
    'Label=종류 · SDI=구분 · DATA=값 · SSM=상태 · Parity=오류 검사. 바꿔 볼 필드를 선택하세요.';
  const quick = fault.querySelector('.arinc-fault-quick');
  const modeLine = document.createElement('div');
  modeLine.className = 'arinc-fault-mode-line';
  const modeLabel = document.createElement('label');
  modeLabel.textContent = '오류 주입 방식 · ';
  const modeSelect = document.createElement('select');
  modeSelect.id = 'arincFaultMode';
  modeSelect.setAttribute('aria-label', 'ARINC field fault parity handling mode');
  for (const [v, t] of [
    ['RECALCULATE', '내용 변경 · 패리티 자동 재계산 (기본)'],
    ['PRESERVE', '전송 손상 · 패리티 유지']
  ]) {
    const option = document.createElement('option');
    option.value = v;
    option.textContent = t;
    modeSelect.append(option);
  }
  const modeHint = document.createElement('span');
  modeHint.className = 'arinc-fault-mode-hint';
  modeHint.textContent =
    '정보 필드를 수정하면 bit 32를 자동으로 맞춥니다. 실제 전송 중 단일 비트 손상과는 다릅니다.';
  modeSelect.addEventListener('change', () => {
    modeHint.textContent =
      modeSelect.value === 'RECALCULATE'
        ? '정보 필드를 수정하면 bit 32를 자동으로 맞춥니다. 실제 전송 중 단일 비트 손상과는 다릅니다.'
        : '정보 비트만 변경하고 패리티를 보존하여 수신기의 홀수 패리티 검사 결과를 확인합니다.';
  });
  modeLabel.append(modeSelect);
  modeLine.append(modeLabel, modeHint);
  quick.after(modeLine);
  modeLine.after(fast);
  const bitDiff = document.createElement('div');
  bitDiff.id = 'arincFaultWordDiff';
  bitDiff.className = 'arinc-fault-word-diff';
  bitDiff.hidden = true;
  fast.after(bitDiff);
  const evidence = document.createElement('details');
  evidence.className = 'arinc-fault-evidence';
  const evidenceTitle = document.createElement('summary');
  evidenceTitle.textContent = '기준/수신 비트와 상세 근거 보기';
  evidence.append(evidenceTitle, el('arincFaultComparison'));
  fault.append(evidence);
  const waveHeading = fault.querySelector('.arinc-fault-wave-head');
  const rate = advancedSignal.querySelector('.wave-title label');
  rate.classList.add('arinc-main-rate');
  waveHeading.querySelector('span').id = 'arincWaveSummary';
  waveHeading.querySelector('strong').textContent = '32비트 파형 (16비트씩 두 줄)';
  const foot = fault.querySelector('.arinc-fault-wave-foot');
  foot.textContent =
    '보기 쉽게 16비트씩 나눴지만 실제 32비트는 연속 전송됩니다. 1=위(+), 0=아래(−), 후반 0V · 가상 신호입니다.';
  b.append(rate, waveHeading, el('arincFaultWave'), foot, advancedSignal.querySelector('.timing'));
  const adHead = document.createElement('div');
  adHead.className = 'section-title';
  adHead.innerHTML =
    '<div><span class="eyebrow">03 · 고급 도구</span><h2>ARINC 429 고급 도구</h2><p>원시 비트·물리량 인코딩·상세 비교는 이곳에서 확인합니다.</p></div>';
  advanced.append(adHead);
  for (const selector of [
    '.arinc-legacy-encode',
    '.lab-output',
    '#labStatus',
    '#arincWordGuide',
    '.arinc-advanced-signal',
    '.lab-intro',
    '.arinc-beginner-primer'
  ]) {
    const e = lab.querySelector(selector);
    if (e) advanced.append(e);
  }
  // Ensure only one verdict is visible in the beginner surface; legacy evidence remains accessible.
  return { verdict, fast, bitDiff };
}
const teachingUI = mountTeachingSurface();
function updateCompactVerdict(raw, scenario) {
  const d = decodeTeachingWord(raw),
    changed = tx !== null && tx >>> 0 !== raw >>> 0;
  const valid = d.word.parityValid && d.reading.accepted;
  const status = !d.word.parityValid
    ? '수신 거부 · 홀수 패리티 오류'
    : !d.reading.accepted
      ? `수신 해석 거부 · ${d.reading.status.replaceAll('_', ' ')}`
      : changed
        ? '패리티 통과 · 기준과 다른 데이터 (실습 비교만 검출)'
        : `${d.spec?.name || '정의된 데이터'} · ${Number(d.reading.value.toFixed(6))} ${d.reading.unit} · 수신 해석 승인`;
  teachingUI.verdict.textContent = status;
  teachingUI.verdict.className =
    'arinc-compact-verdict ' +
    (valid && !changed
      ? 'ok'
      : !d.word.parityValid || !d.reading.accepted
        ? 'rejected'
        : 'caution');
}

function renderWordEvidence() {
  if (tx === null || last === null) {
    labInspector.textContent = '송신하면 32비트 워드의 원본과 수신 결과를 비교합니다.';
    return;
  }
  const evidence = compareTrainingWords(tx, last),
    root = labInspector;
  root.replaceChildren();
  const heading = document.createElement('div');
  heading.className = 'arinc-edu-heading';
  heading.textContent =
    origin === 'USER_RX' && evidence.changed.length === 0
      ? `입력 RX 0x${evidence.rx.hex} · 송신 원본은 제공되지 않았습니다.`
      : `${origin === 'USER_RX' ? '입력 기준' : 'TX'} 0x${evidence.tx.hex} → RX 0x${evidence.rx.hex} · 변경 비트 ${evidence.changed.length ? evidence.changed.join(', ') : '없음'}`;
  root.append(heading);
  const summary = document.createElement('div');
  summary.className = 'arinc-edu-summary';
  summary.textContent = `Label ${evidence.rx.label} (8진수) · SDI ${evidence.rx.sdi} · DATA 0x${evidence.rx.data.toString(16).toUpperCase().padStart(5, '0')} · SSM ${evidence.rx.ssm.toString(2).padStart(2, '0')} (${evidence.result.ssmMeaning}) · Parity ${evidence.rx.parityValid ? '정상' : '오류'} · 판정 ${evidence.result.status}`;
  root.append(summary);
  const bits = document.createElement('div');
  bits.className = 'arinc-edu-bits';
  bits.setAttribute('role', 'group');
  bits.setAttribute('aria-label', 'ARINC 429 32 bit word breakdown: bit 32 to 1');
  root.append(bits);
  const detail = document.createElement('div');
  detail.className = 'arinc-edu-detail';
  detail.textContent =
    '비트를 클릭하면 필드 의미가 표시됩니다. Bit 32→1 표기와 실제 전송 순서(Label bit 8→1, 이후 bit 9→32)는 다릅니다.';
  for (let bit = 32; bit >= 1; bit--) {
    const b = document.createElement('button'),
      field = fieldOfBit(bit);
    b.type = 'button';
    b.dataset.field = field;
    b.title = `Bit ${bit} · ${field}`;
    b.textContent = (evidence.rx.raw >>> (bit - 1)) & 1;
    b.classList.toggle('is-changed', evidence.changed.includes(bit));
    b.onclick = () => {
      detail.textContent =
        origin === 'USER_RX' && evidence.changed.length === 0
          ? `Bit ${bit} · ${field}: ${FIELD_MEANING[field]} · 입력 RX ${b.textContent} (송신 원본 없음)`
          : `Bit ${bit} · ${field}: ${FIELD_MEANING[field]} · 기준 ${(evidence.tx.raw >>> (bit - 1)) & 1} → RX ${b.textContent}`;
    };
    bits.append(b);
  }
  root.append(detail);
  if (evidence.limitedConfidence) {
    const warn = document.createElement('div');
    warn.className = 'arinc-edu-summary';
    warn.textContent =
      '주의: TX/RX 데이터가 다릅니다. 패리티가 정상이어도 원본 데이터가 정확하다는 뜻이 아닙니다.';
    root.append(warn);
  }
}

function renderBeginnerGuide() {
  const root = el('arincWordGuide');
  if (!root) return;
  if (tx === null || last === null) {
    root.textContent = '먼저 송신·수신을 눌러 32비트 워드를 만들어 보세요.';
    return;
  }
  const g = buildWordGuide(tx, last);
  root.replaceChildren();
  const heading = document.createElement('div');
  heading.className = 'arinc-guide-heading';
  heading.textContent = `32비트 워드 · ${g.rx.label} (8진수 Label) · ${g.receiverAccept ? '수신 해석 승인' : '수신 해석 거부'}`;
  root.append(heading);
  const deck = document.createElement('div');
  deck.className = 'arinc-guide-fields';
  root.append(deck);
  for (const f of g.groups) {
    const card = document.createElement('div');
    card.className = 'arinc-guide-field';
    card.dataset.field = f.id;
    const top = document.createElement('div');
    top.className = 'arinc-guide-top';
    const title = document.createElement('b');
    title.textContent = f.name;
    const bits = document.createElement('small');
    bits.textContent = `Bit ${f.bits} · ${f.width}비트`;
    top.append(title, bits);
    const binary = document.createElement('strong');
    binary.textContent = f.binary;
    const extra = document.createElement('p');
    extra.className = 'arinc-guide-extra';
    extra.textContent = f.extra;
    const help = document.createElement('p');
    help.className = 'arinc-guide-help';
    help.textContent = f.help;
    card.append(top, binary, extra, help);
    deck.append(card);
  }
  const validation = document.createElement('div');
  validation.className = 'arinc-guide-validation';
  const suffix = g.changed.length
    ? ` · ${origin === 'USER_RX' ? '입력 기준' : '송신 원본'} 대비 변경 비트 ${g.changed.join(', ')}`
    : origin === 'USER_RX'
      ? ' · 송신 원본 미제공 (패리티만 독립 검사)'
      : ' · 송신 대비 변경 비트 없음';
  validation.textContent = `수신 워드 1의 개수 ${g.rxOnes}개 → ${g.rxOdd ? '홀수 패리티 정상' : '패리티 오류'}${suffix}`;
  root.append(validation);
  if (g.undetectedTwoBit) {
    const alert = document.createElement('div');
    alert.className = 'arinc-guide-warning';
    alert.textContent =
      '주의: 송신 원본과 다른 비트가 있지만 홀수 패리티는 정상입니다. 두 비트 손상은 패리티만으로 검출되지 않습니다. TX/RX 비교는 실습용 별도 증거입니다.';
    root.append(alert);
  }
  const foot = document.createElement('div');
  foot.className = 'arinc-guide-wire';
  foot.textContent =
    '전송 순서: Label (bit 8→1) → SDI (9→10) → DATA (11→29) → SSM (30→31) → Parity (32) · 화면의 비트 번호 순서(32→1)와 구분하세요.';
  root.append(foot);
}

function setStatus(msg, fail = false) {
  const e = el('labStatus');
  e.textContent = msg;
  e.classList.toggle('error', fail);
}
function updateSsm() {
  const spec = LAB_ICD[label.value];
  const old = ssm.value;
  ssm.replaceChildren();
  SSM[spec.format].forEach((desc, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `${i.toString(2).padStart(2, '0')} · ${desc.replaceAll('_', ' ')}`;
    ssm.append(o);
  });
  ssm.value = spec.format === 'BNR' ? '3' : Number(value.value) < 0 ? '3' : '0';
  if (old === '1' || old === '2') ssm.value = old;
}
function compute(raw, scenario = 'NONE') {
  last = raw;
  const word = decodeWord(raw),
    result = interpret(word);
  el('labHex').textContent = (word.raw >>> 0).toString(2).padStart(32, '0');
  el('labReading').textContent = result.accepted
    ? `${Number(result.value.toFixed(5))} ${result.unit}`
    : result.status.replaceAll('_', ' ');
  setStatus(
    scenario === 'TWO'
      ? '2비트 오류: 홀수 패리티로는 검출되지 않을 수 있습니다. 결과를 신뢰하지 마세요.'
      : `${word.parityValid ? '패리티 정상' : '패리티 오류'} · ${word.label} · ${result.status.replaceAll('_', ' ')}`,
    !result.accepted || scenario === 'TWO'
  );
  renderWordEvidence();
  renderBeginnerGuide();
  updateCompactVerdict(raw, scenario);
  draw();
}
function send() {
  const spec = LAB_ICD[label.value];
  if (!spec) throw Error('정의되지 않은 Label');
  if (value.value.trim() === '' || !Number.isFinite(Number(value.value)))
    throw Error('유효한 값을 입력하세요');
  const args = {
    label: label.value,
    value: Number(value.value),
    resolution: spec.resolution,
    ssm: Number(ssm.value),
    sdi: Number(sdi.value)
  };
  origin = 'TX';
  tx = spec.format === 'BCD' ? encodeBcd(args) : encodeBnr(args);
  compute(tx);
  faultSource = tx;
  faultWaveform(tx, tx);
  const bits = fieldBitsFromWord(tx);
  for (const [key, wordBits] of Object.entries(bits)) inputControls[key].value = wordBits;
  rawInput.value = bitsOf(tx, 32);
  autoParity.checked = true;
  inputControls.parity.readOnly = true;
  refreshWordInput();
  el('arincDecodeCalculation').textContent =
    '기존 송신 실습: 입력 물리량을 워드로 인코딩하고 다시 디코딩했습니다. 수신 워드 독립 해석과는 별도입니다.';
}
function exec(fn) {
  try {
    fn();
  } catch (err) {
    setStatus(`입력 오류: ${err.message}`, true);
  }
}
el('labSend').addEventListener('click', () => exec(send));
el('labFlip').addEventListener('click', () =>
  exec(() => {
    if (tx === null) throw Error('먼저 워드를 디코딩하거나 송신하세요');
    compute(injectBitFlip(tx, 1), 'ONE');
  })
);
el('labFlip2').addEventListener('click', () =>
  exec(() => {
    if (tx === null) throw Error('먼저 워드를 디코딩하거나 송신하세요');
    compute(injectTwoBitFlip(tx, 11, 12), 'TWO');
  })
);
label.addEventListener('change', () => {
  value.value =
    { 312: '245.5', 203: '12000', 310: '37.46', 311: '126.44', 120: '123.4', 121: '-12.3' }[
      label.value
    ] ?? '0';
  updateSsm();
});
value.addEventListener('change', () => {
  if (LAB_ICD[label.value].format === 'BCD' && !['1', '2'].includes(ssm.value))
    ssm.value = Number(value.value) < 0 ? '3' : '0';
});
el('labRate').addEventListener('change', () => {
  draw();
  if (faultSource !== null) faultWaveform(faultSource, last ?? faultSource);
});
window.addEventListener('resize', draw);
function draw() {
  const rate = Number(el('labRate').value);
  const timeBasis = timingPlan(last ?? EXAMPLE_GROUND_SPEED_WORD, { rate });
  const bit = timeBasis.bitUs;
  el('labBitUs').textContent = `${bit} μs`;
  el('labWordUs').textContent = `${timeBasis.wordUs} μs`;
  el('labGapUs').textContent = `${timeBasis.gapUs} μs`;
  const canvas = el('labWave'),
    rect = canvas.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width,
    h = rect.height,
    left = 32,
    right = 12,
    span = w - left - right;
  ctx.fillStyle = '#071521';
  ctx.fillRect(0, 0, w, h);
  const y = { 10: 20, 0: h / 2, '-10': h - 20 };
  ctx.font = '10px Consolas,monospace';
  ctx.textAlign = 'right';
  ctx.strokeStyle = '#315169';
  for (const [v, t] of [
    [10, '+10'],
    [0, '0'],
    [-10, '-10']
  ]) {
    ctx.beginPath();
    ctx.moveTo(left, y[v]);
    ctx.lineTo(w - right, y[v]);
    ctx.stroke();
    ctx.fillStyle = '#9ab2c1';
    ctx.fillText(t, left - 5, y[v] + 3);
  }
  if (last === null) {
    el('labWaveEmpty').hidden = false;
    return;
  }
  el('labWaveEmpty').hidden = true;
  const plan = timingPlan(last, { rate });
  const x = t => left + (t / plan.cycleUs) * span;
  ctx.fillStyle = '#eab46b22';
  ctx.fillRect(x(plan.wordUs), 0, w - x(plan.wordUs) - right, h);
  ctx.strokeStyle = '#85e7df';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.moveTo(x(0), y[0]);
  let prev = 0;
  for (const segment of plan.segments) {
    ctx.lineTo(x(segment.startUs), y[prev]);
    ctx.lineTo(x(segment.startUs), y[segment.v]);
    ctx.lineTo(x(segment.endUs), y[segment.v]);
    prev = segment.v;
  }
  ctx.stroke();
  ctx.fillStyle = '#eebd83';
  ctx.font = '10px Consolas,monospace';
  ctx.textAlign = 'left';
  ctx.fillText('4-bit NULL', Math.max(left, x(plan.wordUs) - 40), h - 5);
}

// Binary-first decoder: the receiver starts from user-supplied bits, never from a known physical value.
const inputControls = {
  label: el('arincFieldLabel'),
  sdi: el('arincFieldSdi'),
  data: el('arincFieldData'),
  ssm: el('arincFieldSsm'),
  parity: el('arincFieldParity')
};
const rawInput = el('arincRawInput'),
  autoParity = el('arincAutoParity');
let inputMode = 'FIELDS';
let faultSource = null; // user-selected input word; never modifies its bits

function resetFaultPanel() {
  faultSource = null;
  el('arincFaultComparison').textContent =
    '기준 워드가 수정됐습니다. 다시 디코딩하거나 필드 버튼을 눌러 주세요.';
  el('arincFaultWave').replaceChildren();
  teachingUI.bitDiff.hidden = true;
  teachingUI.bitDiff.replaceChildren();
  teachingUI.fast.textContent = '입력 변경됨 · 새 워드를 디코딩하거나 오류 필드를 선택하세요.';
  for (const b of arincRoot.querySelectorAll('[data-fault-field]')) b.classList.remove('selected');
}
function faultBitOptions(fieldId, bitId) {
  const f = el(fieldId).value,
    select = el(bitId),
    previous = Number(select.value);
  const bits = fieldBits(f);
  select.replaceChildren();
  for (const bit of bits) {
    const option = document.createElement('option');
    option.value = String(bit);
    option.textContent = `bit ${bit} · ${TARGET_FIELDS[f].name}`;
    select.append(option);
  }
  select.value = bits.includes(previous) ? String(previous) : String(TARGET_FIELDS[f].example);
}
function makeSvgElement(tag, attr = {}) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, val] of Object.entries(attr)) e.setAttribute(key, String(val));
  return e;
}
function faultWaveform(reference, rx) {
  const svg = el('arincFaultWave');
  svg.replaceChildren();
  const rows = wireCompare(reference, rx),
    rate = Number(el('labRate').value);
  const timing = timingPlan(reference, { rate });
  const bitUs = timing.bitUs,
    wordUs = timing.wordUs,
    step = 48,
    left = 73;
  const hasFault = reference >>> 0 !== rx >>> 0;
  const colors = {
    LABEL: '#648fdf',
    SDI: '#c19a5a',
    DATA: '#5ab6a5',
    SSM: '#a57bca',
    PARITY: '#90a2bc'
  };
  el('arincWaveSummary').textContent =
    `${rate / 1000} kbps · 1비트 ${bitUs} µs · 전체 ${wordUs} µs`;
  // Split the 32 transmitted bits into two consecutive 16-bit rows.
  // This doubles horizontal space per bit without introducing scrolling or losing the
  // actual wire order (Label bits 8→1, then bits 9→32).
  for (let line = 0; line < 2; line++) {
    const range = rows.slice(line * 16, (line + 1) * 16);
    const offset = line * 113;
    const fieldBarY = offset + 25,
      center = offset + 82;
    const lineTitle = makeSvgElement('text', {
      x: 7,
      y: offset + 16,
      fill: '#dceaf2',
      'font-size': 14,
      'font-weight': '700'
    });
    lineTitle.textContent = `전송 ${line * 16 + 1}–${line * 16 + 16}`;
    svg.append(lineTitle);
    // Field ribbon shares colors with the 5 input fields.
    for (let i = 0; i < range.length;) {
      let stop = i + 1;
      while (stop < range.length && range[stop].field === range[i].field) stop++;
      const field = range[i].field,
        count = stop - i,
        x = left + i * step;
      svg.append(
        makeSvgElement('rect', {
          x,
          y: fieldBarY,
          width: count * step - 2,
          height: 9,
          rx: 2,
          fill: colors[field],
          opacity: '.95'
        })
      );
      if (count >= 2) {
        const caption = makeSvgElement('text', {
          x: x + (count * step) / 2,
          y: fieldBarY - 3,
          fill: '#e5f5f7',
          'font-size': 13,
          'text-anchor': 'middle'
        });
        caption.textContent = field;
        svg.append(caption);
      }
      i = stop;
    }
    for (let i = 0; i <= 16; i += 4) {
      const x = left + i * step;
      svg.append(
        makeSvgElement('line', {
          x1: x,
          y1: fieldBarY + 11,
          x2: x,
          y2: offset + 107,
          stroke: '#345269',
          'stroke-width': 0.8,
          'stroke-dasharray': '3 5'
        })
      );
      const label = makeSvgElement('text', {
        x,
        y: offset + 110,
        'text-anchor': 'middle',
        fill: '#b9d2de',
        'font-size': 12
      });
      label.textContent = `${(line * 16 + i) * bitUs}`;
      svg.append(label);
    }
    for (const item of range)
      if (item.changed) {
        const x = left + (item.position % 16) * step;
        svg.append(
          makeSvgElement('rect', {
            x,
            y: fieldBarY + 12,
            width: step,
            height: 66,
            fill: '#ff8258',
            opacity: '.24'
          })
        );
        const marker = makeSvgElement('text', {
          x: x + step / 2,
          y: fieldBarY + 21,
          'text-anchor': 'middle',
          fill: '#ffd2ae',
          'font-size': 13,
          'font-weight': '700'
        });
        marker.textContent = `b${item.number}`;
        svg.append(marker);
      }
    const tracks = hasFault
      ? [
          ['tx', center - 13, '기준', '#75ebc9', 11],
          ['rx', center + 16, '수신', '#bca8ff', 11]
        ]
      : [['rx', center, '수신', '#bca8ff', 19]];
    for (const [track, base, name, color, amplitude] of tracks) {
      const mark = makeSvgElement('text', {
        x: 7,
        y: base + 4,
        fill: '#dceaf2',
        'font-size': 13,
        'font-weight': '700'
      });
      mark.textContent = name;
      svg.append(mark);
      svg.append(
        makeSvgElement('line', {
          x1: left,
          x2: left + 16 * step,
          y1: base,
          y2: base,
          stroke: '#667f91',
          'stroke-dasharray': '4 6',
          'stroke-width': 1
        })
      );
      let d = `M ${left} ${base}`;
      for (let i = 0; i < 16; i++) {
        const item = range[i],
          x = left + i * step,
          pulse = item[track] === 1 ? base - amplitude : base + amplitude;
        d += ` L ${x} ${pulse} L ${x + step / 2} ${pulse} L ${x + step / 2} ${base} L ${x + step} ${base}`;
      }
      svg.append(
        makeSvgElement('path', {
          d,
          fill: 'none',
          stroke: color,
          'stroke-width': 3.3,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round'
        })
      );
    }
  }
  svg.setAttribute('viewBox', '0 0 875 226');
  svg.dataset.rate = String(rate);
  svg.dataset.bitUs = String(bitUs);
  svg.dataset.wordUs = String(wordUs);
  svg.dataset.layout = 'two-rows-16';
  svg.setAttribute(
    'aria-label',
    `ARINC 429 이상화 Bipolar RZ 파형. 첫째 줄 전송 1–16번째 비트, 둘째 줄 전송 17–32번째 비트. ${hasFault ? '기준과 수신 파형을 비교하며 손상 비트를 강조합니다.' : '수신 워드 파형입니다.'}`
  );
}

function presentFaultReport(report) {
  const root = el('arincFaultComparison');
  root.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = `2진수 변경 ${report.positions.map(b => `bit ${b}(${report.fields.includes('PARITY') && b === 32 ? 'Parity' : b <= 8 ? 'Label' : b <= 10 ? 'SDI' : b <= 29 ? 'DATA' : 'SSM'})`).join(' · ')} · ${report.status}`;
  root.append(title);
  const lines = [
    `기준 32비트: ${report.txBits}`,
    `수신 32비트: ${report.rxBits}`,
    report.parityRecomputed
      ? `내용 변경 모드 · bit 32 자동 ${report.parityAdjusted ? '조정됨' : '재계산했지만 값 동일'} · 전송 중 단일 비트 손상을 뜻하지 않습니다.`
      : '전송 손상 모드 · 기존 Parity 유지'
  ];
  for (const f of report.fields) {
    if (f === 'LABEL')
      lines.push(
        `Label: ${report.original.word.label} → ${report.received.word.label} (8진수). 데이터 종류/ICD가 달라질 수 있습니다.`
      );
    if (f === 'SDI')
      lines.push(
        `SDI: ${report.original.components.sdi} → ${report.received.components.sdi}. 실제 출처/목적지 유효성은 시스템 ICD에 따릅니다.`
      );
    if (f === 'DATA')
      lines.push(
        `DATA: ${report.original.components.data} → ${report.received.components.data}. 수치 비트 변경.`
      );
    if (f === 'SSM')
      lines.push(
        `SSM: ${report.original.components.ssm} (${report.original.reading.ssmMeaning}) → ${report.received.components.ssm} (${report.received.reading.ssmMeaning}).`
      );
    if (f === 'PARITY')
      lines.push(
        `Parity: ${report.original.components.parity} → ${report.received.components.parity}. 데이터 필드는 변경되지 않을 수 있습니다.`
      );
  }

  if (report.hypothetical && report.hypothetical.reading.accepted) {
    lines.push(
      `학습용 가정(수신 승인 아님): 패리티 검사만 생략하면 ${report.hypothetical.reading.value} ${report.hypothetical.reading.unit}로 해석될 수 있습니다.`
    );
  }
  if (report.missed)
    lines.push(
      '조용한 내용 변화: 패리티는 통과했지만 기준 워드와 정보 비트가 다릅니다. 이는 독립 수신기가 감지한 오류가 아니라 실습 원본과 비교해서만 확인한 차이입니다.'
    );
  for (const line of lines) {
    const d = document.createElement('div');
    d.textContent = line;
    d.className = 'arinc-fault-line';
    root.append(d);
  }
  const impact = describeFieldFaultImpact(report);
  teachingUI.fast.replaceChildren();
  for (const [tag, heading, value] of [
    ['change', '① 달라진 비트', impact.change],
    ['meaning', '② 그 영향', impact.meaning],
    ['verdict', '③ 수신 판정', impact.verdict]
  ]) {
    const line = document.createElement('div');
    line.className = `arinc-impact-row arinc-impact-${tag}`;
    const label = document.createElement('strong');
    label.textContent = heading;
    const detail = document.createElement('span');
    detail.textContent = value;
    line.append(label, detail);
    teachingUI.fast.append(line);
  }

  teachingUI.bitDiff.hidden = false;
  teachingUI.bitDiff.replaceChildren();
  for (const [heading, bits] of [
    ['기준', report.txBits],
    ['오류 RX', report.rxBits]
  ]) {
    const row = document.createElement('div'),
      name = document.createElement('span'),
      data = document.createElement('code');
    name.textContent = heading;
    row.append(name, data);
    for (let i = 0; i < 32; i++) {
      const digit = document.createElement('span');
      digit.textContent = bits[i];
      if (report.positions.includes(32 - i)) digit.className = 'changed';
      data.append(digit);
    }
    teachingUI.bitDiff.append(row);
  }
  faultWaveform(report.reference, report.rx);
}
function runTargetFault(bits) {
  const reference = refreshWordInput();
  if (reference === null) throw Error('입력한 32비트가 올바르지 않습니다.');
  const parityMode = el('arincFaultMode').value;
  const report = injectTargetFault(reference, bits, {
    recomputeParity: parityMode === 'RECALCULATE'
  });
  faultSource = reference;
  origin = 'FAULT_RX';
  tx = reference;
  compute(report.rx);
  presentFaultReport(report);
  el('arincDecodeCalculation').textContent =
    `${report.parityRecomputed ? '내용 변조 · 패리티 자동 재계산' : '전송 손상 · 패리티 유지'}: 사용자가 선택한 ${bits.length}개 비트, 최종 바뀐 ${report.positions.length}개 비트. ${report.status}. 변경 확인은 교육용 기준 워드와 대조한 결과이며 실제 독립 수신기의 검출 성공이 아닙니다.`;
}
function restoreOriginal() {
  const reference = refreshWordInput();
  if (reference === null) throw Error('정상 32비트를 먼저 입력하세요.');
  faultSource = reference;
  origin = 'USER_RX';
  tx = reference;
  compute(reference);
  el('arincFaultComparison').textContent =
    '원본 복원 완료 · 손상 비트 없음. 기준과 수신 파형이 동일합니다.';
  teachingUI.fast.textContent = '복원 완료 · 손상 비트 0개 · 홀수 패리티 독립 검사';
  faultWaveform(reference, reference);
  teachingUI.bitDiff.hidden = true;
  teachingUI.bitDiff.replaceChildren();
  el('arincDecodeCalculation').textContent = decodeTeachingWord(reference).calculation;
  for (const b of arincRoot.querySelectorAll('[data-fault-field]')) b.classList.remove('selected');
}
for (const fieldId of ['arincFaultFieldA', 'arincFaultFieldB']) {
  const select = el(fieldId);
  for (const f of FIELD_ORDER) {
    const opt = document.createElement('option');
    opt.value = f;
    opt.textContent = TARGET_FIELDS[f].name;
    select.append(opt);
  }
  select.value = fieldId.endsWith('A') ? 'DATA' : 'SSM';
}
faultBitOptions('arincFaultFieldA', 'arincFaultBitA');
faultBitOptions('arincFaultFieldB', 'arincFaultBitB');
for (const suffix of ['A', 'B'])
  el('arincFaultField' + suffix).addEventListener('change', () =>
    faultBitOptions('arincFaultField' + suffix, 'arincFaultBit' + suffix)
  );
el('arincFaultAddSecond').addEventListener('change', () => {
  const second = el('arincFaultAddSecond').checked;
  el('arincFaultSecondFieldWrap').hidden = !second;
  el('arincFaultSecondBitWrap').hidden = !second;
});
for (const button of arincRoot.querySelectorAll('[data-fault-field]'))
  button.addEventListener('click', () =>
    exec(() => {
      const f = button.dataset.faultField;
      for (const b of arincRoot.querySelectorAll('[data-fault-field]'))
        b.classList.toggle('selected', b === button);
      runTargetFault([TARGET_FIELDS[f].example]);
    })
  );
el('arincFaultApply').addEventListener('click', () =>
  exec(() => {
    const positions = [Number(el('arincFaultBitA').value)];
    if (el('arincFaultAddSecond').checked) positions.push(Number(el('arincFaultBitB').value));
    for (const b of arincRoot.querySelectorAll('[data-fault-field]'))
      b.classList.remove('selected');
    runTargetFault(positions);
  })
);
el('arincFaultRestore').addEventListener('click', () => exec(restoreOriginal));

function markDraftChanged() {
  resetFaultPanel();
  tx = null;
  last = null;
  el('labHex').textContent = '—';
  el('labFlip').disabled = true;
  el('labFlip2').disabled = true;
  labInspector.textContent = '변경된 워드를 디코딩하면 비트 분석이 갱신됩니다.';
  draw();
  teachingUI.verdict.textContent = '입력 변경됨 · 다시 디코딩해 주세요.';
  teachingUI.verdict.className = 'arinc-compact-verdict pending';
  el('arincDecodeCalculation').textContent =
    '입력이 수정되었습니다. 아래 디코딩 버튼을 눌러 새 워드를 해석하세요.';
  el('labReading').textContent = '디코딩 대기';
  setStatus('비트 입력이 수정됐습니다. 디코딩을 실행하세요.');
  el('arincWordGuide').textContent = '새 비트를 디코딩하면 5개 필드를 분석합니다.';
}
function refreshWordInput() {
  try {
    let raw;
    if (inputMode === 'FIELDS') {
      const fields = Object.fromEntries(
        Object.entries(inputControls).map(([key, control]) => [key, control.value])
      );
      raw = composeFieldWord(fields, { autoParity: autoParity.checked });
      inputControls.parity.value = fieldBitsFromWord(raw).parity;
      rawInput.value = bitsOf(raw, 32);
    } else {
      raw = parseBinaryWord(rawInput.value);
      const fields = fieldBitsFromWord(raw);
      for (const [key, value] of Object.entries(fields)) inputControls[key].value = value;
    }
    const result = decodeTeachingWord(raw);
    el('arincWordPreview').textContent = result.rawBits;
    el('arincDraftStatus').textContent =
      `32비트 유효 · 패리티 ${result.word.parityValid ? '정상' : '오류'} · 1의 개수 ${result.ones}`;
    el('arincDraftStatus').classList.toggle('error', !result.word.parityValid);
    el('arincDecodeWord').disabled = false;
    syncBitCells();
    return raw;
  } catch (e) {
    el('arincWordPreview').textContent = '—';
    el('arincDraftStatus').textContent = e.message;
    el('arincDraftStatus').classList.add('error');
    el('arincDecodeWord').disabled = true;
    return null;
  }
}
function selectWordInput(mode) {
  inputMode = mode;
  el('arincFieldEditor').hidden = mode !== 'FIELDS';
  el('arincParityControl').hidden = mode !== 'FIELDS';
  el('arincRawEditor').hidden = mode !== 'RAW';
  for (const [id, selected] of [
    ['arincInputByField', mode === 'FIELDS'],
    ['arincInputByRaw', mode === 'RAW']
  ]) {
    const control = el(id);
    control.classList.toggle('selected', selected);
    control.setAttribute('aria-pressed', String(selected));
  }
  refreshWordInput();
}
for (const control of Object.values(inputControls))
  control.addEventListener('input', () => {
    markDraftChanged();
    refreshWordInput();
  });
autoParity.addEventListener('change', () => {
  inputControls.parity.readOnly = autoParity.checked;
  markDraftChanged();
  refreshWordInput();
});
rawInput.addEventListener('input', () => {
  markDraftChanged();
  refreshWordInput();
});
el('arincInputByField').addEventListener('click', () => {
  if (inputMode === 'RAW' && parseBinaryWordSafe(rawInput.value) !== null) {
    autoParity.checked = false;
    inputControls.parity.readOnly = false;
  }
  selectWordInput('FIELDS');
});
el('arincInputByRaw').addEventListener('click', () => selectWordInput('RAW'));
function parseBinaryWordSafe(text) {
  try {
    return parseBinaryWord(text);
  } catch {
    return null;
  }
}
el('arincDecodeWord').addEventListener('click', () =>
  exec(() => {
    const raw = refreshWordInput();
    if (raw === null) throw Error('32비트 입력값을 확인하세요.');
    origin = 'USER_RX';
    tx = raw;
    compute(raw);
    faultSource = raw;
    faultWaveform(raw, raw);
    el('arincFaultComparison').textContent =
      '기준 워드 해석 완료. 각 필드의 오류 버튼을 누르면 원본과 손상된 수신 워드를 비교합니다.';
    teachingUI.bitDiff.hidden = true;
    teachingUI.bitDiff.replaceChildren();
    teachingUI.fast.textContent = '기준 워드 준비 · 오류 필드를 고르면 수신 사본을 비교합니다.';
    const report = decodeTeachingWord(raw);
    el('arincDecodeCalculation').textContent =
      `${report.spec ? `${report.spec.name} · Label ${report.word.label}(8진수) · ${report.spec.format} · 교육용 ICD` : `Label ${report.word.label}(8진수) · 교육용 ICD 미정의`} | ${report.calculation} | ${report.reading.accepted ? '수신 해석 승인' : '수신 해석 거부'} (${report.reading.status})`;
  })
);
// Binary-first field editor: one cell per bit in bit32→bit1 order (Parity, SSM, DATA, SDI, Label).
// Click cycles 0 → 1 → P; P is an unused position and is sent as 0. The text inputs below stay in sync.
const BIT_FIELDS = [
  ['parity', 'Parity'],
  ['ssm', 'SSM'],
  ['data', 'DATA'],
  ['sdi', 'SDI'],
  ['label', 'Label']
];
var bitCells = null; // var: refreshWordInput may run before this line
function syncBitCells() {
  if (!bitCells) return;
  const cur = bitCells.get();
  for (const [k] of BIT_FIELDS)
    if (cur[k].replace(/P/g, '0') !== inputControls[k].value)
      bitCells.set(k, inputControls[k].value);
}
{
  const host = document.createElement('div');
  host.className = 'arinc-bit-cells';
  el('arincFieldEditor').before(host);
  bitCells = mountBitCells(host, {
    fields: BIT_FIELDS.map(([key, label]) => ({
      key,
      label,
      width: FIELD_WIDTHS[key],
      bits: inputControls[key].value,
      // ARINC Labels are read in octal (bits 8..1 here, as in fieldBitsFromWord).
      hint: key === 'label' ? bits => `= ${numberToLabel(bitsValue(bits))} (8진수)` : undefined
    })),
    onChange: (key, bits) => {
      // Touching the parity cell means the user wants to set parity by hand.
      if (key === 'parity' && autoParity.checked) {
        autoParity.checked = false;
        inputControls.parity.readOnly = false;
      }
      inputControls[key].value = bits.replace(/P/g, '0');
      markDraftChanged();
      refreshWordInput();
    }
  });
}
// Silent error: two DATA bits flipped keep odd parity, so the receiver accepts a wrong value.
el('arincSilentFault')?.addEventListener('click', () =>
  exec(() => {
    for (const b of arincRoot.querySelectorAll('[data-fault-field]'))
      b.classList.remove('selected');
    const reference = refreshWordInput();
    runTargetFault([11, 12]);
    const meant = decodeTeachingWord(reference),
      got = decodeTeachingWord(last);
    el('arincDecodeCalculation').textContent =
      `조용한 오류 · DATA 비트 11·12 동시 반전 → 1의 개수 홀짝이 그대로라 홀수 패리티 검사 통과 (${got.word.parityValid ? '수신 승인' : '수신 거부'}) · 보내려던 DATA ${meant.components.data} → 받은 DATA ${got.components.data}. 수신기 혼자서는 이 오류를 알 수 없습니다.`;
  })
);
const sampleBits = fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
for (const [key, value] of Object.entries(sampleBits)) inputControls[key].value = value;
selectWordInput('FIELDS');
el('labFlip').disabled = true;
el('labFlip2').disabled = true;

updateSsm();
requestAnimationFrame(draw);
