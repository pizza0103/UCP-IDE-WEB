// CAN lab screen: frame reading order, waveform window and node status (renderCanWorkspace).
import { decodeObservedCanWire } from '../can/observed-rx.js';
import { createFrame } from '../can/frame.js';
import { binary } from './record-inspector.js';
export { decodeObservedCanWire } from '../can/observed-rx.js';

const e = value =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
// Decoding always reads the current bus bits; display caching is handled in the
// controller to avoid hiding an in-place waveform mutation.
const fmtHex = (num, n = 3) => Number(num).toString(16).toUpperCase().padStart(n, '0');
const bitValue = (num, width) => (Number.isInteger(Number(num)) ? '0b' + binary(num, width) : '—');
// Page only what is visible: do not render thousands of frame buttons per paint.
const manualHistory = { pageEnd: -1, autoFollow: true, lastLength: 0, route: null };
const CAN_HISTORY_PAGE = 20;
export function canHistoryBounds(length, pageEnd = length - 1) {
  const total = Math.max(0, Math.trunc(Number(length) || 0));
  if (!total) return { start: 0, end: -1, total };
  const end = Math.max(0, Math.min(total - 1, Math.trunc(Number(pageEnd) || 0)));
  const start = Math.floor(end / CAN_HISTORY_PAGE) * CAN_HISTORY_PAGE;
  return { start, end: Math.min(total - 1, start + CAN_HISTORY_PAGE - 1), total };
}
if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  document.addEventListener(
    'click',
    event => {
      const btn = event.target?.closest?.('[data-can-history-nav]');
      if (!btn || !document.getElementById('view-can')?.contains(btn)) return;
      const bounds = canHistoryBounds(manualHistory.lastLength, manualHistory.pageEnd);
      const kind = btn.dataset.canHistoryNav;
      manualHistory.autoFollow = kind === 'latest';
      manualHistory.pageEnd =
        kind === 'first'
          ? 0
          : kind === 'prev'
            ? Math.max(0, bounds.start - CAN_HISTORY_PAGE)
            : kind === 'next'
              ? Math.min(bounds.total - 1, bounds.start + CAN_HISTORY_PAGE)
              : Math.max(0, bounds.total - 1);
      window.appRefreshCanObservation?.();
    },
    true
  );
}

