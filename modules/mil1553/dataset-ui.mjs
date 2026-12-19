// MIL-STD-1553B CSV replay screen: dataset choice, playback and evidence panel.
import { createReplayProjection, classifyDatasetHash } from './replay-projection.mjs';
import { paintReplayEvidence, markSelectedWord } from './replay-view.mjs';
import { parseCsv, analyzeRecord, formatWord } from './dataset-core.mjs';
import { decodeCommand, decodeStatus } from './core.mjs';

// Read-only, message-level playback. No live bus/voltage/word-parity measurements.
export function mount1553DatasetViewer(root) {
  const get = id => root.getElementById(id);
  const list = get('mil1553CsvList'),
    detail = get('mil1553CsvDetail'),
    status = get('mil1553CsvStatus'),
    next = get('mil1553CsvNext'),
    prev = get('mil1553CsvPrev');
  const shell = get('mil1553CsvShell'),
    directEls = ['mil1553DirectToolbar', 'mil1553DirectSummary', 'mil1553DirectMain'].map(get);
  const goHub = get('mil1553CsvGoHub');
  const play = get('mil1553CsvPlay'),
    pauseBtn = get('mil1553CsvPause'),
    step = get('mil1553CsvStep'),
    reset = get('mil1553CsvReset'),
    speed = get('mil1553CsvSpeed'),
    seek = get('mil1553CsvSeek'),
    position = get('mil1553CsvPosition');
  if (
    [
      list,
      detail,
      status,
      next,
      prev,
      shell,
      goHub,
      play,
      pauseBtn,
      step,
      reset,
      speed,
      seek,
      position,
      ...directEls
    ].some(x => !x)
  )
    throw Error('MIL_CSV_UI_MISSING');
  let rows = [],
    times = [],
    cursor = -1,
    filename = '',
    playing = false,
    frameId = 0;
  let inspectedIndex = null; // read-only selected history row, independent of committed replay cursor
  let generation = 0,
    family = 'LOCAL_UNVERIFIED',
    sourceSha = null;
  const projection = createReplayProjection({
    analysis: i => analyzed(i),
    context: () => {
      const snap = window.appDiagnosis?.sourceOf('MIL-STD-1553B');
      return {
        cursor,
        checked: snap?.checked ?? 0,
        sessionId: snap?.sessionId ?? '',
        generation,
        filename,
        family,
        sha: sourceSha
      };
    },
    diagnostics: () => window.appDiagnosis?.sourceOf('MIL-STD-1553B')?.records ?? []
  });
  const analysis = new Map();
  let lastPaint = 0;
  const analyzed = i => {
    if (!analysis.has(i)) analysis.set(i, analyzeRecord(rows[i]));
    return analysis.get(i);
  };
  const elm = (parent, tag, txt, cls) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (txt !== undefined) node.textContent = String(txt);
    parent.append(node);
    return node;
  };
  const displayValue = x => (x === '' || x === undefined || x === null ? 'N/A' : String(x));
  const uint16 = v => Number.isInteger(v) && v >= 0 && v <= 65535;
  const int16 = v => v.toString(2).padStart(16, '0');
  const formatElapsed = s =>
    Number.isFinite(s) ? `${s.toFixed(s < 10 ? 3 : 1)} s` : '시간 정보 없음';
  const currentElapsed = () => (times.length && cursor >= 0 ? times[cursor] - times[0] : 0);
  const totalElapsed = () => (times.length ? times[times.length - 1] - times[0] : 0);
  function svgNode(tag, attrs = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  }
  function displayWave(host, word, changedMask = 0) {
    const svg = svgNode('svg', {
      viewBox: '0 0 640 104',
      role: 'img',
      'aria-label': '교육용 Manchester II 이상화 신호, 정보 비트 16개만, 물리 버스 측정 아님'
    });
    const bits = int16(word),
      left = 49,
      stepX = 36,
      mid = 65,
      high = 46,
      low = 84;
    svg.append(
      svgNode('line', {
        x1: left,
        y1: mid,
        x2: left + stepX * 16,
        y2: mid,
        stroke: '#49667c',
        'stroke-dasharray': '4 5'
      })
    );
    {
      const text = svgNode('text', { x: 3, y: 48, fill: '#a8cada', 'font-size': 11 });
      text.textContent = '(+)';
      svg.append(text);
    }
    {
      const text = svgNode('text', { x: 3, y: 88, fill: '#a8cada', 'font-size': 11 });
      text.textContent = '(-)';
      svg.append(text);
    }
    let d = '';
    let previous = null;
    for (let i = 0; i < 16; i++) {
      const bit = Number(bits[i]),
        x = left + i * stepX,
        first = bit ? high : low,
        second = bit ? low : high;
      if ((changedMask >>> (15 - i)) & 1)
        svg.append(
          svgNode('rect', {
            x,
            y: 7,
            width: stepX,
            height: 80,
            fill: '#af823a',
            'fill-opacity': '.27',
            rx: 2
          })
        );
      if (previous !== null) d += ` L ${x} ${first}`;
      else d = `M ${x} ${first}`;
      d += ` L ${x + stepX / 2} ${first} L ${x + stepX / 2} ${second} L ${x + stepX} ${second}`;
      previous = second;
      {
        const text = svgNode('text', {
          x: x + stepX / 2,
          y: 26,
          fill: '#d1f1df',
          'font-size': 12,
          'text-anchor': 'middle'
        });
        text.textContent = String(bit);
        svg.append(text);
      }
      if (i === 0 || i === 15 || i === 7) {
        const text = svgNode('text', {
          x: x + stepX / 2,
          y: 12,
          fill: '#92b5c9',
          'font-size': 9,
          'text-anchor': 'middle'
        });
        text.textContent = String(15 - i);
        svg.append(text);
      }
    }
    svg.append(
      svgNode('path', {
        d,
        fill: 'none',
        stroke: '#79d8c8',
        'stroke-width': 2.7,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
        class: 'mil1553-wave-trace'
      })
    );
    const head = svgNode('g', { class: 'mil1553-wave-playhead' });
    head.append(
      svgNode('line', {
        x1: left,
        y1: 9,
        x2: left,
        y2: 89,
        stroke: '#d9b35f',
        'stroke-width': 2,
        'stroke-dasharray': '3 2'
      })
    );
    svg.append(head);
    {
      const text = svgNode('text', {
        x: 630,
        y: 100,
        'text-anchor': 'end',
        fill: '#9cbdd0',
        'font-size': 9
      });
      text.textContent = '16 정보 비트 · 1 Mb/s · 16 µs';
      svg.append(text);
    }
    host.append(svg);
  }
  function makeChoices(x) {
    const choices = [];
    x.commandWords.forEach((value, i) => {
      if (uint16(value))
        choices.push({
          key: 'command' + i,
          kind: 'COMMAND',
          value,
          label: `COMMAND ${i + 1} (재구성)`,
          origin: '추정'
        });
    });
    x.data.forEach((item, i) => {
      if (uint16(item.value))
        choices.push({
          key: 'dw' + item.i,
          kind: 'DATA',
          value: item.value,
          label: `DATA ${item.i + 1} (CSV 원본)`,
          origin: '원본'
        });
    });
    if (uint16(x.txStatus))
      choices.push({
        key: 'txSts',
        kind: 'STATUS',
        value: x.txStatus,
        label: '송신 RT STATUS (원본)',
        origin: '원본'
      });
    if (uint16(x.rxStatus))
      choices.push({
        key: 'rxSts',
        kind: 'STATUS',
        value: x.rxStatus,
        label: '수신 RT STATUS (원본)',
        origin: '원본'
      });
    return choices;
  }
  function renderRecord(index) {
    detail.dataset.index = String(index);
    if (index < 0) {
      detail.replaceChildren();
      elm(detail, 'p', '아직 수신한 메시지가 없습니다. 재생 또는 1메시지를 눌러 주세요.');
      return;
    }
    const committed = projection.read(index);
    if (!committed || committed.index !== index) {
      detail.dataset.index = '-1';
      detail.replaceChildren();
      elm(detail, 'p', 'UNKNOWN · 메시지와 진단 snapshot 확정 대기');
      return;
    }
    const x = analyzed(index),
      choices = makeChoices(x);
    if (!detail.querySelector('[data-mil-title]')) {
      detail.innerHTML = `<h3 data-mil-title></h3><div class="mil1553-csv-inline-meta" data-mil-meta></div><section data-mil-topology class="mil-topology" aria-label="MIL 논리 topology"></section><div class="mil-inspection"><aside class="mil-sequence-panel"><div data-mil-sequence></div><div data-mil-evidence></div></aside><section class="mil-selected"><div class="mil1553-csv-wordrow"><label>선택 워드 <select aria-label="파형으로 볼 16비트 워드"></select></label></div><div class="mil1553-csv-binary" data-evidence="DERIVED"></div><div class="mil1553-csv-binary-note"></div><div class="mil1553-csv-wavebox"></div><details class="mil-word-summary"><summary>RECORDED / DERIVED 원본 워드·timing 보기</summary><div class="mil1553-csv-fields">${['COMMAND · DERIVED 재구성', 'DATA · RECORDED', 'TX STATUS · RECORDED', 'RX STATUS · RECORDED'].map(title => `<div><small>${title}</small><code></code><em></em></div>`).join('')}</div><div class="mil1553-csv-timing" data-mil-time></div></details><details class="mil1553-csv-more"><summary>RECORDED 원본 필드 / UNKNOWN 검증 한계</summary><p data-mil-warning></p><pre data-mil-raw></pre></details></section></div>`;
    }
    const put = (selector, text) => {
      detail.querySelector(selector).textContent = text;
    };
    put(
      '[data-mil-title]',
      `메시지 #${x.id} · ${x.conn} · ${x.mode ? 'Mode Code ' + (x.code ?? '?') : 'DATA 메시지'} · DETECTED ${committed?.diagnostics.length ?? 0}`
    );
    put(
      '[data-mil-meta]',
      `RECORDED · row ${index + 2} · timestamp ${displayValue(x.raw.timestamp)} s · 채널 ${displayValue(x.raw.channel)} · ${family} · 물리 버스 미검증`
    );
    const values = [x.commandWords, x.data.map(w => w.value), [x.txStatus], [x.rxStatus]];
    detail.querySelectorAll('.mil1553-csv-fields>div').forEach((card, i) => {
      const v = values[i].filter(uint16);
      card.querySelector('code').textContent = v.length
        ? v.slice(0, 2).map(int16).join(' · ')
        : '—';
      card.querySelector('em').textContent = v.map(formatWord).join(' · ') || '값 없음';
    });
    put(
      '[data-mil-time]',
      ['txRsp', 'rxRsp', 'gap', 'msgTime']
        .map(
          k => `${k} ${displayValue(x.raw[k])} [RECORDED raw; 단위 UNKNOWN · PDF µs/web ms 충돌]`
        )
        .join(' · ')
    );
    put(
      '[data-mil-warning]',
      x.warning +
        ' · 단위: 공식 문서 µs/ms 충돌로 UNKNOWN. 실제 subsystem identity UNKNOWN. SHA ' +
        (sourceSha ?? '계산 중') +
        ' · COMMAND는 CSV 필드로 재구성한 추정. SYNC·단어별 parity·전압 파형은 캡처되지 않았습니다.'
    );
    put(
      '[data-mil-raw]',
      Object.entries(x.raw)
        .filter(([key]) => key !== 'synthetic_case')
        .map(([key, value]) => `${key}: ${value}`)
        .join('\n')
    );
    const choose = detail.querySelector('select'),
      priorLabel = choose.selectedOptions[0]?.textContent;
    const labels = choices.map(c => c.label).join('|');
    if (choose.dataset.labels !== labels) {
      choose.replaceChildren();
      choices.forEach((entry, i) => {
        const option = elm(choose, 'option', entry.label);
        option.value = String(i);
      });
      choose.dataset.labels = labels;
    }
    let preferred = choices.findIndex(c => c.label === priorLabel);
    if (preferred < 0) preferred = choices.findIndex(c => c.kind === 'DATA');
    choose.value = String(Math.max(0, preferred));
    const showWord = () => {
      const selected = choices[Number(choose.value)],
        wave = detail.querySelector('.mil1553-csv-wavebox');
      if (!selected) {
        put('.mil1553-csv-binary', 'UNKNOWN · 워드 없음');
        put(
          '.mil1553-csv-binary-note',
          '원본 COMMAND/SYNC/패리티/물리 장치 응답은 추정하지 않습니다.'
        );
        wave.replaceChildren();
        return;
      }
      const { kind, value, origin } = selected,
        bits = int16(value);
      put('.mil1553-csv-binary', bits.match(/.{4}/g).join(' '));
      const previous =
        index > 0
          ? makeChoices(analyzed(index - 1)).find(
              c => c.kind === kind && c.label === selected.label
            )
          : null;
      const mask = previous ? previous.value ^ value : 0;
      const selectedProjection = committed?.words.find(w => w.key === selected.key);
      if (selectedProjection) markSelectedWord(detail, selectedProjection.key, committed);
      let meaning = `${kind} · ${kind === 'COMMAND' ? 'DERIVED 재구성' : 'RECORDED'} · ${formatWord(value)} · 이전 동일 워드와 ${mask.toString(2).replaceAll('0', '').length}비트 변경 (DERIVED 비교)`;
      if (kind === 'COMMAND') {
        const d = decodeCommand(value);
        meaning += ` · DERIVED 해석: RT ${d.rt} · T/R ${d.tr} (${d.mode ? 'Mode 형식 · 명령 발신 BC 역할' : d.tr ? 'RT 송신' : 'RT 수신'}) · SA ${d.sa} · ${d.mode ? 'Mode Code ' + d.modeCode : 'WC ' + d.count + ' (워드 수)'}`;
      }
      if (kind === 'STATUS') {
        const d = decodeStatus(value);
        const names = {
          messageError: 'Message Error',
          instrumentation: 'Instrumentation',
          serviceRequest: 'Service Request',
          broadcastReceived: 'Broadcast Received',
          busy: 'Busy',
          subsystemFlag: 'Subsystem Flag',
          dynamicBusControl: 'Dynamic Bus Control',
          terminalFlag: 'Terminal Flag'
        };
        const active = Object.entries(d.flags)
          .filter(([, on]) => on)
          .map(([key]) => names[key] + '=1');
        meaning += ` · DERIVED 해석: RT ${d.rt} · 예약 ${d.reserved} · ${active.length ? active.join(', ') : '활성 상태 플래그 없음'}`;
      }
      if (kind === 'DATA') meaning += ' · 물리량 의미 UNKNOWN (ICD 없음)';
      put('.mil1553-csv-binary-note', meaning);
      // Build waveform once, then update only bit labels, highlights and the trace.
      if (!wave.querySelector('svg')) {
        displayWave(wave, value, mask);
        elm(wave, 'small', '교육용 Manchester II · 원본 SYNC/패리티/전압 없음');
      }
      const svg = wave.querySelector('svg');
      const bitTexts = [...svg.querySelectorAll('text')].filter(t => t.getAttribute('y') === '26');
      bitTexts.forEach((t, i) => {
        t.textContent = bits[i];
        t.setAttribute('fill', (mask >>> (15 - i)) & 1 ? '#ffc578' : '#d1f1df');
      });
      let d = '';
      for (let i = 0; i < 16; i++) {
        const x = 49 + i * 36,
          a = bits[i] === '1' ? 46 : 84,
          b = bits[i] === '1' ? 84 : 46;
        d += (i ? ' L' : 'M') + ` ${x} ${a} L ${x + 18} ${a} L ${x + 18} ${b} L ${x + 36} ${b}`;
      }
      svg.querySelector('.mil1553-wave-trace').setAttribute('d', d);
      svg.querySelectorAll('rect').forEach(r => r.remove());
      wave.classList.remove('is-playing');
    };
    if (committed)
      paintReplayEvidence(detail, committed, {
        playing,
        chooseWord: key => {
          const w = committed.words.find(w => w.key === key);
          if (!w) return;
          const entry = choices.find(c => c.key === key);
          if (entry) {
            choose.value = String(choices.indexOf(entry));
            showWord();
          }
        },
        openDiagnostic: event => {
          stopPlayback();
          root.querySelector('.diag-tab-toolbar>button')?.click();
          root.querySelector('[data-tab="DETECTED"]')?.click();
          const type = root.querySelector('[data-type]');
          if (type) {
            type.value = event.type;
            type.dispatchEvent(new Event('change', { bubbles: true }));
          }
          const search = root.querySelector('[data-search]');
          if (search) {
            search.value = event.raw;
            search.dispatchEvent(new Event('input', { bubbles: true }));
          }
          root.querySelector('.diag-table tbody tr[data-row]')?.click();
        }
      });
    choose.onchange = showWord;
    showWord();
  }
  function updateTime() {
    position.textContent = rows.length
      ? `${(cursor + 1).toLocaleString('ko-KR')} / ${rows.length.toLocaleString('ko-KR')} · CSV 경과 ${formatElapsed(currentElapsed())} / ${formatElapsed(totalElapsed())}`
      : '0 / 0';
    seek.value = String(cursor + 1);
  }
  // A received-message window: never show unplayed future messages, even while paused.
  // The UI updates each individual message; a replay step has one scanner step.
  function renderList() {
    const start = Math.max(0, cursor - 29),
      end = cursor + 1;
    for (const b of list.querySelectorAll('button'))
      if (Number(b.dataset.index) < start || Number(b.dataset.index) >= end) b.remove();
    for (let i = start; i < end; i++) {
      let button = list.querySelector(`[data-index="${i}"]`);
      if (!button) {
        const x = rows[i];
        button = elm(
          list,
          'button',
          `#${x.msgId} · ${x.connType} · ${x.modeCode === 'true' ? 'MODE ' + x.modeCodeVal : 'WC ' + x.wc}`
        );
        button.type = 'button';
        button.dataset.index = String(i);
        button.onclick = () => {
          stopPlayback();
          inspectedIndex = i;
          renderList();
          renderRecord(i);
          setStatus();
        };
        list.insertBefore(
          button,
          [...list.children].find(b => Number(b.dataset.index) > i) || null
        );
      }
      button.setAttribute('aria-pressed', String(i === (inspectedIndex ?? cursor)));
    }
    const selected = list.querySelector('[aria-pressed="true"]');
    if (selected) {
      const a = selected.getBoundingClientRect(),
        b = list.getBoundingClientRect();
      if (a.bottom > b.bottom) list.scrollTop += a.bottom - b.bottom + 3;
      else if (a.top < b.top) list.scrollTop += a.top - b.top - 3;
    }
    next.disabled = cursor >= rows.length - 1;
    prev.disabled = cursor < 1;
  }
  function setStatus() {
    status.textContent = rows.length
      ? `${filename} · ${rows.length.toLocaleString('ko-KR')}건 · 수신 완료 ${cursor + 1}건 · ${inspectedIndex === null ? '현재 재생 기록' : '조회 메시지 #' + (inspectedIndex + 1) + ' (재생 커서 유지)'} · ${playing ? '메시지별 재생 중' : '일시정지/선택'} · 원본 읽기 전용 · 시각화 확대`
      : 'Data Hub에서 MIL 데이터를 선택하세요.';
    play.disabled = !rows.length || playing;
    pauseBtn.disabled = !playing;
    step.disabled = !rows.length;
    reset.disabled = !rows.length;
    seek.disabled = !rows.length;
    play.setAttribute('aria-pressed', String(playing));
    updateTime();
  }
  function jump(index, { live = false } = {}) {
    if (!rows.length) return;
    inspectedIndex = null;
    cursor = Math.max(-1, Math.min(rows.length - 1, index));
    window.appDiagnosis?.seekReplay('MIL-STD-1553B', cursor);
    const now = performance.now();
    if (!live || Number(speed.value) <= 10 || now - lastPaint >= 100 || cursor === rows.length - 1) {
      renderList();
      renderRecord(cursor);
      lastPaint = now;
    }
    setStatus();
  }
  function stopPlayback() {
    if (frameId) clearTimeout(frameId);
    frameId = 0;
    playing = false;
    detail.querySelector('.mil1553-csv-wavebox')?.classList.remove('is-playing');
    detail.querySelector('[data-mil-topology]')?.classList.remove('is-playing', 'mil-arrival');
    setStatus();
    window.appDiagnosis?.refresh('MIL-STD-1553B');
  }
  function tick() {
    frameId = 0;
    if (!playing || !rows.length) return;
    jump(cursor + 1, { live: true });
    if (cursor >= rows.length - 1) {
      stopPlayback();
      return;
    }
    frameId = setTimeout(tick, Math.max(25, 1000 / Number(speed.value)));
  }
  play.onclick = () => {
    if (!rows.length) return;
    if (cursor >= rows.length - 1) jump(-1);
    playing = true;
    setStatus();
    frameId = setTimeout(tick, 1000 / Number(speed.value));
  };
  pauseBtn.onclick = () => {
    stopPlayback();
    renderList();
    renderRecord(cursor);
  };
  step.onclick = () => {
    stopPlayback();
    jump(cursor + 1);
  };
  reset.onclick = () => {
    stopPlayback();
    jump(-1);
  };
  seek.oninput = () => {
    const index = Number(seek.value) - 1;
    stopPlayback();
    jump(index);
  };
  speed.onchange = () => {
    if (playing) {
      clearTimeout(frameId);
      frameId = setTimeout(tick, Math.max(25, 1000 / Number(speed.value)));
    }
  };
  prev.onclick = () => {
    stopPlayback();
    jump(cursor - 1);
  };
  next.onclick = () => {
    stopPlayback();
    jump(cursor + 1);
  };
  const openHub = () => {
    stopPlayback();
    window.switchMainTab('datahub');
    document.getElementById('datahub-mil-open')?.click();
  };
  goHub.onclick = openHub;
  function setView(mode) {
    const isCsv = mode === 'csv';
    if (!isCsv && playing) stopPlayback();
    for (const el of directEls) {
      el.hidden = isCsv;
      el.style.display = isCsv ? 'none' : '';
    }
    shell.hidden = !isCsv;
    shell.style.display = isCsv ? 'flex' : 'none';
  }
  window.appMil1553LoadDataset = (text, name) => {
    stopPlayback();
    const parsed = parseCsv(text);
    const parsedTimes = parsed.map((r, i) => Number(r.timestamp));
    if (
      parsedTimes.some(n => !Number.isFinite(n)) ||
      parsedTimes.some((n, i) => i > 0 && n < parsedTimes[i - 1])
    )
      throw Error('MIL_REPLAY_TIMESTAMP_INVALID_OR_UNSORTED');
    window.appDiagnosis?.ingestDataset('MIL-STD-1553B', text, name);
    analysis.clear();
    rows = parsed;
    times = parsedTimes;
    cursor = -1;
    inspectedIndex = null;
    filename = name;
    generation++;
    family = 'LOCAL_UNVERIFIED';
    sourceSha = null;
    const ownGeneration = generation;
    void crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(text))
      .then(buffer => {
        if (generation !== ownGeneration) return;
        sourceSha = Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join(
          ''
        );
        family = classifyDatasetHash(sourceSha);
        if (cursor >= 0) renderRecord(cursor);
      })
      .catch(() => {});
    seek.max = String(rows.length);
    setView('csv');
    jump(-1);
    return rows.length;
  };
  window.appMil1553Replay = {
    step: () => step.click(),
    pause: () => pauseBtn.click(),
    seek: index => {
      stopPlayback();
      jump(index);
    },
    showDirect: () => setView('direct'),
    showCsv: () => setView('csv'),
    projection: () => projection.read(),
    snapshot: () => ({ cursor, playing, filename, visualIndex: Number(detail.dataset.index) })
  };
  setView('direct');
  setStatus();
}
