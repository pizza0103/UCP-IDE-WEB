// Data Hub screen: upload, recognise, preview, column mapping fallback and send to a lab.
import { readDefaultCsv, fixtureLabel } from './csv-workspace.js';
import { arincGet } from '../../modules/arinc429/src/static-dataset.mjs';
import { builtinHashes } from '../data/builtin-integrity.js';
import { SourceRegistry } from '../data/source-registry.js';
import { initProtocolCharts } from '../../charts/datahub-charts.js';
import { inspectCSVFile, parseCSV } from '../data/data-hub.js';
import { numericColumns, buildNumericChart, numericChartMarkup } from './data-hub-chart.js';
import { ROUTES, requireRoute } from '../data/route-policy.js';
import {
  DATASETS as MIL_DATASETS,
  parseCsv as parseMilCsv
} from '../../modules/mil1553/dataset-core.mjs';
import {
  detectCsvProtocol,
  adaptCsv,
  guessMapping,
  SCHEMAS,
  PROTOCOLS
} from '../data/csv-adapter.js';

let dataset = null;
const registry = new SourceRegistry();
export const sourceRegistrySnapshot = () => ({
  preview: registry.previewId,
  active: registry.activeId,
  registered: registry
    .list()
    .map(d => ({ id: d.dataset_id, profile: d.profile, filename: d.file?.name }))
});
export function getRegisteredDataset(id = null) {
  const current = id ? registry.get(id) : (registry.active() ?? registry.selected());
  if (!current) return null;
  const { dataset_id, profile, sha, text, errors, encoding, delimiter, source, registeredAt } =
    current;
  return {
    dataset_id,
    filename: current.file.name,
    profile,
    sha,
    text,
    errors,
    encoding,
    delimiter,
    source,
    registeredAt
  };
}
const escape = v =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const get = id => document.getElementById(id);
const delimiterLabel = d =>
  d === '\t' ? 'TAB' : d === ';' ? 'semicolon' : d === ',' ? 'comma' : d;

// Pure routing policy: same four permanent buttons for every CSV source.
export function eligibleWorkspaceRoutes(rawKind) {
  const kind = ['ARINC', 'ARINC429', 'ARINC 429'].includes(rawKind)
    ? 'ARINC 429'
    : rawKind === 'MIL-STD-1553B'
      ? 'MIL'
      : rawKind;
  return Object.freeze({
    'RS-232': kind === 'RS-232' || kind === 'FLIGHT' || kind === 'AIS',
    CAN: kind === 'CAN' || kind === 'FLIGHT',
    'ARINC 429': kind === 'ARINC 429',
    'MIL-STD-1553B': kind === 'MIL'
  });
}