export function waveSvg(
  wire,
  bitrate = 500000,
  selectedBit = null,
  arbitrationBit = null,
  scopeStart = 0
) {
  const present = Array.isArray(wire) && wire.length > 0;
  const full = present
    ? wire
    : Array.from({ length: 24 }, (_, i) => ({ bit: 1, field: 'IDLE', fieldIndex: i }));
  const start = Math.min(Math.max(0, scopeStart), Math.max(0, full.length - 1));
  const bits = full.slice(start, start + 24);
  const width = 1200,
    top = 20,
    plotLeft = 74,
    plotRight = 1192,
    step = (plotRight - plotLeft) / bits.length;
  const row = [
    { name: 'CAN_H', color: '#FFAA59', base: 45, dominant: 22, recessive: 34 },
    { name: 'CAN_L', color: '#65B8FF', base: 85, dominant: 91, recessive: 79 },
    { name: 'Vdiff', color: '#66E1AE', base: 123, dominant: 110, recessive: 129 }
  ];
  const paths = row
    .map(r => {
      let d = '';
      bits.forEach((b, i) => {
        const y = b.bit ? r.recessive : r.dominant,
          x = plotLeft + i * step;
        if (i === 0) d = `M ${x} ${y}`;
        else d += ` H ${x} V ${y}`;
      });
      return `<path d="${d} H ${plotRight}" stroke="${r.color}" stroke-width="2.2" fill="none" vector-effect="non-scaling-stroke"/>`;
    })
    .join('');
  const label = row
    .map(r => `<text x="6" y="${r.base}" font-size="14" fill="${r.color}">${r.name}</text>`)
    .join('');
  const boundaries = [];
  for (let i = 0; i < bits.length; i++)
    if (i === 0 || bits[i].field !== bits[i - 1].field) {
      let name = bits[i].field || 'DATA';
      if (
        name === 'ID' ||
        name === 'SOF' ||
        name === 'ACK' ||
        name === 'CRC' ||
        name === 'EOF' ||
        name === 'ERROR_FLAG' ||
        name === 'STUFF' ||
        name === 'DLC' ||
        name === 'IFS'
      )
        boundaries.push({ i, name });
    }
  const columns = boundaries
    .slice(0, 45)
    .map(
      ({ i, name }) =>
        `<line x1="${plotLeft + i * step}" y1="15" x2="${plotLeft + i * step}" y2="142" stroke="#64758d" stroke-width=".6" opacity=".45"/><text x="${plotLeft + i * step + 2}" y="12" font-size="9" fill="#9fbcd0">${e(name)}</text>`
    )
    .join('');
  const pointers = [selectedBit, arbitrationBit]
    .filter(x => Number.isInteger(x) && x >= start && x < start + bits.length)
    .map(
      (i, j) =>
        `<rect x="${plotLeft + (i - start) * step}" y="16" width="${Math.max(2, step)}" height="128" fill="${j === 0 ? '#f6b15a' : '#f16a86'}" opacity=".25"/>`
    )
    .join('');
  const selectable = present
    ? bits
        .map(
          (b, i) =>
            `<rect class="can-hit" data-wire-bit="${start + i}" x="${plotLeft + i * step}" y="16" width="${step}" height="128" fill="transparent"><title>bit ${start + i} | ${e(b.field)} | BUS ${b.bit} | ${(((start + i) * 1000000) / bitrate).toFixed(2)}µs</title></rect>`
        )
        .join('')
    : '';
  return `<svg class="can-svg" viewBox="0 0 ${width} 150" preserveAspectRatio="none" role="img" aria-label="CAN H, CAN L, differential bus resolved waveform"><g>${columns}${pointers}${label}<g class="can-traces">${paths}</g>${selectable}</g></svg>`;
}
function nodeStatus(bus) {
  const list = bus?.nodes instanceof Map ? [...bus.nodes.values()] : [];
  return (
    list
      .map(
        n => `${e(n.id)}: TEC ${n.tec ?? 0} / REC ${n.rec ?? 0} · ${e(n.state || 'ERROR_ACTIVE')}`
      )
      .join(' · ') || 'BUS IDLE · TEC / REC —'
  );
}
function arbSummary(bus, selectedWire = null) {
  const events = (bus?.events || []).filter(ev => ev.type === 'ARBITRATION_LOST');
  const last = events.at(-1);
  if (!last) return { html: '중재 없음 · 두 노드 동시 송신으로 중재를 관찰하세요.', bit: null };
  const bit = Number.isInteger(last.bitIndex) ? last.bitIndex : null;
  const loserWire =
    Number.isInteger(last.id) && last.id >= 0 && last.id <= 0x7ff
      ? createFrame(last.id, []).wire
      : null;
  const loserBit = bit !== null ? loserWire?.[bit]?.bit : undefined;
  const busBit = bit !== null ? selectedWire?.[bit]?.bit : undefined;
  const compared =
    loserBit === 1 && busBit === 0 ? ` · ${e(last.nodeId)} TX=1 / BUS=0 (dominant 0 wins)` : '';
  return {
    html: `ARBITRATION LOST · ${e(last.nodeId)} / ID ${bitValue(last.id, 11)} · bit ${last.bitIndex ?? '?'}${compared} · TEC penalty 없음`,
    bit
  };
}

function frameSummary(entry, rx) {
  if (!entry) return '송신 전 · 수신 데이터 없음';
  return `TX Node ${e(entry.source || entry.nodeId || '—')} · ${e(entry.frame?.wire?.length || 0)} bus bits · ${rx.valid ? `observed CRC ${bitValue(rx.crc, 15)}` : e(rx.reason)} · ${entry.errors?.length ? e(entry.errors.map(x => x.type).join(', ')) : 'no flagged frame event'}`;
}

