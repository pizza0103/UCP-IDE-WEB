/**
 * CAN education presentation layer. No mutation of the bus, attempts or counters.
 * Current exercise facts come exclusively from attempts/events created by THAT run.
 */
const number = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const hex = value => '0x' + number(value).toString(16).toUpperCase().padStart(3, '0');
export function snapshotCanCounters(bus) {
  const nodes = bus?.nodes;
  const read = name => (nodes instanceof Map ? nodes.get(name) : nodes?.[name]);
  const counter = name => {
    const node = read(name);
    return { tec: number(node?.tec ?? node?.TEC), rec: number(node?.rec ?? node?.REC) };
  };
  return { TX_A: counter('TX_A'), TX_B: counter('TX_B'), RX: counter('RX') };
}
export function buildCanPracticeObservation(
  lesson,
  evidence,
  attempts = [],
  events = [],
  before = {},
  after = {}
) {
  const faults = attempts.flatMap(a => a?.errors || []).map(e => String(e?.type ?? e?.error ?? ''));
  const primary =
    faults.find(
      f =>
        f === 'ACK_ERROR' ||
        f === 'CRC_ERROR' ||
        f === 'BIT_ERROR' ||
        f === 'STUFF_ERROR' ||
        f === 'FORM_ERROR'
    ) ||
    faults[0] ||
    '없음';
  const acked = attempts.some(a => a?.acked === true);
  const accepted = attempts.some(a => a?.accepted === true);
  const hasArbitration = events.some(e => e?.type === 'ARBITRATION_LOST');
  const txBefore = number(before?.TX_A?.tec),
    txAfter = number(after?.TX_A?.tec);
  const rxBefore = number(before?.RX?.rec),
    rxAfter = number(after?.RX?.rec);
  return {
    lessonId: String(lesson?.id || ''),
    title: String(lesson?.label || 'CAN 실습'),
    matched: evidence?.matched === true,
    verdict: String(evidence?.summary || '판정 미확인'),
    attempts: attempts.length,
    ids:
      lesson?.id === 'arbitration'
        ? 'A ' + String(lesson.idText) + ' / B ' + String(lesson.nodeB)
        : hex(attempts.at(-1)?.frame?.id ?? 0),
    ack: acked ? 'ACK 수신(0)' : 'ACK 미수신 또는 미도달',
    app: accepted ? 'YES' : 'NO',
    primary,
    arbitrations: events.filter(e => e?.type === 'ARBITRATION_LOST').length,
    hasArbitration,
    tec: `${txBefore} → ${txAfter} (Δ ${txAfter - txBefore >= 0 ? '+' : ''}${txAfter - txBefore})`,
    rec: `${rxBefore} → ${rxAfter} (Δ ${rxAfter - rxBefore >= 0 ? '+' : ''}${rxAfter - rxBefore})`,
    note:
      lesson?.id === 'ack'
        ? 'ACK_ERROR는 송신기 판정이며 수신기에서 보이는 FORM/EOF 이상은 후속 관측일 수 있습니다.'
        : lesson?.id === 'crc'
          ? 'CRC_ERROR는 프레임 무결성 문제이며 ACK 미수신과 구별합니다.'
          : lesson?.id === 'filter'
            ? '프로토콜 ACK와 애플리케이션 필터 수락은 서로 다른 판정입니다.'
            : lesson?.id === 'arbitration'
              ? '중재 패배는 오류가 아니며 TEC 증가 원인이 아닙니다.'
              : '단일 시험 결과이며 이전 버스 이력과 분리했습니다.'
  };
}
// CAN 2.0A basic frame fields: visualize with fixed bit widths, not HEX.
export function formatCanId11(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0x7ff
    ? value.toString(2).padStart(11, '0')
    : '—';
}
export function formatCanDlc4(value) {
  return Number.isInteger(value) && value >= 0 && value <= 8
    ? value.toString(2).padStart(4, '0')
    : '—';
}
export function formatCanDataBinary(bytes) {
  if (bytes == null) return '—';
  const values = Array.from(bytes);
  if (!values.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) return '—';
  return values.length ? values.map(v => v.toString(2).padStart(8, '0')).join(' ') : '(DATA 없음)';
}
export function readCanFrameBasics(frame) {
  if (!frame) return null;
  const id = frame.id ?? frame.frame?.id;
  const data = frame.bytes ?? frame.frame?.data;
  const bytes = data == null ? null : Array.from(data);
  const dlc = bytes?.length;
  const ackField = frame.frame?.wire?.some(bit => bit.field === 'ACK');
  const ack =
    ackField === false ? '—' : frame.acked === true ? '0' : frame.acked === false ? '1' : '—';
  return {
    id: formatCanId11(id),
    idHex: Number.isInteger(id) ? hex(id) : '—',
    dlc: formatCanDlc4(dlc),
    byteCount: Number.isInteger(dlc) ? dlc : null,
    data: formatCanDataBinary(bytes),
    crc: formatCanCrc15(frame.crc),
    ack,
    source: String(frame.source ?? frame.nodeId ?? '—')
  };
}
const CAN_SCENARIO_GUIDES = {
  normal: '정상 전송: 송신 프레임을 받고 다른 CAN 노드가 ACK 슬롯에 0을 기록했는지 확인하세요.',
  arbitration:
    'ID 중재: 두 ECU가 동시에 보내면 0(우성)이 1(열성)을 이겨 낮은 ID가 먼저 전송합니다. 중재 패배는 오류가 아닙니다.',
  ack: 'ACK 없음: 데이터를 보냈더라도 다른 활성 노드가 ACK 0을 쓰지 않으면 송신기가 ACK 오류를 검출합니다.',
  crc: 'CRC 오류: 수신기가 프레임을 검사해 불일치를 발견하면 정상 데이터로 받아들이지 않습니다.',
  filter:
    '수신 필터: CAN 컨트롤러의 ACK와 응용 프로그램이 데이터를 받아들이는 것은 서로 다른 단계입니다.'
};
export function describeCanScenario(id) {
  return (
    CAN_SCENARIO_GUIDES[id] ||
    'CAN 프레임의 실제 비트를 순서대로 확인하세요. 0은 우성, 1은 열성입니다.'
  );
}
function step(number, label, bits, meaning, extra = '') {
  const row = document.createElement('div');
  row.className = 'ui-can-beginner-row';
  const left = document.createElement('span');
  left.className = 'ui-can-beginner-label';
  left.textContent = `${number} · ${label}`;
  const right = document.createElement('div');
  right.className = 'ui-can-beginner-value';
  const main = document.createElement('strong');
  main.className = 'ui-can-beginner-bits';
  main.textContent = bits;
  right.append(main);
  if (extra) {
    const small = document.createElement('small');
    small.textContent = extra;
    right.append(small);
  }
  const note = document.createElement('p');
  note.textContent = meaning;
  row.append(left, right, note);
  return row;
}
function createBeginnerFrameGuide(frame, observation) {
  const box = document.createElement('section');
  box.className = 'ui-can-beginner';
  box.setAttribute('aria-label', 'CAN 비트별 초보 실습 안내');
  const intro = document.createElement('p');
  intro.className = 'ui-can-beginner-intro';
  intro.textContent =
    'CAN은 여러 장치가 같은 선을 공유하는 통신입니다. 0 = 우성(dominant), 1 = 열성(recessive).';
  box.append(intro);
  if (!frame) {
    const empty = document.createElement('p');
    empty.className = 'ui-can-beginner-empty';
    empty.textContent = '왼쪽 01 · 정상 DATA를 누르면 실제 가상 프레임의 2진수가 나타납니다.';
    box.append(empty);
    return box;
  }
  const r = readCanFrameBasics(frame);
  const subtitle = document.createElement('div');
  subtitle.className = 'ui-can-beginner-frame-title';
  subtitle.textContent = `버스에서 선택한 프레임 · ${r.source} (ID ${r.idHex})`;
  box.append(subtitle);
  const rows = document.createElement('div');
  rows.className = 'ui-can-beginner-rows';
  rows.append(
    step('1', 'ID · 11비트', r.id, '어느 메시지인가? 번호가 낮을수록 중재 우선순위가 높습니다.')
  );
  rows.append(
    step(
      '2',
      'DLC · 4비트',
      r.dlc,
      '데이터 길이',
      r.byteCount == null ? '' : `${r.byteCount}바이트`
    )
  );
  rows.append(
    step('3', 'DATA · 8비트씩', r.data, '실제 전달할 데이터. 공백으로 구분된 각각이 1바이트입니다.')
  );
  rows.append(
    step(
      '4',
      'CRC · 15비트',
      r.crc,
      '송신기가 계산한 오류 검사용 비트입니다. 수신 검사 성공 여부와는 구분합니다.'
    )
  );
  const ackMeaning =
    r.ack === '0'
      ? '다른 노드가 수신 확인을 했습니다. (응용 프로그램 수락과는 별개)'
      : r.ack === '1'
        ? 'ACK를 받지 못했습니다. 송신기 오류 원인을 확인하세요.'
        : 'ACK 슬롯에 도달하지 않았거나 확인할 수 없습니다.';
  rows.append(step('5', 'ACK · 1비트', r.ack, ackMeaning));
  box.append(rows);
  const note = document.createElement('p');
  note.className = 'ui-can-beginner-outro';
  note.textContent =
    '참고: SOF(시작)는 0, CRC 뒤에는 Delimiter(1), 프레임 끝에는 EOF가 있습니다. 실제 프레임 전체 구조와 오류 비트는 아래 파형·고급 관측에서 확인하세요.';
  box.append(note);
  if (observation?.lessonId === 'arbitration') {
    const cmp = document.createElement('div');
    cmp.className = 'ui-can-beginner-arbitration';
    const title = document.createElement('strong');
    title.textContent = '이번 중재 비교 (ID 11비트)';
    const a = document.createElement('div');
    a.textContent = `ECU A · ${formatCanId11(0x120)}  (0x120)`;
    const b = document.createElement('div');
    b.textContent = `ECU B · ${formatCanId11(0x080)}  (0x080)`;
    const info = document.createElement('p');
    info.textContent =
      '첫 차이에서 A는 1, B는 0 → B가 우선 송신. 중재 패배는 통신 오류가 아닙니다.';
    cmp.append(title, a, b, info);
    box.append(cmp);
  }
  return box;
}
// Classical CAN 2.0A uses an exact 15-bit CRC sequence. Keep the leading zeros.
export function formatCanCrc15(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0x7fff) return '—';
  return value.toString(2).padStart(15, '0');
}
// "TX CRC" means sender-calculated sequence; an error-injected frame may be invalid at RX.
export function describeSelectedCanCrc(frame) {
  if (!frame) return { bits: '—', hex: '—', note: '송신된 CAN 프레임이 없습니다.' };
  const crc = frame.crc;
  if (formatCanCrc15(crc) === '—')
    return { bits: '—', hex: '—', note: '선택 프레임의 CRC 값을 확인할 수 없습니다.' };
  return {
    bits: formatCanCrc15(crc),
    hex: '0x' + crc.toString(16).toUpperCase().padStart(4, '0'),
    note: '송신기 계산값 · CRC Sequence 15비트 (선행 0 포함)'
  };
}
// Identify the observed attempt, not a hypothetical losing contender.
export function describeSelectedCanFrame(frame) {
  if (!frame) return '';
  const id = frame.id ?? frame.frame?.id;
  const transmitter = frame.source ?? frame.nodeId;
  return [transmitter ? String(transmitter) : null, Number.isInteger(id) ? hex(id) : null]
    .filter(Boolean)
    .join(' / ');
}
let canAdvancedExpanded = false;
function createCrcSummary(frame) {
  const reading = describeSelectedCanCrc(frame);
  const tile = document.createElement('section');
  tile.className = 'ui-crc15-lesson';
  tile.setAttribute('aria-label', '선택 CAN 프레임의 CRC 15비트 이진수');
  const label = document.createElement('div');
  label.className = 'ui-crc15-heading';
  label.textContent = 'CRC-15 · 2진수';
  const bits = document.createElement('strong');
  bits.className = 'ui-crc15-bits';
  bits.textContent = reading.bits;
  bits.setAttribute(
    'aria-label',
    reading.bits === '—' ? 'CRC 없음' : '15비트 CRC 값 ' + reading.bits.split('').join(' ')
  );
  const explain = document.createElement('p');
  explain.className = 'ui-crc15-note';
  const identity = describeSelectedCanFrame(frame);
  explain.textContent =
    (identity ? `선택 프레임 ${identity} · ` : '') +
    reading.note +
    (reading.bits === '—' ? '' : ` · HEX ${reading.hex}`);
  const help = document.createElement('p');
  help.className = 'ui-crc15-help';
  help.textContent =
    'CRC는 데이터 무결성 확인용입니다. 패리티가 아니며, 수신 판정은 왼쪽 RX의 CRC / FRAME에서 확인하세요.';
  tile.append(label, bits, explain, help);
  return tile;
}
function simplifyTechnicalHistory(body, selectedFrame = null) {
  const rawCrcSummary = body.querySelector('.can-meta span');
  if (rawCrcSummary) {
    const crc = describeSelectedCanCrc(selectedFrame);
    rawCrcSummary.textContent = `TX CRC-15 ${crc.bits} · Stuff ${selectedFrame?.stuffedBits ?? '—'}`;
  }
  const prior = body.querySelector('.ui-can-advanced-observation');
  if (prior) prior.remove();
  const technical = [...body.children].filter(
    x =>
      x.matches?.('section') &&
      !x.classList.contains('ui-current-observation') &&
      !x.classList.contains('ui-crc15-lesson') &&
      !x.classList.contains('ui-can-beginner')
  );
  if (technical.length === 0) return;
  const details = document.createElement('details');
  details.className = 'ui-can-advanced-observation';
  details.open = canAdvancedExpanded;
  const summary = document.createElement('summary');
  summary.textContent = '상세 관측 펼치기 · 고급 기록 / 이전 프레임';
  const note = document.createElement('p');
  note.className = 'ui-can-advanced-help';
  note.textContent =
    '처음 공부할 때는 펼칠 필요 없습니다. 엔지니어링 분석용 기록과 과거 누적 이력입니다. HEX는 여기에서만 보조 표기합니다.';
  const content = document.createElement('div');
  content.className = 'ui-can-advanced-content';
  const descriptions = [
    [
      'can-meta',
      '① 프레임과 중재',
      'ID는 우선순위, DLC는 데이터 길이, Stuff는 비트 스터핑 횟수입니다. 중재 이력은 이전 실습에서 발생했을 수도 있습니다.'
    ],
    [
      'can-controller',
      '② 컨트롤러 오류 상태 (누적)',
      'TEC=송신 오류 카운터, REC=수신 오류 카운터. 현재 시험만의 변화는 위 실습 카드에서 확인하세요.'
    ],
    [
      'ui-observation-history',
      '③ 이전 프레임 기록 (누적)',
      '프레임을 선택하면 해당 프레임의 파형과 상세 정보로 이동합니다. 현재 실습 결과와 구분하세요.'
    ]
  ];
  for (const item of technical) {
    const itemInfo = descriptions.find(([cls]) => item.classList.contains(cls));
    if (itemInfo) {
      const heading = item.querySelector('h3');
      if (heading) heading.textContent = itemInfo[1];
      const help = document.createElement('p');
      help.className = 'ui-can-technical-help';
      help.textContent = itemInfo[2];
      if (heading) heading.after(help);
      else item.prepend(help);
    }
    content.append(item);
  }
  details.append(summary, note, content);
  details.addEventListener('toggle', () => {
    canAdvancedExpanded = details.open;
  });
  body.append(details);
}
export function decorateCanPracticeMonitor(viewRoot, observation = null, selectedFrame = null) {
  const body = viewRoot?.querySelector?.('.can-monitor-body');
  if (!body) return false;
  const monitorHeading = viewRoot.querySelector?.('.can-monitor-head h3');
  if (monitorHeading) monitorHeading.textContent = '3. CAN 프레임 읽는 순서 · 2진수 기본';
  const scopeCaption = viewRoot.querySelector?.('.can-scope-note');
  if (scopeCaption)
    scopeCaption.textContent = scopeCaption.textContent.replace(
      /observed CRC 0x([0-9a-f]+)/i,
      (_, digits) => `수신 CRC-15 ${formatCanCrc15(parseInt(digits, 16))}`
    );
  const previous = body.querySelector('.ui-current-observation');
  if (previous) previous.remove();
  const history = body.querySelector('.can-frames')?.closest('section');
  if (history) {
    history.classList.add('ui-observation-history');
    history.setAttribute('aria-label', '누적 버스 프레임 이력');
  }
  const arbitration = body.querySelector('.can-arb');
  if (arbitration) {
    arbitration.classList.toggle(
      'ui-arbitration-previous',
      !!observation &&
        observation.lessonId !== 'arbitration' &&
        /ARBITRATION LOST/i.test(arbitration.textContent || '')
    );
    if (arbitration.classList.contains('ui-arbitration-previous'))
      arbitration.setAttribute(
        'title',
        '최근 버스 중재 이력; 현재 실습에서 발생한 이벤트가 아닐 수 있습니다.'
      );
    else arbitration.removeAttribute('title');
  }
  if (!observation) {
    body.prepend(createBeginnerFrameGuide(selectedFrame, null));
    simplifyTechnicalHistory(body, selectedFrame);
    return true;
  }
  const card = document.createElement('section');
  card.className = 'ui-current-observation';
  card.setAttribute('aria-label', '현재 CAN 실습을 2진수로 이해하기');
  const head = document.createElement('div');
  head.className = 'ui-current-observation-head';
  const title = document.createElement('strong');
  title.textContent = '현재 실습 · ' + observation.title;
  const verdict = document.createElement('span');
  verdict.className =
    'ui-current-observation-verdict ' + (observation.matched ? 'is-matched' : 'is-review');
  verdict.textContent = observation.matched ? '예상 ↔ 관측 일치' : '관측 재검토';
  head.append(title, verdict);
  const summary = document.createElement('p');
  summary.className = 'ui-can-beginner-scenario';
  summary.textContent = describeCanScenario(observation.lessonId);
  const context = document.createElement('p');
  context.className = 'ui-can-beginner-outcome';
  context.textContent = `실습 관측: ${observation.verdict} · 최초 오류: ${observation.primary} · 앱 수락: ${observation.app}`;
  const guide = createBeginnerFrameGuide(selectedFrame, observation);
  const details = document.createElement('details');
  details.className = 'ui-can-observation-extras';
  const toggle = document.createElement('summary');
  toggle.textContent = '이번 시험의 추가 결과 (횟수 · 오류 카운터)';
  const extra = document.createElement('div');
  extra.className = 'ui-can-observation-extra-grid';
  for (const [name, value] of [
    ['버스 송신 시도', observation.attempts],
    ['ACK', observation.ack],
    ['앱 수락', observation.app],
    ['중재 패배', observation.arbitrations],
    ['송신 오류 TEC', observation.tec],
    ['수신 오류 REC', observation.rec]
  ]) {
    const f = document.createElement('div');
    const k = document.createElement('span');
    k.textContent = name;
    const v = document.createElement('strong');
    v.textContent = String(value);
    f.append(k, v);
    extra.append(f);
  }
  const foot = document.createElement('p');
  foot.textContent = observation.note;
  details.append(toggle, extra, foot);
  card.append(head, summary, context, guide, details);
  body.prepend(card);
  // Preserve all existing technical sections and their click handlers, but keep the first view readable.
  simplifyTechnicalHistory(body, selectedFrame);
  return true;
}