export function initDataHub({ openAIS }) {
  if (!get('datahub-styles')) {
    const sheet = document.createElement('link');
    sheet.id = 'datahub-styles';
    sheet.rel = 'stylesheet';
    sheet.href = new URL('./data-hub.css', import.meta.url).href;
    document.head.append(sheet);
  }
  const root = get('view-datahub');
  root.innerHTML = `<div class="ui-shell datahub-shell">
 <header class="datahub-source-header">
  <div class="datahub-source-heading"><h2>◈ Data Hub</h2><p>① CSV 고르기 → ② 가상 하네스 연결 → ③ 통신 실습 열기 → ④ 재생·오류 진단 → ⑤ 응용 화면(GCS · Radar · Mission)에서 ▶</p></div>
  <div class="datahub-source-input">
   <label class="datahub-upload">로컬 CSV <input id="datahub-file" type="file" accept=".csv,.tsv,.log,.txt,text/csv,text/tab-separated-values" aria-label="로컬 CSV 파일 선택"></label>
   <output id="datahub-active-dataset" class="datahub-active-dataset" title="현재 데이터셋" aria-live="polite">선택한 데이터 없음</output>
  </div>
  <div class="datahub-source-buttons" role="group" aria-label="프로토콜별 기본 CSV 선택">
   <button type="button" id="datahub-rs-default">RS-232 · 덴마크 AIS 24h + 삽입 오류</button>
   <button type="button" id="datahub-can-default">CAN · 비행 CAN 로그 + 삽입 오류</button>
   <button type="button" id="datahub-nasa">ARINC 429 · NASA 비행 데이터</button>
   <button type="button" id="datahub-mil-open">MIL-STD-1553B · ISOT 기록 + 삽입 오류</button>
  </div>
  
 </header>
 <div class="ui-title datahub-harness-anchor" style="display:none" aria-hidden="true"></div>
 <div id="datahub-source-state" class="ui-muted" aria-live="polite">미리보기 없음 · 실행 세션 미연결</div><div class="datahub-source-notes" hidden style="display:none"><output id="datahub-nasa-status">NASA 무결성 확인 전</output></div>
 <details id="datahub-parse-options"><summary>가져오기 옵션 · 인코딩 / 구분자</summary><div class="ui-actions datahub-decode"><label for="datahub-encoding">인코딩 <select id="datahub-encoding"><option value="utf-8">UTF-8</option><option value="cp949">CP949 / EUC-KR</option></select></label><label for="datahub-delimiter">구분자 <select id="datahub-delimiter"><option value="auto">자동 감지</option><option value=",">comma (,)</option><option value="tab">tab (↹)</option><option value=";">semicolon (;)</option></select></label><span class="ui-muted">선택 변경 시 같은 원본 바이트를 다시 해석합니다. SHA / dataset_id 유지.</span></div>
 </details><section id="datahub-summary" class="ui-panel" aria-live="polite">CSV 파일을 선택하세요. Flight, AIS, 일반 CSV 형식을 검사합니다.</section>
 <section class="ui-panel datahub-routing"><h3>통신 실습 열기 · 고른 데이터에 맞는 실습만 표시</h3>
  <div class="datahub-workspace-routes" role="group" aria-label="통신 프로토콜별 실습 진입">
   <button type="button" id="datahub-route-rs" disabled>RS-232 · 통신 실습</button>
   <button type="button" id="datahub-route-can" disabled>CAN · 통신 실습</button>
   <button type="button" id="datahub-route-arinc" disabled>ARINC 429 · 통신 실습</button>
   <button type="button" id="datahub-route-mil" disabled>MIL-STD-1553B · 통신 실습</button>
  </div>
  <div id="datahub-route-status" class="ui-muted datahub-route-status" aria-live="polite">데이터 선택 대기 · 새 세션 미시작</div>
 </section>
 <details id="datahub-mapping-section" class="ui-panel datahub-mapping-panel"><summary>데이터 구조·검증 및 매핑 · 펼쳐 보기</summary><div id="datahub-mapping" class="ui-muted">파일을 불러오면 전용 매핑과 검증 상태를 표시합니다.</div><details id="datahub-errors" hidden><summary id="datahub-error-count">행 오류</summary><div id="datahub-error-list" class="datahub-error-list"></div></details></details>
 <div class="datahub-data-grid"><section class="ui-panel"><h3>원본 데이터 미리보기 · 처음 15행</h3><div id="datahub-preview" class="ui-table-scroll"></div></section>
 <section class="ui-panel datahub-chart-panel"><h3>데이터 변화 그래프 · 프로토콜별 출처 확인</h3><div id="datahub-mil-toolbar" class="datahub-mil-toolbar" hidden style="display:none"><label>시나리오 <select id="datahub-mil-dataset" aria-label="MIL-STD-1553B 기록 시나리오"></select></label><label class="datahub-mil-upload">로컬 CSV <input id="datahub-mil-file" type="file" accept=".csv,text/csv"></label><button type="button" id="datahub-mil-analyze" disabled>MIL 분석</button></div><div id="datahub-mil-status" class="datahub-mil-status" hidden style="display:none" aria-live="polite"></div><div id="datahub-mil-chart" class="datahub-mil-chart" hidden style="display:none"></div><div id="datahub-protocol-charts"></div><details id="datahub-advanced-chart"><summary>고급 · 일반 X/Y 숫자 탐색 (물리 수신 증거 아님)</summary><div class="ui-actions datahub-chart-select"><label>X <select id="datahub-chart-x" disabled></select></label><label>Y <select id="datahub-chart-y" disabled></select></label><button id="datahub-chart-apply" disabled>차트 적용</button></div><details class="datahub-axis-options"><summary>축 이름 / 단위 (원본 값 변환 없음)</summary><div class="datahub-axis-grid"><label>X 이름 <input id="datahub-chart-x-label" type="text" maxlength="80" placeholder="선택한 열 이름"></label><label>X 단위 <input id="datahub-chart-x-unit" type="text" maxlength="24" placeholder="예: s"></label><label>Y 이름 <input id="datahub-chart-y-label" type="text" maxlength="80" placeholder="선택한 열 이름"></label><label>Y 단위 <input id="datahub-chart-y-unit" type="text" maxlength="24" placeholder="예: °C"></label></div></details><div id="datahub-chart" aria-live="polite"><p class="ui-muted">CSV를 등록한 후 숫자 열을 선택하고 차트 적용을 누르세요.</p></div></details></section></div></div>`;

  // MIL is a read-only view of one of seven source recordings. It does not
  // mutate the Flight/AIS/ARINC registry or the already-running route session.
  const milSelect = get('datahub-mil-dataset'),
    milStatus = get('datahub-mil-status');
  const milAnalyze = get('datahub-mil-analyze'),
    milChart = get('datahub-mil-chart');
  let milStaged = null,
    milToken = 0,
    milView = false;
  const syntheticMilOption = document.createElement('option');
  syntheticMilOption.value = 'SYNTHETIC_DIAGNOSTICS';
  syntheticMilOption.textContent = '기본 · ISOT 원본 210건 + 삽입 오류 30건';
  milSelect.append(syntheticMilOption);
  for (const [id, , label] of MIL_DATASETS) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = label;
    milSelect.append(option);
  }
  function showMilView(enabled) {
    milView = enabled;
    for (const id of ['datahub-mil-toolbar', 'datahub-mil-status']) {
      const el = get(id);
      el.hidden = !enabled;
      el.style.display = enabled ? '' : 'none';
    }
    get('datahub-mil-chart').hidden = true;
    get('datahub-mil-chart').style.display = 'none';
    get('datahub-protocol-charts').hidden = false;
    get('datahub-protocol-charts').style.display = '';
    get('datahub-advanced-chart').hidden = enabled;
    get('datahub-advanced-chart').style.display = enabled ? 'none' : '';
    const notes = root.querySelector('.datahub-source-notes');
    if (enabled) {
      notes.hidden = true;
      notes.style.display = 'none';
    }
    // Keep the four protocol route slots stable for every source family.
    root.querySelector('.datahub-routing').hidden = false;
  }
  function milHistogram(records) {
    const counts = Array(24).fill(0),
      types = new Map(),
      times = [];
    let errors = 0,
      malicious = 0,
      injected = 0;
    for (const r of records) {
      types.set(r.connType, (types.get(r.connType) || 0) + 1);
      if (r.error === 'true') errors++;
      if (r.malicious === 'true') malicious++;
      if (r.injected === 'true') injected++;
      const n = Number(r.timestamp);
      times.push(Number.isFinite(n) ? n : null);
    }
    const valid = times.filter(n => n !== null),
      useTime = valid.length === records.length && valid.length > 0;
    let min = Infinity,
      max = -Infinity;
    for (const n of valid) {
      if (n < min) min = n;
      if (n > max) max = n;
    }
    if (!useTime) {
      min = 0;
      max = 0;
    }
    for (let i = 0; i < records.length; i++) {
      const position =
        useTime && max > min ? (times[i] - min) / (max - min) : i / Math.max(1, records.length - 1);
      counts[Math.min(23, Math.max(0, Math.floor(position * 24)))]++;
    }
    const maximum = Math.max(1, ...counts),
      base = 132,
      barWidth = 18,
      gap = 5,
      x0 = 43;
    const rects = counts
      .map((count, i) => {
        const h = Math.max(count > 0 ? 2 : 0, Math.round((count / maximum) * 108));
        return `<rect x="${x0 + i * (barWidth + gap)}" y="${base - h}" width="${barWidth}" height="${h}" rx="2" fill="#66c8dc"><title>구간 ${i + 1}: ${count}건</title></rect>`;
      })
      .join('');
    const duration =
      useTime && max > min
        ? `원본 timestamp ${min.toFixed(3)} ~ ${max.toFixed(3)}`
        : '메시지 기록 순서 · 시간 축 사용 불가';
    const labels = [...types.entries()]
      .map(([kind, count]) => `${escape(kind)} ${count.toLocaleString('ko-KR')}건`)
      .join(' · ');
    return `<div class="datahub-mil-stats"><span>총 <b>${records.length.toLocaleString('ko-KR')}</b></span>${records.some(r => Object.hasOwn(r, 'synthetic_case')) ? '<span>합성 정답 라벨 비공개 · 재생 중 독립 진단</span>' : `<span>source error <b>${errors.toLocaleString('ko-KR')}</b></span><span>malicious <b>${malicious.toLocaleString('ko-KR')}</b></span><span>injected <b>${injected.toLocaleString('ko-KR')}</b></span>`}</div><div class="datahub-mil-chart-title">메시지 빈도 · 24개 구간 <small>(CSV 기록 분포, 실제 물리 수신 아님)</small></div><svg viewBox="0 0 610 157" role="img" aria-label="시뮬레이션 버스 기록의 구간별 메시지 빈도 히스토그램"><path d="M42 23V132H601" stroke="#7593ad" stroke-width="1" fill="none"/><path d="M42 78H601" stroke="#31465c" stroke-width=".7" stroke-dasharray="3 4"/><text x="38" y="25" fill="#b9c9db" font-size="10" text-anchor="end">${maximum}</text><text x="38" y="135" fill="#b9c9db" font-size="10" text-anchor="end">0</text>${rects}<text x="42" y="149" fill="#a4b7cc" font-size="10">처음</text><text x="601" y="149" fill="#a4b7cc" font-size="10" text-anchor="end">마지막</text></svg><p class="ui-muted datahub-mil-caption">${duration} · ${labels} · error/malicious/injected는 원본 라벨, 독립 검출 결과가 아님</p>`;
  }
  function stageMil(text, name) {
    const records = parseMilCsv(text);
    milStaged = { text, name, count: records.length };
    milAnalyze.disabled = false;
    showMilView(true);
    milStatus.textContent = `${name} · ${records.length.toLocaleString('ko-KR')}개 메시지 · ISOT 원본 읽기 전용`;
    const cols = ['msgId', 'timestamp', 'connType', 'sa', 'da', 'wc', 'error', 'malicious'];
    get('datahub-active-dataset').textContent = 'MIL 미리보기 · ' + name;
    get('datahub-active-dataset').title = name;
    markActiveSource('MIL');
    updateWorkspaceRoutes('MIL');
    get('datahub-route-status').textContent =
      `MIL 통신 CSV 준비 · ${records.length.toLocaleString('ko-KR')}건 · MIL 통신 실습에서 ▶ 재생`;
    get('datahub-source-state').textContent =
      `MIL 버스 기록 · ${name} · 다른 통신 세션과 분리된 읽기 전용 미리보기`;
    get('datahub-summary').innerHTML =
      `<div class="datahub-dataset-line"><b>${escape(name)}</b><strong>MIL1553</strong><span>${records.length.toLocaleString('ko-KR')} messages</span><span>ISOT 형식 CSV · 읽기 전용 · 원본 파일 수정 없음</span></div>`;
    get('datahub-mapping-section').open = false;
    get('datahub-preview').innerHTML =
      `<table class="ui-table"><thead><tr><th>원본 행</th>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${records
        .slice(0, 15)
        .map(
          (r, i) =>
            `<tr><td>${i + 2} · OK</td>${cols.map(c => `<td>${escape(r[c])}</td>`).join('')}</tr>`
        )
        .join('')}</tbody></table>`;
    milChart.innerHTML = milHistogram(records);
    void protocolCharts.showMil(records, name, milChart.innerHTML);
  }
  async function milRead(callback) {
    const token = ++milToken;
    milAnalyze.disabled = true;
    milStatus.textContent = 'MIL 원본 CSV 읽기 중…';
    try {
      const { text, name } = await callback();
      if (token !== milToken) return;
      stageMil(text, name);
    } catch (e) {
      if (token === milToken) {
        milStatus.textContent = 'MIL CSV 실패: ' + e.message;
        milAnalyze.disabled = !milStaged;
      }
    }
  }
  async function milBuiltin() {
    return milRead(async () => {
      const id = milSelect.value;
      if (id === 'SYNTHETIC_DIAGNOSTICS') {
        const { filename, text } = await readDefaultCsv('MIL-STD-1553B');
        return { name: filename, text };
      }
      if (!MIL_DATASETS.some(d => d[0] === id)) throw Error('UNKNOWN_MIL_DATASET');
      const r = await fetch(`./modules/mil1553/datasets/${id}.csv`);
      if (!r.ok) throw Error('HTTP_' + r.status);
      return { name: id + '.csv', text: await r.text() };
    });
  }
  get('datahub-mil-open').onclick = () => {
    // The primary MIL button always selects the educational-error baseline.
    milSelect.value = 'SYNTHETIC_DIAGNOSTICS';
    milStaged = null;
    showMilView(true);
    void milBuiltin();
  };
  milSelect.onchange = () => {
    milStaged = null;
    void milBuiltin();
  };
  get('datahub-mil-file').onchange = ev => {
    const file = ev.target.files?.[0];
    if (!file) return;
    void milRead(async () => {
      if (file.size > 20 * 1024 * 1024) throw Error('20MB 이하 파일만 지원합니다');
      return { name: file.name, text: await file.text() };
    });
  };
  milAnalyze.onclick = () => {
    if (!milStaged) return;
    try {
      if (typeof window.appMil1553LoadDataset !== 'function') throw Error('MIL_ANALYZER_NOT_READY');
      window.appMil1553LoadDataset(milStaged.text, milStaged.name);
      window.switchMainTab('mil1553');
    } catch (e) {
      milStatus.textContent = 'MIL 분석 화면 연결 실패: ' + e.message;
    }
  };
  let selectedFile = null,
    source = '',
    loadToken = 0,
    localArincActive = false;
  let selectedSourceRow = null,
    activeChartMapping = null;
  const protocolCharts = initProtocolCharts({ onSelect: row => chooseSourceRow(row) });
  const workspaceIds = {
    'RS-232': 'datahub-route-rs',
    CAN: 'datahub-route-can',
    'ARINC 429': 'datahub-route-arinc',
    'MIL-STD-1553B': 'datahub-route-mil'
  };
  function markActiveSource(p) {
    const selected = {
      'RS-232': 'datahub-rs-default',
      CAN: 'datahub-can-default',
      ARINC: 'datahub-nasa',
      ARINC429: 'datahub-nasa',
      'ARINC 429': 'datahub-nasa',
      MIL: 'datahub-mil-open',
      'MIL-STD-1553B': 'datahub-mil-open'
    }[p];
    root.querySelectorAll('.datahub-source-buttons button').forEach(b => {
      const active = b.id === selected;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    selectHarness(p);
  }
  // Show the selected data's harness; connecting stays a separate user action (requirement D5).
  function selectHarness(p) {
    const harness = {
      'RS-232': 'RS-232',
      CAN: 'CAN',
      ARINC: 'ARINC 429',
      ARINC429: 'ARINC 429',
      'ARINC 429': 'ARINC 429',
      MIL: 'MIL-STD-1553B',
      'MIL-STD-1553B': 'MIL-STD-1553B',
      FLIGHT: 'RS-232',
      AIS: 'RS-232'
    }[p];
    const select = get('datahub-harness-protocol');
    if (harness && select && select.value !== harness) {
      select.value = harness;
      select.dispatchEvent(new Event('change'));
    }
    return harness;
  }
  function updateWorkspaceRoutes(forced) {
    const enabled = eligibleWorkspaceRoutes(forced || detectedCsvProtocol() || dataset?.profile);
    for (const [p, id] of Object.entries(workspaceIds)) {
      const b = get(id);
      if (b) {
        b.disabled = !enabled[p];
        b.title = enabled[p]
          ? '선택된 데이터의 통신 실습으로 이동'
          : '해당 프로토콜 CSV를 선택하세요';
      }
    }
  }
  for (const [quick, protocol] of [
    ['datahub-rs-default', 'RS-232'],
    ['datahub-can-default', 'CAN']
  ])
    get(quick).onclick = async () => {
      const token = ++loadToken;
      try {
        const { text, filename } = await readDefaultCsv(protocol);
        if (token !== loadToken) return;
        await loadFile(
          new File([text], filename, { type: 'text/csv' }),
          '프로젝트 CSV · ' + fixtureLabel(filename)
        );
      } catch (e) {
        get('datahub-summary').textContent = 'CSV 로드 실패: ' + e.message;
      }
    };
  get('datahub-route-rs').onclick = () => {
    if (detectedCsvProtocol() === 'RS-232') openCsvLab();
    else if (dataset?.profile === 'FLIGHT')
      routeWithFeedback(ROUTES.FLIGHT_UART, d => {
        window.appDiagnosis?.switchToWorkspace?.('RS-232');
        window.appStartFlightUart(d.dataset_id);
        window.switchMainTab('comm');
      });
    else if (dataset?.profile === 'AIS')
      routeWithFeedback(ROUTES.AIS_RS232, d => {
        openAIS(d.text, d.file.name, d.dataset_id);
        window.switchMainTab('radar');
      });
  };
  get('datahub-route-can').onclick = () => {
    if (detectedCsvProtocol() === 'CAN') openCsvLab();
    else if (dataset?.profile === 'FLIGHT')
      routeWithFeedback(ROUTES.DIRECT_DBC_CAN, d => {
        window.appDiagnosis?.switchToWorkspace?.('CAN');
        window.appStartDirectComparison(d.dataset_id);
        window.switchMainTab('can');
      });
  };
  get('datahub-route-arinc').onclick = async () => {
    const local = detectedCsvProtocol() === 'ARINC 429';
    if (dataset?.profile !== 'ARINC429' && !local) return;
    window.switchMainTab('arinc429');
    // The ARINC lab mounts on first open; wait for its loader, then hand over the local rows (or go back to NASA).
    for (let i = 0; i < 50 && typeof window.appArincLoadLocal !== 'function'; i++)
      await new Promise(r => setTimeout(r, 100));
    if (local || localArincActive) {
      try {
        await window.appArincLoadLocal(local ? parseCSV(dataset.adapted.text).records : null, {
          name: dataset.file.name,
          sha: dataset.sha
        });
        localArincActive = local;
        get('datahub-route-status').textContent = local
          ? `ARINC 429 로컬 CSV 연결 · ${dataset.file.name} · ARINC 탭 ② CSV 재생·분석에서 ▶`
          : 'ARINC 429 · NASA 기록으로 복귀';
      } catch (e) {
        get('datahub-route-status').textContent = 'ARINC 로컬 CSV 연결 실패: ' + e.message;
      }
      if (local) return;
    }
    const tab = get('view-arinc429')?.shadowRoot?.getElementById('tabEmulator');
    if (tab) tab.click();
    else
      get('datahub-route-status').textContent =
        'ARINC 실습 탭으로 이동했습니다. 직접 실습을 선택하세요.';
  };
  get('datahub-route-mil').onclick = () => {
    if (detectedCsvProtocol() !== 'MIL-STD-1553B') return get('datahub-mil-analyze').click();
    try {
      window.appMil1553LoadDataset(dataset.adapted.text, dataset.file.name);
      window.switchMainTab('mil1553');
    } catch (e) {
      get('datahub-route-status').textContent = 'MIL 분석 화면 연결 실패: ' + e.message;
    }
  };

  function sourceState() {
    const r = sourceRegistrySnapshot(),
      session = window.appProtocolChartSnapshot?.();
    get('datahub-source-state').textContent =
      '미리보기: ' +
      (dataset?.file?.name ?? '없음') +
      ' · 등록 소스 ' +
      r.registered.length +
      '개 · 실행 세션: ' +
      (session?.session_id ?? '미연결') +
      ' / ' +
      (session?.route ?? '없음') +
      ' · 소스 선택은 실행 세션을 재시작하지 않습니다.';
  }
  const renderLinkedChart = (mapping = activeChartMapping) => {
    if (!dataset || !mapping) return;
    activeChartMapping = mapping;
    get('datahub-chart').innerHTML = numericChartMarkup(
      buildNumericChart(dataset, mapping),
      selectedSourceRow
    );
  };
  const chooseSourceRow = row => {
    if (!dataset || !Number.isInteger(Number(row))) return;
    selectedSourceRow = Number(row);
    get('datahub-preview')
      .querySelectorAll('tr[data-source-row]')
      .forEach(tr => {
        const active = Number(tr.dataset.sourceRow) === selectedSourceRow;
        tr.classList.toggle('datahub-selected-row', active);
        tr.setAttribute('aria-selected', String(active));
      });
    renderLinkedChart();
  };
  // Protocol of the loaded CSV after column recognition (csv-adapter); null = generic table only.
  const detectedCsvProtocol = () => dataset?.adapted?.protocol ?? null;
  function stageProtocol() {
    const protocol = detectedCsvProtocol(),
      text = dataset?.adapted?.text;
    // Stage the SAME read-only source in its protocol replay as soon as Data Hub validates it.
    // This does NOT inspect rows or start playback: cursor stays -1.
    if ((protocol === 'CAN' || protocol === 'RS-232') && text && window.appDiagnosis) {
      try {
        const staged = window.appDiagnosis.ingestDataset(protocol, text, dataset.file.name);
        if (staged.checked !== 0) throw Error('PREPLAY_DIAGNOSIS_NOT_EMPTY');
        get('datahub-route-status').textContent =
          `${protocol} 통신 CSV 준비 · 0 / ${staged.total.toLocaleString('ko-KR')} · ${protocol} 탭에서 ▶ 재생`;
      } catch (error) {
        get('datahub-route-status').textContent =
          `${protocol} CSV 재생 준비 실패: ${error.message}`;
      }
    } else if (protocol)
      get('datahub-route-status').textContent =
        `${protocol} CSV 준비 · '${protocol} · 통신 실습'을 눌러 재생하세요`;
  }
  // Column mapping form: shows what was recognised and lets the user pick columns when it was not.
  function renderMappingForm() {
    const d = dataset,
      a = d.adapted,
      guess = d.detection;
    if (!d.text) return;
    const host = document.createElement('div');
    host.className = 'datahub-colmap';
    const p = a?.protocol ?? guess?.protocol ?? 'CAN',
      opts = () =>
        [
          '<option value="">(없음)</option>',
          ...d.headers.map(x => `<option value="${escape(x)}">${escape(x)}</option>`)
        ].join('');
    const base =
      a?.confidence === 'canonical'
        ? null
        : guessMapping(parseCSV(d.text, { delimiter: 'auto' }), p).mapping;
    host.innerHTML = `<p class="ui-muted">${a ? `자동 인식: <b>${escape(a.protocol)}</b> · ${{ canonical: '프로젝트 표준 열 이름', high: '열 이름 동의어로 인식', user: '사용자가 지정한 매핑' }[a.confidence] ?? '열 이름이 달라 값 형태로 자동 인식'}${a.notes?.length ? ' · ' + a.notes.map(escape).join(' · ') : ''}` : '통신 형식을 자동으로 정하지 못했습니다. 통신과 열을 직접 지정하세요.'}</p>
   <div class="ui-actions"><label>통신 <select id="datahub-map-protocol">${PROTOCOLS.map(x => `<option${x === p ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
   <label>CAN ID 진법 <select id="datahub-map-idbase"><option value="16">16진</option><option value="10">10진</option></select></label>
   <label>시간 단위 <select id="datahub-map-time"><option value="auto">자동</option><option value="s">초</option><option value="ms">ms</option><option value="us">µs</option></select></label></div>
   <div id="datahub-map-fields" class="datahub-map-fields"></div><button type="button" id="datahub-map-apply">이 매핑으로 적용</button> <output id="datahub-map-status" class="ui-muted"></output>`;
    const fields = () => {
      const proto = host.querySelector('#datahub-map-protocol').value,
        m =
          proto === p
            ? (base ?? a?.mapping ?? {})
            : guessMapping(parseCSV(d.text, { delimiter: 'auto' }), proto).mapping;
      host.querySelector('#datahub-map-fields').innerHTML = Object.entries(SCHEMAS[proto])
        .map(
          ([f, s]) =>
            `<label>${f}${s.need ? ' *' : ''} <select data-field="${f}"${Array.isArray(m[f]) ? ' multiple size="3"' : ''}>${opts()}</select></label>`
        )
        .join('');
      for (const sel of host.querySelectorAll('[data-field]')) {
        const v = m[sel.dataset.field];
        for (const o of sel.options)
          o.selected = Array.isArray(v) ? v.includes(o.value) : o.value === (v ?? '');
      }
    };
    fields();
    host.querySelector('#datahub-map-protocol').onchange = fields;
    host.querySelector('#datahub-map-apply').onclick = () => {
      const proto = host.querySelector('#datahub-map-protocol').value,
        mapping = {};
      for (const sel of host.querySelectorAll('[data-field]')) {
        const v = [...sel.selectedOptions].map(o => o.value).filter(Boolean);
        if (v.length) mapping[sel.dataset.field] = sel.multiple || v.length > 1 ? v : v[0];
      }
      try {
        dataset.adapted = {
          ...adaptCsv(d.text, proto, {
            mapping,
            idBase: Number(host.querySelector('#datahub-map-idbase').value),
            timeUnit: host.querySelector('#datahub-map-time').value
          }),
          protocol: proto
        };
        present();
        stageProtocol();
        get('datahub-mapping-section').open = true;
        get('datahub-map-status').textContent = '적용됨 · ' + proto;
      } catch (e) {
        get('datahub-map-status').textContent = e.message;
      }
    };
    get('datahub-mapping').append(host);
  }
  const disableRoutes = () => updateWorkspaceRoutes('NONE');
  async function loadFile(file, origin = source) {
    for (const id of ['datahub-encoding', 'datahub-delimiter']) get(id).disabled = false;
    showMilView(false);
    milStaged = null;
    selectedFile = file;
    source = origin;
    dataset = null;
    registry.clearPreview();
    void protocolCharts.show(null);
    sourceState();
    selectedSourceRow = null;
    activeChartMapping = null;
    disableRoutes();
    get('datahub-preview').replaceChildren();
    get('datahub-active-dataset').textContent = 'READING · ' + file.name;
    get('datahub-active-dataset').title = file.name;
    get('datahub-chart-apply').disabled = true;
    get('datahub-chart-x').disabled = true;
    get('datahub-chart-y').disabled = true;
    get('datahub-summary').textContent = `읽는 중: ${file.name}`;
    get('datahub-route-status').textContent = 'VALIDATING / NO SESSION';
    const token = ++loadToken;
    try {
      const delimiter = get('datahub-delimiter').value;
      const result = await inspectCSVFile(file, {
        encoding: get('datahub-encoding').value,
        delimiter: delimiter === 'tab' ? '\t' : delimiter
      });
      if (token !== loadToken) return;
      if (
        !origin.startsWith('LOCAL FILE') &&
        builtinHashes[file.name] &&
        result.sha !== builtinHashes[file.name]
      )
        throw Error('내장 원본 SHA-256 불일치');
      const detection = detectCsvProtocol(result.text);
      let adapted = null;
      try {
        if (detection) adapted = adaptCsv(result.text, detection.protocol);
      } catch {}
      dataset = {
        file,
        ...result,
        detection,
        adapted,
        integrity:
          !origin.startsWith('LOCAL FILE') && builtinHashes[file.name]
            ? '기록된 내장 원본과 SHA-256 일치'
            : '파일 해시 계산 완료 · 기준 원본 대조 확인 전',
        source: origin,
        registeredAt: new Date().toISOString(),
        lastRoute: null
      };
      registry.register(dataset);
      present();
      // The old Direct DBC comparison is intentionally independent and remains available.
      stageProtocol();
    } catch (err) {
      if (token !== loadToken) return;
      get('datahub-parse-options').open = true;
      dataset = null;
      get('datahub-active-dataset').textContent = 'LOAD FAILED';
      get('datahub-summary').textContent = 'CSV 오류: ' + err.message;
      get('datahub-mapping').textContent =
        '등록 실패 · 인코딩/구분자를 확인하세요. 전용 경로가 차단되었습니다.';
      get('datahub-preview').replaceChildren();
      get('datahub-chart').textContent = 'NO VALID DATASET';
      get('datahub-errors').hidden = true;
      get('datahub-route-status').textContent = 'BLOCKED / NO SESSION';
    }
  }

  function timeRange(d) {
    const time = d.headers.find(h =>
      ['t_s', 'timestamp', 'time', 'tod', 'datetime'].includes(h.toLowerCase())
    );
    if (!time) return '시간 열 없음';
    const values = d.records.filter((r, i) => d.validRows[i] && r[time]?.trim()).map(r => r[time]);
    return values.length
      ? `${time}: ${values[0]} → ${values.at(-1)}${time === 't_s' ? ' s' : ''} (source order)`
      : `${time}: 유효 시간 없음`;
  }
  function present() {
    const d = dataset;
    showMilView(false);
    void protocolCharts.show(d);
    sourceState();
    const nasaNotes = root.querySelector('.datahub-source-notes');
    nasaNotes.hidden = d.profile !== 'ARINC429';
    nasaNotes.style.display = d.profile === 'ARINC429' ? '' : 'none';
    root.querySelector('.datahub-routing').hidden = false;
    get('datahub-active-dataset').textContent =
      (d.source.startsWith('LOCAL FILE') ? '로컬 CSV · ' : '선택된 CSV · ') + d.file.name;
    get('datahub-active-dataset').title = d.file.name;
    markActiveSource(d.profile === 'ARINC429' ? 'ARINC' : detectedCsvProtocol() || d.profile);
    updateWorkspaceRoutes();
    get('datahub-active-dataset').title = d.file.name + ' · ' + d.source;
    get('datahub-summary').innerHTML =
      `<div class="datahub-dataset-line"><b>${escape(d.file.name)}</b><strong>${d.profile}</strong><span>${(d.meta?.rows ?? d.records.length).toLocaleString()} rows · ${d.headers.length}개 열 · ${d.parseErrors.length}개 행/헤더 오류</span><span>${d.encoding === 'cp949' ? 'CP949 / EUC-KR' : 'UTF-8'} · ${delimiterLabel(d.delimiter)}</span></div><div class="ui-muted">${escape(d.source)} · ${escape(d.integrity ?? '서버 원본 SHA-256 일치')} · ${escape(timeRange(d))} · 등록 ${escape(d.registeredAt)}</div><details class="datahub-provenance"><summary>제공기관 ${d.meta ? 'NASA / Data Bus Tools' : '확인 전'} · dataset_id / SHA-256 · ${escape(d.sha.slice(0, 16))}… · 원본 파일 수정 없음</summary><code id="datahub-dataset-id">${escape(d.dataset_id)}</code></details>`;
    if (d.meta)
      get('datahub-summary').innerHTML +=
        '<details class="datahub-nasa-meta"><summary>NASA 출처·장비·ICD·합성·SHA-256 근거</summary>NASA 비행값 → Data Bus Tools 생성 워드 · 실제 항공기 버스 캡처 아님 · 원본 파일 무결성 확인 (SHA-256 일치)<br>CSV ' +
        escape(d.meta.csvHash) +
        ' · ' +
        d.meta.equipmentCount +
        '개 장비 · ICD ' +
        d.meta.icdEntries +
        '개 · 별도 합성 시나리오 ' +
        d.meta.faultScenarioCount.toLocaleString() +
        '개</details>';
    const knownProtocol = Boolean(detectedCsvProtocol());
    const needsMapping =
      (d.profile === 'GENERIC' && !knownProtocol) ||
      (d.profile !== 'GENERIC' && !!d.mappingErrors.length);
    get('datahub-mapping-section').open = !!needsMapping || !!d.parseErrors.length;
    get('datahub-mapping').innerHTML =
      `<div id="datahub-mapping-warning" class="${needsMapping ? 'ui-warn' : d.parseErrors.length ? 'ui-error' : 'ui-status'}">${needsMapping ? '전용 매핑 필요 / Dedicated mapping required · 범용 표·숫자 차트 사용 가능. Flight/AIS 전송은 차단됩니다.' : d.parseErrors.length ? '오류 행 확인 필요 · 모든 전용 전송 차단' : knownProtocol ? '통신 CSV 형식 확인 · 오류 검출은 순차 재생 중 수행합니다.' : '지원 프로파일 검증 완료 · 원하는 경로를 직접 선택하세요.'}</div>${d.mappingErrors.map(e => `<div class="ui-warn">${escape(e.reason)}</div>`).join('')}`;
    renderMappingForm();
    get('datahub-errors').hidden = !d.parseErrors.length;
    get('datahub-error-count').textContent =
      `행 / 헤더 오류 ${d.parseErrors.length}개 · 펼쳐서 확인`;
    get('datahub-error-list').innerHTML =
      d.parseErrors
        .slice(0, 100)
        .map(
          e =>
            `<div class="ui-error" data-error-row="${e.row}">row ${e.row}: ${escape(e.reason)}</div>`
        )
        .join('') +
      (d.parseErrors.length > 100
        ? `<div class="ui-warn">처음 100개 표시 / 총 ${d.parseErrors.length}개</div>`
        : '');
    const previewHeaders = d.headers.filter(h => h !== 'synthetic_case');
    get('datahub-preview').innerHTML =
      `${d.headers.includes('synthetic_case') ? '<div class="ui-muted">삽입 오류의 정답 열(synthetic_case)은 검출 전에 표시하지 않으며, 검사 규칙도 읽지 않습니다.</div>' : ''}<table class="ui-table"><thead><tr><th>원본 행 / 상태</th>${previewHeaders.map(h => `<th>${escape(h)}</th>`).join('')}<th>추가 열</th></tr></thead><tbody>${d.records
        .slice(0, 15)
        .map(
          (r, i) =>
            `<tr tabindex="0" aria-selected="false" data-source-row="${d.rowNumbers[i]}" class="${d.validRows[i] ? '' : 'datahub-invalid-row'}"><td>${d.rowNumbers[i]} · ${d.validRows[i] ? 'OK' : 'ERROR'}</td>${previewHeaders.map(h => `<td>${escape(r[h] ?? '')}</td>`).join('')}<td>${escape(d.cells[i].slice(d.headers.length).join(' | '))}</td></tr>`
        )
        .join('')}</tbody></table>`;
    const columns = numericColumns(d);
    for (const id of ['datahub-chart-x', 'datahub-chart-y']) {
      get(id).innerHTML = columns
        .map(h => `<option value="${escape(h)}">${escape(h)}</option>`)
        .join('');
      get(id).disabled = !columns.length;
    }
    if (columns.length > 1)
      get('datahub-chart-y').value = columns.includes('roll_deg') ? 'roll_deg' : columns[1];
    if (columns.includes('t_s')) get('datahub-chart-x').value = 't_s';
    get('datahub-chart-apply').disabled = !columns.length;
    for (const id of [
      'datahub-chart-x-label',
      'datahub-chart-x-unit',
      'datahub-chart-y-label',
      'datahub-chart-y-unit'
    ])
      get(id).value = '';
    activeChartMapping = columns.length
      ? { x: get('datahub-chart-x').value, y: get('datahub-chart-y').value }
      : null;
    get('datahub-chart').innerHTML = columns.length
      ? numericChartMarkup(
          buildNumericChart(d, {
            x: get('datahub-chart-x').value,
            y: get('datahub-chart-y').value
          }),
          selectedSourceRow
        )
      : '<p class="ui-muted">유효한 숫자 열이 없습니다.</p>';
    get('datahub-chart').dataset.source = 'VALIDATED_CSV_PREVIEW';
    get('datahub-route-status').textContent = detectedCsvProtocol()
      ? `${detectedCsvProtocol()} CSV 준비 · 프로토콜 탭에서 열어 재생하세요`
      : d.errors.length || d.profile === 'GENERIC'
        ? 'BLOCKED · 전용 매핑 / 오류 확인'
        : '등록 완료 · 경로를 선택하기 전에는 전송하지 않음';
  }
  get('datahub-chart-apply').onclick = () => {
    if (!dataset) return;
    const mapping = { x: get('datahub-chart-x').value, y: get('datahub-chart-y').value };
    for (const axis of ['x', 'y']) {
      mapping[axis + 'Label'] = get(`datahub-chart-${axis}-label`).value.trim();
      mapping[axis + 'Unit'] = get(`datahub-chart-${axis}-unit`).value.trim();
    }
    renderLinkedChart(mapping);
  };
  get('datahub-preview').addEventListener('click', ev => {
    const tr = ev.target.closest('tr[data-source-row]');
    if (tr) chooseSourceRow(tr.dataset.sourceRow);
  });
  get('datahub-preview').addEventListener('keydown', ev => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const tr = ev.target.closest('tr[data-source-row]');
    if (!tr) return;
    ev.preventDefault();
    chooseSourceRow(tr.dataset.sourceRow);
  });
  get('datahub-chart').addEventListener('click', ev => {
    const point = ev.target.closest('[data-source-row]');
    if (point && get('datahub-chart').contains(point)) chooseSourceRow(point.dataset.sourceRow);
  });
  get('datahub-file').onchange = e => {
    const f = e.target.files[0];
    if (f) loadFile(f, 'LOCAL FILE · ' + f.name);
  };
  for (const id of ['datahub-encoding', 'datahub-delimiter'])
    get(id).onchange = () => {
      if (selectedFile) loadFile(selectedFile);
    };
  function openCsvLab() {
    const p = detectedCsvProtocol();
    if (!p || !dataset) return;
    window.appDiagnosis.ingestDataset(p, dataset.adapted.text, dataset.file.name);
    window.switchMainTab(p === 'CAN' ? 'can' : 'comm');
  }

  async function nasaReady() {
    if (localArincActive) {
      await window.appArincLoadLocal?.(null);
      localArincActive = false;
    }
    const m = await arincGet('/api/arinc429/meta').catch(() => {
      throw Error('NASA 상태 조회 실패');
    });
    if (!m.ready || !m.csvHashVerified) throw Error('NASA 무결성 확인 전');
    get('datahub-nasa-status').textContent =
      'NASA 원본 무결성 확인 · ' +
      m.rows.toLocaleString() +
      '워드 / ' +
      m.equipmentCount +
      '장비 / 합성 ' +
      m.faultScenarioCount.toLocaleString() +
      '건';
    return m;
  }
  get('datahub-nasa').onclick = async () => {
    milStaged = null;
    showMilView(false);
    const token = ++loadToken;
    dataset = null;
    selectedFile = null;
    registry.clearPreview();
    void protocolCharts.show(null);
    sourceState();
    disableRoutes();
    get('datahub-preview').replaceChildren();
    get('datahub-active-dataset').textContent = 'NASA 원본 미리보기 조회 중';
    try {
      const meta = await nasaReady(),
        page = await arincGet('/api/arinc429/rows?from=0&count=512').catch(() => {
          throw Error('NASA 미리보기 조회 실패');
        });
      if (token !== loadToken) return;
      selectedFile = null;
      selectedSourceRow = null;
      const records = page.rows,
        headers = Object.keys(records[0] ?? {});
      dataset = {
        file: { name: 'NASA_ARINC429_FULL_ICD_ENRICHED.csv' },
        dataset_id: 'nasa:' + meta.csvHash,
        sha: meta.csvHash,
        profile: 'ARINC429',
        text: null,
        meta,
        source: 'NASA / Data Bus Tools · OFFLINE CSV REPLAY',
        registeredAt: new Date().toISOString(),
        encoding: 'utf-8',
        delimiter: ',',
        records,
        headers,
        cells: records.map(r => headers.map(h => r[h])),
        rowNumbers: records.map(r => Number(r.record_index)),
        validRows: records.map(() => true),
        parseErrors: [],
        mappingErrors: [],
        errors: []
      };
      registry.register(dataset);
      present();
      for (const id of ['datahub-encoding', 'datahub-delimiter']) get(id).disabled = true;
      get('datahub-route-status').textContent = 'ARINC 전용 원본 · UART/CAN 자동 변환 없음';
    } catch (e) {
      get('datahub-summary').textContent = 'NASA 로드 실패: ' + e.message;
    }
  };
  // Only the permanent 'ARINC 429 · 통신 실습' route opens the workspace.
  // Do not add context-only emulator/diagnosis buttons after choosing its CSV.

  function routeWithFeedback(kind, action) {
    try {
      const d = requireRoute(dataset, kind);
      registry.activate(d.dataset_id);
      action(d);
      sourceState();
      d.lastRoute = kind;
      get('datahub-route-status').textContent = `SESSION REQUESTED · ${kind} · same dataset_id`;
    } catch (e) {
      get('datahub-summary').textContent = '경로 차단: ' + e.message;
    }
  }
}
