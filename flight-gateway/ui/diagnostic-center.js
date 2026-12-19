// Diagnosis centre: collects detections from every lab, groups them and exports them.
import { DiagnosticRegistry, PROTOCOLS } from './diagnostic-core.js';
import { createCsvReplaySession } from './csv-diagnostics.js';
import { paintCsvWorkspace, readDefaultCsv, fixtureLabel } from './csv-workspace.js';
import { recoveryPanel, rs232RecoveryFor } from './record-inspector.js';
const esc = x =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const csvField = x => '"' + String(x ?? '').replaceAll('"', '""') + '"';
function download(name, text, mime) {
  const a = document.createElement('a'),
    url = URL.createObjectURL(new Blob([text], { type: mime }));
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
const VIEW = { 'RS-232': 'view-comm', CAN: 'view-can', 'MIL-STD-1553B': 'view-mil1553' };
const TABS = [
  ['DETECTED', '수신 검출'],
  ['MISSED', '실험 미검출'],
  ['REFERENCE', '기록·참조'],
  ['NORMAL', '정상만'],
  ['ALL', '전체']
];
// CSV reference metadata is not an inspected CSV row. NOT_VERIFIABLE rows are
// inspected source records and must remain in All, without inflating References.
export function diagnosticRecordTab(row) {
  if (row.type === 'NOT_VERIFIABLE') return 'UNVERIFIED';
  if (row.category === 'EXPERIMENT_UNDETECTED' || row.type === 'INJECTION_NOT_DETECTED')
    return 'MISSED';
  if (row.category === 'REFERENCE') return 'REFERENCE';
  if (row.category === 'NORMAL') return 'NORMAL';
  return 'DETECTED';
}
export function diagnosticRowsForTab(groups, tab) {
  const base = tab === 'REFERENCE' ? groups.references : groups.rows;
  return base.filter(row => tab === 'ALL' || diagnosticRecordTab(row) === tab);
}
export function diagnosticRecordGroups(protocol, source, ledgerRows = []) {
  if (!source) {
    return {
      rows: ledgerRows,
      references: ledgerRows.filter(row => diagnosticRecordTab(row) === 'REFERENCE')
    };
  }
  const rows = [
    ...(source.records || []),
    ...(source.normalRecords || []),
    ...(source.referenceRecords || [])
  ];
  const fileReference = {
    protocol,
    session: source.filename,
    source: 'CSV_OFFLINE_REVIEW',
    time: '—',
    type: 'DATASET_REFERENCE',
    category: 'REFERENCE',
    severity: 'INFO',
    entity: source.filename,
    raw: source.filename,
    evidence: `CSV rows ${source.checked}; parser errors ${source.parseErrors}; no physical-layer measurement`,
    provenance: 'CSV_FILE',
    meta: { filename: source.filename, notVerifiable: source.notVerifiable }
  };
  return { rows, references: [fileReference] };
}
export function initDiagnosticCenter() {
  const ledger = new DiagnosticRegistry(),
    csvByProtocol = new Map(),
    panels = new Map(),
    replays = new Map(),
    archives = new Map();
  // RS-232 and CAN CSVs carry real time stamps (AIS 24 h, flight 40 min): replay follows them, scaled by speed.
  const TIMED = new Set(['RS-232', 'CAN']);
  const state = new Map(
    PROTOCOLS.map(p => [
      p,
      {
        open: false,
        tab: 'DETECTED',
        type: 'ALL',
        search: '',
        limit: 100,
        selected: -1,
        error: '',
        speed: TIMED.has(p) ? 60 : 10, // recorded time ×60, or rows per second
        playing: false,
        frame: 0,
        lastWall: 0,
        paintedAt: 0
      }
    ])
  );
  function sourceOf(p) {
    if (panels.has(p) && !panels.get(p).root.classList.contains('csv-replaying')) return null;
    return replays.get(p)?.snapshot() || csvByProtocol.get(p) || null;
  }
  function summary(p) {
    const source = sourceOf(p),
      base = ledger.summary(p);
    return {
      checked: source?.checked ?? base.checked,
      sourceRows: source?.checked || 0,
      normal: source?.normal || 0,
      detected:
        (source ? [] : ledger.getAll(p)).filter(
          r => !['EXPERIMENT_UNDETECTED', 'REFERENCE', 'NORMAL'].includes(r.category)
        ).length + (source?.records.length || 0),
      missed: (source ? [] : ledger.getAll(p)).filter(r => r.category === 'EXPERIMENT_UNDETECTED')
        .length,
      categories: new Set([
        ...(source ? [] : ledger.getAll(p)).map(r => r.type),
        ...(source?.records || []).map(r => r.type)
      ]).size,
      notVerifiable: source?.notVerifiable || 'No CSV inspected yet.'
    };
  }
  function rowsByTab(p) {
    const source = sourceOf(p);
    return diagnosticRecordGroups(p, source, source ? [] : ledger.getAll(p));
  }
  function allRows(p) {
    return rowsByTab(p).rows;
  }
  function referenceRows(p) {
    return rowsByTab(p).references;
  }
  function tabOf(r) {
    return diagnosticRecordTab(r);
  }
  function visible(p) {
    const s = state.get(p),
      rows = diagnosticRowsForTab(rowsByTab(p), s.tab);
    return rows
      .filter(
        r =>
          (s.type === 'ALL' || r.type === s.type) &&
          (!s.search ||
            [r.type, r.raw, r.entity, r.session, r.source, r.evidence, r.provenance]
              .join(' ')
              .toLowerCase()
              .includes(s.search.toLowerCase()))
      )
      .reverse();
  }
  function exportRows(p, onlyVisible, selected = false) {
    const filtered = visible(p),
      rows = selected
        ? [filtered.find(r => recordKey(r) === state.get(p).selectedKey)].filter(Boolean)
        : onlyVisible
          ? filtered
          : allRows(p),
      fields = [
        'time',
        'protocol',
        'category',
        'session',
        'source',
        'entity',
        'type',
        'severity',
        'raw',
        'evidence',
        'provenance',
        'meta'
      ];
    download(
      `${p.replace(/[^A-Za-z0-9]+/g, '_')}_${onlyVisible ? 'filtered' : 'all'}_diagnosis.csv`,
      '\ufeff' +
        [
          fields.join(','),
          ...rows.map(r =>
            fields.map(f => csvField(f === 'meta' ? JSON.stringify(r.meta || {}) : r[f])).join(',')
          )
        ].join('\r\n'),
      'text/csv;charset=utf-8'
    );
  }
  // Recovery for a detected record: the faults on the same CSV row, read from this replay session.
  function recoveryOf(p, r) {
    const replay = replays.get(p),
      line = Number(r?.meta?.row),
      i = replay?.parsed?.rowNumbers?.indexOf(line) ?? -1;
    if (!replay || r.category === 'NORMAL' || i < 0) return null;
    // meta.row is the CSV line number; the session rows are indexed from the first data line.
    const faults = allRows(p).filter(
      x =>
        x.category !== 'NORMAL' &&
        x.category !== 'REFERENCE' &&
        Number(x.meta?.row) === line &&
        x.meta?.sessionId === r.meta?.sessionId
    );
    return rs232RecoveryFor(replay.rows[i], replay.rows[i - 1], faults, () => render(p));
  }
  function recordKey(r) {
    return JSON.stringify([
      r.meta?.sessionId ?? r.session,
      r.type,
      r.meta?.row,
      r.time,
      r.provenance,
      r.evidence
    ]);
  }
  function render(p) {
    const host = panels.get(p)?.panel;
    if (!host) return;
    const s = state.get(p),
      stats = summary(p),
      source = sourceOf(p),
      rows = visible(p),
      shown = rows.slice(0, s.limit),
      all = allRows(p),
      refs = referenceRows(p),
      kindSource = diagnosticRowsForTab({ rows: all, references: refs }, s.tab),
      kinds = Object.entries(
        kindSource.reduce((a, r) => ((a[r.type] = (a[r.type] || 0) + 1), a), {})
      ).sort((a, b) => b[1] - a[1]);
    if (s.selectedKey) s.selected = shown.findIndex(r => recordKey(r) === s.selectedKey);
    const scrollTop = host.querySelector('.diag-scroll')?.scrollTop || 0;
    host.innerHTML = `<div class="diag-shell" data-protocol="${esc(p)}"><div class="diag-heading"><div><small>01 / FAILURE EVENT MONITOR · ${esc(p)}</small><h2>${esc(p)} 데이터 진단</h2><p>재생 커서가 지나간 데이터만 실제 검사한 결과입니다. 미래 구간은 검사하지 않습니다.</p></div><div class="diag-controls"><details class="diag-export"><summary>CSV 저장 ▾</summary><div><button data-act="export">조회 결과</button><button data-act="export-selected">선택한 기록</button><button data-act="export-all">전체 기록</button></div></details></div></div>
  <div class="diag-replay-note">검사 진행: <b>${stats.sourceRows.toLocaleString('ko-KR')} / ${(replays.get(p)?.rows.length ?? 0).toLocaleString('ko-KR')}</b> 메시지 · 정상 ${stats.normal} + 이상 레코드 ${source?.affected || 0} + 미검증 ${source?.unverified || 0} = ${stats.sourceRows} · 재생 시에만 누적 · 소프트웨어 오프라인 재생 · 미래 오류 비공개</div>
  <div class="diag-tabs">${TABS.map(([v, label]) => {
    const n =
      v === 'DETECTED'
        ? stats.detected
        : v === 'MISSED'
          ? stats.missed
          : v === 'NORMAL'
            ? stats.normal
            : v === 'REFERENCE'
              ? refs.length
              : v === 'ALL'
                ? all.length
                : '';
    return `<button class="${s.tab === v ? 'on' : ''} ${v === 'DETECTED' && stats.detected > 0 ? 'diag-has-detected' : ''}" data-tab="${v}" ${n === 0 && v !== 'ALL' && s.tab !== v ? 'disabled' : ''}>${label} <b>${n}</b></button>`;
  }).join('')}</div>
  <div class="diag-stats"><div>CSV 검사 원본<strong>${stats.sourceRows.toLocaleString('ko-KR')}</strong></div><div class="diag-normal-stat">CSV 필드 정상 (물리층 미검증)<strong>${stats.normal.toLocaleString('ko-KR')}</strong></div><div class="${stats.detected > 0 ? 'diag-detected-stat' : ''}">검출 이벤트 (중복 유형 포함)<strong>${(stats.detected + stats.missed).toLocaleString('ko-KR')}</strong></div><div>검출 종류<strong>${stats.categories}</strong></div></div>
  <div class="diag-toolbar"><label>오류 유형 <select data-type><option value="ALL">전체 유형</option>${kinds.map(([k, n]) => `<option ${k === s.type ? 'selected' : ''} value="${esc(k)}">${esc(k)} (${n})</option>`).join('')}</select></label><label>검색 <input data-search placeholder="오류명 · ID · 원시 데이터" value="${esc(s.search)}"/></label><span>파일: ${esc(source?.filename || '불러오지 않음')}</span></div>
  <div class="diag-chips">${
    kinds
      .filter(([k]) => k !== 'NORMAL')
      .slice(0, 18)
      .map(
        ([k, n]) =>
          `<button class="${s.type === k ? 'on' : ''}" data-kind="${esc(k)}">${esc(k)} <b>${n}</b></button>`
      )
      .join('') || '<span>표시할 유형이 없습니다.</span>'
  }</div>
  <div class="diag-scroll"><table class="diag-table"><thead><tr><th>시각 / 순번</th><th>분류</th><th>장비 · ID</th><th>검출 결과</th><th>원본</th><th>근거</th></tr></thead><tbody>${shown.map((r, i) => `<tr tabindex="0" data-row="${i}" class="${s.selected === i ? 'picked' : ''} diag-row-${tabOf(r).toLowerCase()}"><td>${esc(r.time)}</td><td class="diag-outcome">${esc(tabOf(r))}</td><td>${esc(r.entity)}</td><td class="diag-outcome">${esc(r.type)}</td><td><code>${esc(r.raw)}</code></td><td>${esc(r.provenance)}</td></tr>`).join('') || '<tr><td class="diag-empty" colspan="6">조회 조건에 해당하는 기록이 없습니다. 검증 미실시 항목까지 PASS로 판정한 것은 아닙니다.</td></tr>'}</tbody></table></div>
  ${rows.length > s.limit ? `<button data-act="more" class="diag-more">${s.limit} / ${rows.length}건 표시 · 추가 조회</button>` : ''}
  <div class="diag-detail">${s.selected >= 0 && shown[s.selected] ? `<b>선택 기록 상세</b><div>오류: ${esc(shown[s.selected].type)} · 출처: ${esc(shown[s.selected].session)} · ${esc(shown[s.selected].provenance)}</div><div>근거: ${esc(shown[s.selected].evidence)}</div>${p === 'RS-232' ? recoveryPanel(recoveryOf(p, shown[s.selected])) : ''}<pre>${esc(JSON.stringify(shown[s.selected].meta || {}, null, 2))}</pre>` : '행을 선택하면 검출 근거·원본 CSV 행 번호를 확인할 수 있습니다.'}</div>
  <p class="diag-note">검증 한계: ${esc(stats.notVerifiable)} · CSV 주입 정답(synthetic_case)은 진단 규칙에 사용하지 않습니다. 소프트웨어 검출 ≠ 물리 계측. ${s.error ? `· ${esc(s.error)}` : ''}</p></div>`;
    host.querySelector('.diag-scroll').scrollTop = scrollTop;
    host.querySelectorAll('[data-tab]').forEach(
      b =>
        (b.onclick = () => {
          s.tab = b.dataset.tab;
          s.type = 'ALL';
          s.limit = 100;
          s.selected = -1;
          s.selectedKey = null;
          render(p);
        })
    );
    host.querySelectorAll('[data-kind]').forEach(
      b =>
        (b.onclick = () => {
          s.type = s.type === b.dataset.kind ? 'ALL' : b.dataset.kind;
          s.selected = -1;
          s.selectedKey = null;
          render(p);
        })
    );
    host.querySelector('[data-type]').onchange = e => {
      s.type = e.target.value;
      s.selected = -1;
      s.selectedKey = null;
      render(p);
    };
    host.querySelector('[data-search]').oninput = e => {
      const pos = e.target.selectionStart;
      s.search = e.target.value;
      s.selected = -1;
      s.selectedKey = null;
      render(p);
      const next = host.querySelector('[data-search]');
      next.focus();
      next.setSelectionRange(pos, pos);
    };
    host.querySelectorAll('[data-row]').forEach(tr => {
      const go = () => {
        s.selected = Number(tr.dataset.row);
        s.selectedKey = recordKey(shown[s.selected]);
        render(p);
      };
      tr.onclick = go;
      tr.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      };
    });
    host.querySelectorAll('[data-act]').forEach(
      b =>
        (b.onclick = async () => {
          try {
            if (b.dataset.act === 'more') {
              s.limit += 250;
              render(p);
              return;
            }
            if (b.dataset.act === 'export-selected') {
              exportRows(p, true, true);
              return;
            }
            if (b.dataset.act === 'export') {
              exportRows(p, true);
              return;
            }
            if (b.dataset.act === 'export-all') {
              exportRows(p, false);
              return;
            }
          } catch (err) {
            s.error = err.message;
            render(p);
          }
        })
    );
  }
  function attach(p) {
    const root = document.getElementById(VIEW[p]);
    if (!root || panels.has(p)) return false;
    const target = root.shadowRoot || root;
    if (root.shadowRoot) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = './flight-gateway/ui/diagnostic-center.css';
      target.prepend(link);
    }
    const mil = p === 'MIL-STD-1553B';
    const workspace = target.querySelector(
      mil ? '.mil1553-wrap' : p === 'CAN' ? '.ui-shell' : '.app-container'
    );
    const bar = document.createElement('div');
    bar.className = 'diag-tab-toolbar';
    const label = document.createElement('label');
    label.textContent = '소스 ';
    const select = document.createElement('select');
    select.setAttribute('aria-label', p + ' 데이터 소스');
    select.innerHTML =
      '<option value="workspace">직접 입력 (CSV 없음)</option><option value="synthetic">오류 혼합 CSV (순차 재생)</option><option value="local">로컬 CSV 선택…</option><option value="hub">Data Hub…</option><option value="loaded" disabled>선택한 CSV</option>';
    label.append(select);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv';
    input.hidden = true;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '진단 기록';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', p + ' 진단 기록');
    const modes = document.createElement('nav');
    modes.className = 'app-practice-modes';
    modes.setAttribute('aria-label', p + ' 실습 모드');
    const directMode = document.createElement('button');
    directMode.type = 'button';
    directMode.dataset.practiceMode = 'direct';
    directMode.textContent = '① 직접 실습';
    const csvMode = document.createElement('button');
    csvMode.type = 'button';
    csvMode.dataset.practiceMode = 'csv';
    csvMode.textContent = '② CSV 재생·분석';
    modes.append(directMode, csvMode);
    bar.append(modes, label, input);

    let replay = null;
    if (!mil) {
      replay = document.createElement('div');
      replay.className = 'csv-transport';
      replay.innerHTML = `<button type="button" data-replay="play">▶ 재생</button><button type="button" data-replay="pause">❚❚ 일시정지</button><button type="button" data-replay="step" title="다음 1건">+1</button><button type="button" data-replay="reset">⟲ 처음으로</button><label>${TIMED.has(p) ? '속도' : '읽기 속도'} <select data-replay="speed" aria-label="${esc(p)} 재생 속도">${TIMED.has(p) ? '<option value="1">1× (기록 시간)</option><option value="10">10×</option><option value="60" selected>60×</option><option value="600">600×</option><option value="3600">3600×</option>' : '<option value="2">2건/초</option><option value="10" selected>10건/초</option><option value="40">40건/초</option>'}</select></label><input aria-label="${esc(p)} CSV 재생 커서" type="range" data-replay="seek" min="0" max="0" value="0" disabled><output data-field="counter">0 / 0 · CSV 미연결</output>`;
      const on = (action, cb) =>
        replay
          .querySelector(`[data-replay="${action}"]`)
          .addEventListener(action === 'seek' || action === 'speed' ? 'input' : 'click', cb);
      on('play', () => start(p));
      on('pause', () => stop(p));
      on('step', () => {
        stop(p);
        seek(p, (replays.get(p)?.cursor ?? -1) + 1);
      });
      on('reset', () => {
        stop(p);
        seek(p, -1);
      });
      on('speed', event => {
        state.get(p).speed = Number(event.target.value);
      });
      on('seek', event => {
        const index = Number(event.target.value) - 1;
        stop(p);
        seek(p, index);
      });
      bar.append(replay);
    }
    const source = document.createElement('output');
    source.className = 'csv-source';
    source.textContent = 'CSV 미연결';
    if (mil) bar.append(target.querySelector('.mil1553-replay'));
    bar.append(button, source);
    workspace.prepend(bar);
    // Playback controls occupy their own full-width row, like the ARINC replay.
    // The toolbar remains visible while the in-tab diagnosis panel is open.
    const panel = document.createElement('section');
    panel.className = 'diag-tab-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', p + ' 데이터 진단 기록');
    (mil ? target.getElementById('mil1553CsvShell') : workspace).append(panel);
    panels.set(p, {
      root,
      bar,
      button,
      panel,
      replay,
      select,
      source,
      workspace,
      mil,
      directMode,
      csvMode
    });
    directMode.setAttribute('aria-pressed', 'true');
    csvMode.setAttribute('aria-pressed', 'false');
    if (p === 'RS-232') {
      const watcher = new MutationObserver(() => {
        if (root.classList.contains('active') && root.classList.contains('csv-replaying')) {
          setTimeout(() => {
            if (root.classList.contains('active') && root.classList.contains('csv-replaying'))
              paintReplay(p);
          }, 125);
        }
      });
      watcher.observe(root, { attributes: true, attributeFilter: ['class'] });
    }

    const selectPractice = async mode => {
      const s = state.get(p),
        entry = panels.get(p);
      if (s.open) {
        s.open = false;
        root.classList.remove('protocol-diagnosing');
        workspace.classList.remove('show-diagnosis');
        panel.hidden = true;
        button.textContent = '진단 기록';
        button.setAttribute('aria-expanded', 'false');
      }
      stop(p);
      if (mode === 'direct') setCsvMode(p, false);
      else {
        if (!replays.has(p) && p !== 'MIL-STD-1553B') {
          try {
            const data = await readDefaultCsv(p);
            ingestDataset(p, data.text, data.filename);
          } catch (err) {
            entry.source.textContent = 'CSV 로드 실패: ' + err.message;
            return;
          }
        } else if (p === 'MIL-STD-1553B' && !window.appMil1553Replay?.snapshot()?.filename) {
          try {
            const data = await readDefaultCsv(p);
            window.appMil1553LoadDataset(data.text, data.filename);
          } catch (err) {
            entry.source.textContent = 'CSV 로드 실패: ' + err.message;
            return;
          }
        } else setCsvMode(p, true);
        paintReplay(p);
      }
      updateReplay(p);
    };
    directMode.onclick = () => void selectPractice('direct');
    csvMode.onclick = () => void selectPractice('csv');

    const load = async (text, name) => {
      if (mil) window.appMil1553LoadDataset(text, name);
      else ingestDataset(p, text, name);
    };
    select.onchange = async () => {
      const token = (state.get(p).loadGeneration = (state.get(p).loadGeneration || 0) + 1);
      try {
        if (select.value === 'hub') {
          window.switchMainTab('datahub');
          return;
        }
        if (select.value === 'local') {
          input.click();
          return;
        }
        if (select.value === 'workspace') {
          await selectPractice('direct');
          return;
        }
        if (select.value === 'synthetic') {
          const data = await readDefaultCsv(p);
          if (token !== state.get(p).loadGeneration) return;
          await load(data.text, data.filename);
        }
      } catch (e) {
        source.textContent = e.message;
      }
    };
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const token = (state.get(p).loadGeneration = (state.get(p).loadGeneration || 0) + 1);
      try {
        const text = await file.text();
        if (token === state.get(p).loadGeneration) await load(text, file.name);
      } catch (e) {
        source.textContent = e.message;
      }
      input.value = '';
    };
    button.onclick = () => {
      const s = state.get(p);
      s.open = !s.open;
      root.classList.toggle('protocol-diagnosing', s.open);
      workspace.classList.toggle('show-diagnosis', s.open);
      panel.hidden = !s.open;
      button.textContent = s.open ? '통신 실습으로 돌아가기' : '진단 기록';
      button.setAttribute('aria-expanded', String(s.open));
      if (s.open) render(p);
      else paintReplay(p);
    };
    return true;
  }
  function setCsvMode(p, enabled) {
    const entry = panels.get(p);
    if (!entry) return;
    // Keep the original manual CAN DOM and event listeners intact across CSV
    // visualization (paintCsvWorkspace replaces ui-content.innerHTML).
    if (p === 'CAN' && enabled && !entry.savedCanChildren) {
      const content = document.getElementById('ui-content');
      if (content) entry.savedCanChildren = [...content.childNodes];
    }
    if (enabled && !entry.root.classList.contains('csv-replaying')) {
      if (p === 'RS-232') window.stopAisStream?.();
      if (p !== 'MIL-STD-1553B') {
        window.appFlightUartPause?.();
        window.appGatewayPause?.();
      }
    }
    entry.root.classList.toggle('csv-replaying', enabled);
    entry.workspace.classList.toggle('csv-replaying', enabled);
    entry.select.value = enabled ? 'loaded' : 'workspace';
    entry.bar.classList.toggle('has-csv', enabled);
    if (p === 'RS-232') {
      const log = document.getElementById('terminalLog');
      if (enabled && !entry.savedUart) {
        entry.savedUart = {
          children: [...log.childNodes],
          badge: document.getElementById('commBadge').textContent,
          decoded: document.getElementById('statusDecoded').textContent,
          caption: document.getElementById('app-rx-scope-source').textContent
        };
      }
      if (!enabled && entry.savedUart) {
        log.replaceChildren(...entry.savedUart.children);
        document.getElementById('commBadge').textContent = entry.savedUart.badge;
        document.getElementById('statusDecoded').textContent = entry.savedUart.decoded;
        document.getElementById('app-rx-scope-source').textContent = entry.savedUart.caption;
        entry.savedUart = null;
        window.appRestoreUartScope?.();
      }
    }
    if (!enabled) {
      if (p === 'CAN' && entry.savedCanChildren) {
        document.getElementById('ui-content')?.replaceChildren(...entry.savedCanChildren);
        entry.savedCanChildren = null;
      }
      entry.source.textContent = '직접 입력 (CSV 없음)';
      if (p === 'MIL-STD-1553B') window.appMil1553Replay?.showDirect?.();
      else if (p === 'CAN') window.appRefreshCanObservation?.();
      else {
        // Gateway refresh can clear the manual scope. Redraw after layout settles.
        window.appFlightUartScopeRefresh?.();
        requestAnimationFrame(() => {
          if (!entry.root.classList.contains('csv-replaying')) window.appRestoreUartScope?.();
        });
      }
    } else if (p === 'MIL-STD-1553B') {
      window.appMil1553Replay?.showCsv?.();
    }
    entry.directMode?.setAttribute('aria-pressed', String(!enabled));
    entry.csvMode?.setAttribute('aria-pressed', String(enabled));

    updateReplay(p);
  }
  function paintReplay(p) {
    paintCsvWorkspace(p, replays.get(p));
  }
  function updateReplay(p) {
    const host = panels.get(p)?.replay,
      s = state.get(p);
    const entry = panels.get(p);
    if (!entry) return;
    const stream = entry.root.classList.contains('csv-replaying') ? replays.get(p) : null;
    entry.source.textContent = stream
      ? `${stream.filename} · ${fixtureLabel(stream.filename) ?? '로컬 CSV'} · 오프라인 재생 · 물리층 미검증`
      : '직접 입력 (CSV 없음)';
    if (!host) return;
    const seekbar = host.querySelector('[data-replay="seek"]');
    seekbar.max = String(stream?.rows.length || 0);
    seekbar.value = String((stream?.cursor ?? -1) + 1);
    seekbar.disabled = !stream;
    host.querySelector('[data-field="counter"]').textContent = stream
      ? `${((stream.cursor ?? -1) + 1).toLocaleString('ko-KR')} / ${stream.rows.length.toLocaleString('ko-KR')} · 검출 ${stream.snapshot().records.length} · ${s.playing ? (s.waitSeconds > 2 ? `재생 중 · 다음 기록까지 ${Math.ceil(s.waitSeconds / s.speed)}초 (기록 간격)` : '재생 중') : stream.cursor < 0 ? '재생 대기' : stream.cursor === stream.rows.length - 1 ? '재생 완료' : '일시정지'}`
      : '0 / 0 · CSV 선택 필요';
    const complete = Boolean(stream?.rows.length && stream.cursor === stream.rows.length - 1);
    host.querySelector('[data-replay="play"]').textContent = complete
      ? '↻ 처음부터 재생'
      : '▶ 재생';
    host.querySelector('[data-replay="play"]').disabled =
      !stream || s.playing || !stream.rows.length;
    host.querySelector('[data-replay="pause"]').disabled = !s.playing;
    host.querySelector('[data-replay="step"]').disabled =
      !stream || stream.cursor === stream.rows.length - 1;
    host.querySelector('[data-replay="reset"]').disabled = !stream;
  }
  function stop(p) {
    const s = state.get(p);
    s.playing = false;
    if (s.frame) {
      clearTimeout(s.frame);
      s.frame = 0;
    }
    if (p === 'MIL-STD-1553B') window.appMil1553Replay?.pause();
    updateReplay(p);
    if (s.open) render(p);
  }
  function seek(p, index) {
    const stream = replays.get(p);
    if (!stream) return null;
    const target = Math.max(-1, Math.min(index, stream.rows.length - 1));
    if (p === 'MIL-STD-1553B' && window.appMil1553Replay?.snapshot().cursor !== target) {
      window.appMil1553Replay.seek(target);
      return stream.snapshot();
    }
    const snap = stream.advance(target);
    updateReplay(p);
    paintReplay(p);
    const s = state.get(p),
      entry = panels.get(p),
      now = performance.now();
    if (p === 'MIL-STD-1553B') s.playing = window.appMil1553Replay?.snapshot().playing || false;
    const editing = entry?.panel.contains((entry.root.shadowRoot || document).activeElement);
    if (!s.playing || (!editing && now - s.paintedAt >= 250)) {
      s.paintedAt = now;
      refresh(p);
    }
    window.dispatchEvent(
      new CustomEvent('app-csv-receive', {
        detail: { protocol: p, index: target, checked: snap.checked, sessionId: snap.sessionId }
      })
    );
    return snap;
  }
  function start(p) {
    const stream = replays.get(p),
      s = state.get(p);
    if (!stream || s.playing || !stream.rows.length) return;
    if (stream.cursor >= stream.rows.length - 1) seek(p, -1);
    if (p === 'MIL-STD-1553B') {
      panels.get(p).root.shadowRoot.getElementById('mil1553CsvPlay').click();
      return;
    }
    s.playing = true;
    const time = arrivalTimes(stream),
      timed = TIMED.has(p) && Number.isFinite(time(0));
    let clock = timed ? time(Math.max(0, stream.cursor)) : 0,
      wall = performance.now();
    const next = () => {
      if (!timed) return stream.cursor + 1;
      const now = performance.now();
      clock += ((now - wall) / 1000) * s.speed;
      wall = now;
      let i = stream.cursor;
      while (i + 1 < stream.rows.length && !(time(i + 1) > clock)) i++; // a row without a valid time is taken at once
      s.waitSeconds = i + 1 < stream.rows.length ? time(i + 1) - clock : 0;
      return i;
    };
    const tick = () => {
      s.frame = 0;
      if (!s.playing) return;
      const target = next();
      if (target > stream.cursor) seek(p, target);
      else updateReplay(p);
      if (stream.cursor >= stream.rows.length - 1) {
        stop(p);
        refresh(p);
        return;
      }
      s.frame = setTimeout(tick, timed ? 100 : 1000 / s.speed);
    };
    s.frame = setTimeout(tick, timed ? 100 : 1000 / s.speed);
    updateReplay(p);
  }
  // Rows that share one recorded time stamp arrive one after another across the gap to the next
  // stamp (at most 1 s), as a serial line delivers them, instead of all in the same tick.
  const arrivals = new WeakMap();
  function arrivalTimes(stream) {
    if (!arrivals.has(stream)) {
      const raw = stream.rows.map(r => Number(r.timestamp)),
        out = raw.slice();
      for (let i = 0; i < raw.length;) {
        let j = i;
        while (j + 1 < raw.length && raw[j + 1] === raw[i]) j++;
        const span = Math.min(1, Number.isFinite(raw[j + 1]) ? raw[j + 1] - raw[i] : 1);
        for (let k = i; k <= j; k++) out[k] = raw[i] + (span * (k - i)) / (j - i + 1);
        i = j + 1;
      }
      arrivals.set(stream, out);
    }
    const out = arrivals.get(stream);
    return i => out[i];
  }
  function ingestDataset(p, text, filename) {
    if (!PROTOCOLS.includes(p)) throw Error('UNSUPPORTED_PROTOCOL');
    state.get(p).loadGeneration = (state.get(p).loadGeneration || 0) + 1;
    stop(p);
    const session = createCsvReplaySession(p, text, filename);
    const previous = replays.get(p)?.snapshot();
    if (previous?.checked) archives.set(previous.sessionId, structuredClone(previous));
    replays.set(p, session);
    csvByProtocol.delete(p);
    setCsvMode(p, true);
    const s = state.get(p);
    s.error = '';
    s.selected = -1;
    s.selectedKey = null;
    s.limit = 100;
    s.tab = 'DETECTED';
    s.type = 'ALL';
    updateReplay(p);
    paintReplay(p);
    refresh(p);
    return session.snapshot();
  }
  function refresh(p) {
    if (p) {
      const s = state.get(p);
      if (p === 'MIL-STD-1553B') s.playing = window.appMil1553Replay?.snapshot().playing || false;
      if (s?.open) render(p);
    } else for (const [name, s] of state) if (s.open) render(name);
  }
  const switchToWorkspace = p => {
    if (!panels.has(p)) return;
    stop(p);
    setCsvMode(p, false);
    refresh(p);
  };
  const api = {
    ledger,
    archives,
    paintReplay,
    attach,
    render: () => refresh(),
    refresh,
    ingestDataset,
    sourceOf,
    summary,
    switchToWorkspace,
    seekReplay: seek,
    startReplay: start,
    pauseReplay: stop,
    replayOf: p => replays.get(p) || null,
    recordRS232: p => {
      ledger.recordRS232(p);
      refresh('RS-232');
    },
    ingestUART: p => {
      ledger.ingestUART(p);
      refresh('RS-232');
    },
    ingestCAN: p => {
      ledger.ingestCAN(p);
      refresh('CAN');
    },
    recordMIL: p => {
      const result = ledger.recordMIL(p);
      refresh('MIL-STD-1553B');
      return result;
    },
    ingestMILResult: p => {
      const result = ledger.ingestMILResult(p);
      refresh('MIL-STD-1553B');
      return result;
    },
    archiveSession: id => ledger.archiveSession(id)
  };
  return api;
}