export function renderCanWorkspace({
  frames = [],
  selected = null,
  bit = null,
  route = '',
  bus = null,
  clockUs = 0,
  scopeStart = 0
} = {}) {
  const item = frames[selected ?? frames.length - 1] || null;
  const wire = item?.frame?.wire || null;
  const rx = decodeObservedCanWire(wire);
  const accepted = !!(rx.valid && item?.delivered);
  const filterRejected = !!(rx.valid && !item?.delivered && item?.acked);
  const arb = arbSummary(bus, wire);
  const currBit = bit != null && wire?.[bit] ? wire[bit] : null;
  const sourceOnly = route === 'FLIGHT_UART';
  const label = sourceOnly
    ? 'UART-only 세션 · CAN 미사용 · RS-232에서 CAN으로 변환하세요.'
    : !item
      ? 'CAN TX를 실행하거나 CAN Gateway 데이터를 재생하세요.'
      : '';
  if (manualHistory.route !== route || frames.length < manualHistory.lastLength) {
    manualHistory.autoFollow = true;
    manualHistory.pageEnd = -1;
  }
  manualHistory.route = route;
  manualHistory.lastLength = frames.length;
  if (manualHistory.autoFollow) manualHistory.pageEnd = frames.length - 1;
  const history = canHistoryBounds(frames.length, manualHistory.pageEnd);
  const rows =
    frames
      .slice(history.start, history.end + 1)
      .reverse()
      .map((f, i) => {
        const observed = decodeObservedCanWire(f.frame?.wire);
        const result = observed.valid
          ? `ID ${bitValue(observed.id, 11)} · DLC ${bitValue(observed.dlc, 4)}`
          : 'FRAME ERROR';
        return `<button class="can-frame ${f === item ? 'can-current' : ''}" data-frame="${history.end - i}" aria-pressed="${f === item}" title="관측 버스 프레임 선택">${result} · ${e(f.source || 'BUS')} · ${f.delivered ? 'RX' : f.acked ? 'FILTER' : observed.reason || 'DROP'}</button>`;
      })
      .join('') || '<span class="ui-muted">NO BUS FRAMES</span>';
  const observedBytes = rx.valid ? rx.data.map(byte => bitValue(byte, 8)).join(' ') : null;
  const observedTime = Number.isFinite(item?.timeUs) ? (item.timeUs / 1e6).toFixed(6) + ' s' : '—';
  const observedDuration =
    Number.isFinite(item?.endUs) && Number.isFinite(item?.timeUs)
      ? ((item.endUs - item.timeUs) / 1000).toFixed(3) + ' ms'
      : '—';
  const observedBitTime = item?.bitrate ? (1e6 / item.bitrate).toFixed(3) + ' µs' : '—';
  const rxText = accepted
    ? `${bitValue(rx.id, 11)} · ${rx.data.map(b => bitValue(b, 8)).join(' ') || '(DLC 0)'}`
    : filterRejected
      ? 'VALID FRAME · APPLICATION FILTER REJECTED'
      : rx.valid
        ? 'VALID FRAME · NOT ACCEPTED'
        : rx.reason;
  const ackText = rx.valid ? (rx.ack === 0 ? 'ACK 0 · DOMINANT' : 'ACK 1 · NO ACK') : 'ACK —';
  const error = item?.errors?.[0];
  return `<div class="can-workspace-grid">
   <section class="ui-panel can-rx"><h3>2. RECEIVER EMULATOR (RX) <span class="layout-badge">DEVICE</span></h3><div class="ui-muted">버스 관측 비트에서 독립 디코딩</div>
    <div class="can-rxgrid"><div><span>RX DATA</span><strong class="${accepted ? 'ui-status' : filterRejected ? 'ui-warn' : ''}">${e(rxText)}</strong></div><div><span>CRC / FRAME</span><strong class="${rx.valid ? 'ui-status' : 'ui-warn'}">${rx.valid ? 'PASS' : e(rx.reason)}</strong></div><div><span>ACK / Filter</span><strong>${ackText} · ${accepted ? 'ACCEPT' : filterRejected ? 'REJECT' : 'NO RX'}</strong></div><div><span>COUNTERS</span><strong>${frames.reduce((n, f) => n + (f.delivered ? 1 : 0), 0)} RX · ${frames.length} attempts</strong></div></div>
   </section>
   <section class="ui-panel can-wave"><div class="can-head"><h3>CAN BUS WAVEFORM / IDEALIZED SIGNAL LEVELS</h3><span class="ui-muted">${item ? `${Number(item.bitrate || 500000) / 1000} kbps · ${wire?.length || 0} bits` : 'IDLE'} · 이상화 전압</span></div>
    <div class="layout-scope-nav"><button data-scope-shift="-24" ${scopeStart <= 0 ? 'disabled' : ''}>◀ 이전 비트</button><span>${wire?.length ? `bit ${scopeStart}–${Math.min(wire.length - 1, scopeStart + 23)} / ${wire.length}` : 'IDLE'}</span><button data-scope-shift="24" ${!wire || scopeStart + 24 >= wire.length ? 'disabled' : ''}>다음 비트 ▶</button></div>
    ${waveSvg(wire, item?.bitrate || 500000, bit, arb.bit, scopeStart)}
    <div class="can-scope-note">${e(label || frameSummary(item, rx))}</div>
    <div class="can-inspector"><span>${currBit ? `bit ${bit} · ${e(currBit.field)} · bus ${currBit.bit}` : '파형에서 비트 선택 · 0 dominant / 1 recessive'}</span><span>${ackText}</span></div>
   </section>
   <section class="ui-panel can-monitor"><div class="can-monitor-head"><h3>3. CAN BUS / CONTROLLER OBSERVATIONS</h3><span class="layout-badge">READY</span></div><div class="can-monitor-body"><section class="can-meta"><h3>FRAME / ARBITRATION</h3><div><b>${item ? `ID ${rx.valid ? bitValue(rx.id, 11) : '—'} · DLC ${rx.valid ? bitValue(rx.dlc, 4) : '—'}` : 'NO FRAME'}</b> <span>CRC ${rx.valid ? bitValue(rx.crc, 15) : '—'} · Stuff ${item?.stuffedBits ?? '—'}</span><span class="ui-muted"> · t ${observedTime} · ${observedDuration}</span></div><p class="can-arb">${arb.html}</p></section>
   <section class="can-controller"><h3>CONTROLLER COUNTERS / OBSERVED FLAGS</h3><p><b class="${error ? 'ui-error' : 'ui-status'}">${error ? e(error.type) : item?.blocked ? 'TX BLOCKED' : 'NO FLAG REPORTED'}</b> · ${e(nodeStatus(bus))}</p><p class="ui-muted">${e(
     (bus?.events || [])
       .slice(-2)
       .map(ev => `${ev.type} ${ev.nodeId || ''}`)
       .join(' · ')
   )}</p></section>
   <section class="can-history"><h3>CAN 수신 프레임 기록 <span class="ui-muted">${history.total}건 중 ${history.total ? history.start + 1 : 0}–${history.end + 1} 표시 · 선택해도 재생 위치 유지</span></h3>
    <div class="can-record-review-split"><div class="can-record-list-pane">
    <p class="ui-muted">ID 11비트 · DLC 4비트 · DATA 8비트. RX=수신 수락 · FILTER=필터 거부 · DROP=프레임 거부.</p>
    <div class="csv-history-nav"><button data-can-history-nav="first" ${history.start === 0 ? 'disabled' : ''}>처음</button><button data-can-history-nav="prev" ${history.start === 0 ? 'disabled' : ''}>◀ 이전 20</button><button data-can-history-nav="next" ${history.end === history.total - 1 ? 'disabled' : ''}>다음 20 ▶</button><button data-can-history-nav="latest" ${history.end === history.total - 1 ? 'disabled' : ''}>최근</button></div>
    <div class="can-frames" role="group" aria-label="Select observed CAN frame from history">${rows}</div></div>
    <div class="can-record-detail-pane" aria-label="Selected observed CAN frame evidence"><h4>선택 프레임 분석 · 가상 버스 관측</h4>
    <div class="csv-inspect-kv"><span>ID · 11비트</span><code>${rx.valid ? bitValue(rx.id, 11) : '—'}</code><span>DLC · 4비트</span><code>${rx.valid ? bitValue(rx.dlc, 4) : '—'}</code><span>CRC · 15비트 (가상 모델)</span><code>${rx.valid ? bitValue(rx.crc, 15) : '—'}</code><span>ACK</span><b>${ackText}</b><span>비트 간격</span><b>${observedBitTime}</b><span>버스 시각</span><b>${observedTime}</b><span>길이</span><b>${observedDuration}</b></div>
    <h4>DATA 바이트 · 2진수</h4><div class="csv-inspect-bits">${rx.valid && rx.data.length ? rx.data.map((b, i) => `<div class="csv-bit-row"><span>BYTE ${i + 1}</span><code>${bitValue(b, 8)}</code></div>`).join('') : '(수신 데이터 없음 또는 프레임 오류)'}</div>
    <h4>검사 결과와 이유</h4><p class="${error ? 'csv-inspect-error' : accepted ? 'csv-inspect-ok' : 'csv-inspect-unknown'}">${error ? e(error.type) : rx.valid ? (accepted ? '가상 프레임 검사 통과 · 수신 수락' : '프레임 유효 · 필터/전달 별도 판정') : '프레임 분석 불가'} · ${e(rx.reason || '')}</p>
    <p class="csv-inspect-limits">이 값은 가상 CAN 버스 wire에서 독립적으로 디코딩한 결과입니다. 물리 CAN 캡처나 실제 전압·CRC 검증 결과가 아닙니다.</p>
    </div></div></section></div></section>
   <div class="can-foot ui-muted">오류 주입·원시 이벤트·Golden 비교는 상단 <b>Advanced</b>에서 확인 · 항공 위치/자세/고도는 Flight GCS 표시</div>
  </div>`;
}
