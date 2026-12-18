// CSV replay screen shared by the RS-232 and CAN labs: list, progress, speed, history window.
import { createFrame } from '../can/frame.js';
import { waveSvg } from './can-workspace.js';
import { csvUartFrame } from './uart-csv-trace.js';
import {
  canIdBits,
  canDlcBits,
  canDataBytes,
  binary,
  canInspector,
  uartInspector,
  rs232RecoveryFor
} from './record-inspector.js';
const escape = x =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
// Inspection is read-only. Selecting a past journal entry must never seek,
// reset diagnosis, discard later records or move the replay transport.
const inspected = new Map();
const historyPages = new Map();
const HISTORY_PAGE_SIZE = 32;
// The processing cursor and the selected inspection row are independent.
export function historyWindow(checked, end = checked - 1, pageSize = HISTORY_PAGE_SIZE) {
  const length = Math.max(0, Math.trunc(Number(checked) || 0));
  if (!length) return { start: 0, end: -1, previous: false, next: false, length: 0 };
  const finish = Math.max(0, Math.min(length - 1, Math.trunc(Number(end) || 0)));
  const start = Math.floor(finish / pageSize) * pageSize;
  const last = Math.min(length - 1, start + pageSize - 1);
  return { start, end: last, previous: start > 0, next: last < length - 1, length };
}
function historyPage(p, snap, checked) {
  let s = historyPages.get(p);
  if (!s || s.sessionId !== snap?.sessionId || checked < s.lastChecked) {
    s = { sessionId: snap?.sessionId, autoFollow: true, first: 0, lastChecked: checked };
    historyPages.set(p, s);
  }
  s.lastChecked = checked;
  // Following: the newest rows, so the list never drops back to one row when a new page starts.
  if (s.autoFollow) s.first = Math.max(0, checked - HISTORY_PAGE_SIZE);
  s.first = Math.max(0, Math.min(s.first, checked - 1));
  const end = Math.min(checked - 1, s.first + HISTORY_PAGE_SIZE - 1);
  return {
    state: s,
    page: checked
      ? { start: s.first, end, previous: s.first > 0, next: end < checked - 1, length: checked }
      : { start: 0, end: -1, previous: false, next: false, length: 0 }
  };
}
// Keep the reader's place while replay adds rows. Scrolling up in the list stops following the newest
// rows; the 최근 button resumes it.
const listPlace = list => (list ? { page: list.dataset.csvPage, top: list.scrollTop } : {});
function placeList(list, pageState, page, before) {
  if (pageState.autoFollow) list.scrollTop = list.scrollHeight;
  else if (before.page === String(page.start)) list.scrollTop = before.top;
  list.dataset.csvPage = String(page.start);
  const placedAt = performance.now();
  // Only the reader's own scrolling changes following: up stops it, back to the newest row resumes it.
  list.onscroll = () => {
    if (performance.now() - placedAt < 120 || !list.clientHeight) return;
    const bottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
    if (!bottom) pageState.autoFollow = false;
    else if (!page.next) pageState.autoFollow = true;
  };
}
export function inspectPast(p, stream, i) {
  const session = stream?.snapshot?.();
  if (!session || !Number.isInteger(i) || i < 0 || i > stream.cursor) return;
  inspected.set(p, { sessionId: session.sessionId, index: i });
  paintCsvWorkspace(p, stream);
}
export const DEFAULT_CSV = {
  'RS-232': 'RS232_AIS_ERROR_MIX.csv',
  CAN: 'CAN_FLIGHT_ERROR_MIX.csv',
  'MIL-STD-1553B': 'MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv'
};
// What each project CSV is made of, from FIXTURE_MANIFEST.json (filled when a project CSV is read).
const fixtureInfo = new Map();
export function fixtureLabel(filename) {
  const f = fixtureInfo.get(filename);
  return f ? `${f.label} · SHA-256 ${f.sha256.slice(0, 12)}…` : null;
}
export async function readDefaultCsv(protocol) {
  const filename = DEFAULT_CSV[protocol];
  const [r, m] = await Promise.all([
    fetch('./diagnostic-fixtures/' + filename),
    fetch('./diagnostic-fixtures/FIXTURE_MANIFEST.json')
  ]);
  if (!r.ok || !m.ok) throw Error('DEFAULT_CSV_UNAVAILABLE');
  const bytes = await r.arrayBuffer(),
    manifest = await m.json();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  const entry = manifest.files.find(f => f.filename === filename);
  if (entry?.sha256 !== hash) throw Error('DEFAULT_CSV_INTEGRITY_MISMATCH');
  fixtureInfo.set(filename, entry);
  return { filename, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
}
// Adapts offline records to the ORIGINAL receive journal/scope and CAN frame workspace.
// Generated signals are educational reconstructions, never physical evidence.
export function paintCsvWorkspace(p, stream) {
  if (!['RS-232', 'CAN'].includes(p)) return;
  const snap = stream?.snapshot(),
    root = document.getElementById(p === 'CAN' ? 'view-can' : 'view-comm');
  if (!root?.classList.contains('csv-replaying')) return;
  const index = stream?.cursor ?? -1,
    selection = inspected.get(p);
  const inspectedIndex =
    selection?.sessionId === snap?.sessionId && selection.index <= index ? selection.index : index;
  const row = stream?.rows[inspectedIndex],
    line = stream?.parsed.rowNumbers[inspectedIndex];
  const faults = snap?.records.filter(r => r.meta.row === line) || [];
  const references = snap?.referenceRecords.filter(r => r.meta.row === line) || [];
  root.dataset.csvCursor = String(index);
  if (p === 'CAN') {
    const host = document.getElementById('ui-content');
    const id = row ? parseInt(String(row.can_id), 16) : null,
      raw = String(row?.data_hex || '').replace(/\s/g, '');
    const bytes = canDataBytes(raw) || [];
    const valid =
      row &&
      /^(?:0x)?[0-9a-fA-F]{1,8}$/.test(String(row.can_id)) &&
      id >= 0 &&
      id <= 0x7ff &&
      Number.isInteger(id) &&
      /^(?:[0-9a-f]{2})*$/i.test(raw) &&
      String(row.dlc).trim() !== '' &&
      bytes.length <= 8 &&
      bytes.length === Number(row.dlc);
    const wire = valid ? createFrame(id, bytes).wire : null;
    const listBefore = listPlace(host.querySelector('.csv-record-list-pane'));
    const previousDetailScroll = host.querySelector('.csv-record-detail-pane')?.scrollTop || 0;
    const previousSelected = host.dataset.csvSelected;
    host.dataset.csvCursor = String(index);
    host.dataset.csvSelected = String(inspectedIndex);
    host.innerHTML = `<div class="can-workspace-grid csv-can-grid"><section class="ui-panel can-rx"><h3>RECEIVER · SELECTED #${inspectedIndex + 1} / REPLAY #${index + 1}</h3><p>${row ? `CSV 행 ${line} · ${escape(row.timestamp)} s · ID ${escape(canIdBits(row.can_id))} · DLC ${escape(canDlcBits(row.dlc))}` : '아직 수신한 메시지가 없습니다.'}</p><div class="csv-raw">${row ? bytes.map(x => '0b' + binary(x, 8)).join(' ') : '대기'}</div><p>${faults.map(r => escape(r.type)).join(' · ') || (row ? '제공된 CSV 필드 검사 통과 · 물리층 미검증' : '검사 대기')}</p></section>
  <section class="ui-panel can-wave"><h3>CAN BUS WAVEFORM · CSV DATA 재구성</h3>${waveSvg(wire, 500000, null, null, Math.max(0, wire?.findIndex(b => b.field.startsWith('DATA')) ?? 0))}<p>오프라인 재생 · CRC/ACK/전압은 CSV에 없음. 그림은 기록된 DATA로 다시 그린 신호이며 검출 근거가 아닙니다.</p></section>
  <section class="ui-panel can-monitor"><h3>검사한 CAN 기록 분석 · ${index + 1} / ${stream?.rows.length || 0} 검사</h3>
  <div class="csv-record-review-split"><div class="csv-record-list-pane"><h4>시간별 프레임 목록</h4>
  <p class="csv-history-help">ID 11비트 · DLC 4비트 · DATA 8비트/바이트. 선택은 상세 조회만 하며 재생을 이동하지 않습니다.</p>
  <div class="csv-history-nav"><button type="button" data-csv-nav="first">처음</button><button type="button" data-csv-nav="prev">◀ 이전 32건</button><span data-csv-range></span><button type="button" data-csv-nav="next">다음 32건 ▶</button><button type="button" data-csv-nav="latest">최근</button></div>
  <div class="csv-recent" data-csv-records></div></div><div class="csv-record-detail-pane" data-csv-detail></div></div>
  <p>정상 ${snap?.normal || 0} · 이상 레코드 ${snap?.affected || 0} · 미검증 ${snap?.unverified || 0} · 검출 이벤트 ${snap?.records.length || 0}</p></section></div>`;
    const { state: pageState, page } = historyPage(p, snap, index + 1);
    const navigation = host.querySelector('[data-csv-range]');
    navigation.textContent = page.length
      ? `${page.start + 1}–${page.end + 1} / 검사 ${page.length}건`
      : '검사 대기';
    for (const key of ['first', 'prev', 'next', 'latest']) {
      const button = host.querySelector(`[data-csv-nav="${key}"]`);
      button.disabled =
        !page.length ||
        ((key === 'first' || key === 'prev') && !page.previous) ||
        ((key === 'next' || key === 'latest') && !page.next);
      button.onclick = () => {
        pageState.autoFollow = key === 'latest';
        pageState.first =
          key === 'first'
            ? 0
            : key === 'prev'
              ? Math.max(0, page.start - HISTORY_PAGE_SIZE)
              : key === 'next'
                ? Math.min(index, page.start + HISTORY_PAGE_SIZE)
                : Math.max(0, Math.floor(index / HISTORY_PAGE_SIZE) * HISTORY_PAGE_SIZE);
        paintCsvWorkspace(p, stream);
      };
    }
    const pages = host.querySelector('[data-csv-records]');
    for (let n = page.start; n <= page.end; n++) {
      const r = stream.rows[n],
        button = document.createElement('button');
      button.type = 'button';
      button.dataset.csvIndex = String(n);
      button.setAttribute('aria-pressed', String(n === inspectedIndex));
      const data = canDataBytes(r.data_hex);
      button.textContent = `#${n + 1} · ID ${canIdBits(r.can_id)} · DLC ${canDlcBits(r.dlc)} · DATA ${data?.length ? '0b' + binary(data[0], 8) + (data.length > 1 ? ' …' : '') : '—'}`;
      button.onclick = () => inspectPast(p, stream, n);
      pages.append(button);
    }
    const detail = host.querySelector('[data-csv-detail]');
    detail.innerHTML = canInspector(row, faults, references, { index: inspectedIndex, line });
    placeList(host.querySelector('.csv-record-list-pane'), pageState, page, listBefore);
    if (previousSelected === String(inspectedIndex)) detail.scrollTop = previousDetailScroll;
  } else {
    const log = document.getElementById('terminalLog');
    const listBefore = listPlace(log);
    const existingInspector = document.querySelector(
      '#view-comm .terminal-panel>.csv-record-detail-pane'
    );
    const oldDetailScroll = existingInspector?.scrollTop || 0;
    const oldInspected = existingInspector?.dataset.csvSelected;
    log.dataset.csvCursor = String(index);
    log.replaceChildren();
    log.setAttribute('aria-label', '검사한 RS-232 메시지 목록');
    const help = document.createElement('div');
    help.className = 'csv-journal-guide';
    help.textContent =
      '시간별 UART 메시지 · AIS = 선박 위치 문장 · # = 재생 검사 순서. 클릭하면 오른쪽에서 문장 구조, 값 범위, XOR 체크섬과 실제 검출 근거를 확인합니다.';
    log.append(help);
    const { state: pageState, page } = historyPage(p, snap, index + 1);
    const nav = document.createElement('div');
    nav.className = 'csv-history-nav';
    const navTitle = document.createElement('span');
    navTitle.textContent = page.length
      ? `${page.start + 1}–${page.end + 1} / 검사 ${page.length}건`
      : '검사 대기';
    nav.append(navTitle);
    for (const [key, label] of [
      ['first', '처음'],
      ['prev', '◀ 이전 32'],
      ['next', '다음 32 ▶'],
      ['latest', '최근']
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.csvNav = key;
      button.textContent = label;
      button.disabled =
        !page.length ||
        ((key === 'first' || key === 'prev') && !page.previous) ||
        ((key === 'next' || key === 'latest') && !page.next);
      button.onclick = () => {
        pageState.autoFollow = key === 'latest';
        pageState.first =
          key === 'first'
            ? 0
            : key === 'prev'
              ? Math.max(0, page.start - HISTORY_PAGE_SIZE)
              : key === 'next'
                ? Math.min(index, page.start + HISTORY_PAGE_SIZE)
                : Math.max(0, Math.floor(index / HISTORY_PAGE_SIZE) * HISTORY_PAGE_SIZE);
        paintCsvWorkspace(p, stream);
      };
      nav.append(button);
    }
    log.append(nav);
    for (let i = page.start; i <= page.end; i++) {
      const item = document.createElement('button');
      item.className = 'csv-uart-record';
      const r = stream.rows[i],
        matched = String(r.sentence || '').startsWith('$AIS,')
          ? String(r.sentence).slice(1).split(/[*;]/)[0].split(',')
          : null;
      const sourceLine = stream.parsed?.rowNumbers?.[i] ?? i + 2;
      const isFault = snap?.records.some(ev => ev.meta.row === sourceLine);
      item.textContent = `#${i + 1} · ${r.timestamp}s · ${isFault ? '오류 · ' : ''}${matched ? `MMSI ${matched[2]} · ${matched[3]}, ${matched[4]} · ${matched[10]}` : '형식 확인 필요'}`;
      if (isFault) item.classList.add('csv-has-fault');
      item.setAttribute('aria-pressed', String(i === inspectedIndex));
      item.onclick = () => inspectPast(p, stream, i);
      log.append(item);
    }
    placeList(log, pageState, page, listBefore);
    const panel = document.querySelector('#view-comm .terminal-panel');
    let inspector = panel?.querySelector('.csv-record-detail-pane');
    if (panel && !inspector) {
      inspector = document.createElement('div');
      inspector.className = 'csv-record-detail-pane';
      inspector.setAttribute('aria-label', '선택 UART 기록 검사 분석');
      panel.append(inspector);
    }
    if (inspector) {
      const previous = stream?.rows[inspectedIndex - 1],
        recovery = rs232RecoveryFor(row, previous, faults, () => paintCsvWorkspace(p, stream));
      inspector.innerHTML = uartInspector(row, previous, faults, references, {
        index: inspectedIndex,
        line,
        recovery
      });
      if (oldInspected === String(inspectedIndex)) inspector.scrollTop = oldDetailScroll;
      inspector.dataset.csvSelected = String(inspectedIndex);
    }
    const caption = document.getElementById('app-rx-scope-source');
    const trace = row
      ? csvUartFrame(row.sentence, stream?.rows[inspectedIndex - 1]?.sentence || '')
      : null;
    caption.textContent = trace
      ? `CSV 행 ${line} · 조회 #${inspectedIndex + 1} / 재생 #${index + 1} · ASCII ${JSON.stringify(trace.selectedChar)} (0x${trace.byteValue.toString(16).toUpperCase().padStart(2, '0')}) · ${trace.changedCharacters ? `이전 문장과 ${trace.changedCharacters}문자 차이` : '이전 대비 문자 변화 없음'} · 9600 8N1 재구성(기록 문자로 그림) · 실제 RX/baud/전압 계측 아님`
      : 'CSV 재생 대기 · 수신 0 · 물리층 미검증';
    document.getElementById('commBadge').textContent = 'CSV OFFLINE';
    document.getElementById('statusDecoded').textContent = row ? String(row.sentence) : '—';
    // Render the selected recorded byte only after the canvas has actual size.
    // A hidden-tab first load may have initialized this canvas at zero width.
    const canvas = document.getElementById('waveformCanvas');
    if (canvas && canvas.clientWidth > 0 && (!canvas.width || !canvas.height)) {
      const scale = window.devicePixelRatio || 1;
      canvas.width = Math.ceil(canvas.clientWidth * scale);
      canvas.height = Math.ceil(canvas.clientHeight * scale);
    }
    if (trace) window.appDrawVerifiedUartFrame?.(trace);
    else
      window.appDrawVerifiedUartFrame?.({
        offline: true,
        intervals: [{ bit: 1, startTime: 0, endTime: 1, type: 'idle', label: 'CSV 대기' }],
        totalTime: 1,
        samples: []
      });
  }
}
