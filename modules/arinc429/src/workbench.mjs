// ARINC 429 workbench: classifies detections and shows them as a ladder.
import { decode429, getIcd } from './nasa429.mjs';
import { RULES, RULE_VERSION } from './receiver-pipeline.mjs';
import { createEvidenceService } from './evidence-service.mjs';
import { BrowserEvidenceStore } from './browser-evidence-store.mjs';
import { datasetContext } from './static-dataset.mjs';
// History lives in this browser (IndexedDB), the same locally and on GitHub Pages.
let servicePromise;
const evidence = () =>
  (servicePromise ??= datasetContext()
    .then(ctx => {
      let s;
      return createEvidenceService({
        ...ctx,
        store: () =>
          (s ??= BrowserEvidenceStore.open().catch(e => {
            s = null;
            throw e;
          })),
        directory: '이 브라우저 (IndexedDB)'
      });
    })
    .catch(e => {
      servicePromise = null;
      throw e;
    }));
async function download(name, type, lines) {
  const parts = [];
  for await (const l of lines) parts.push(l);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(parts, { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const esc = v =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export const category = e =>
  e.layer && e.layer !== 'WORD_LAYER'
    ? 'LAYER'
    : e.receiver?.symptoms?.length
      ? 'DETECTED'
      : e.kind === 'NORMAL'
        ? 'NORMAL'
        : 'MISSED';
export function ladder(e) {
  const r = e.receiver ?? e.analysis?.received;
  if (!r)
    return '<p>원본 참조값 비교 기록 (수신기 판정과 별도)</p>';
  return (
    '<div class="evidence-ladder"><b>① 관측 · 수신 근거</b><p>' +
    esc(r.word?.hex ?? '워드 없는 누락 시각 사건') +
    ' · ' +
    esc(r.clock?.seconds ?? e.time) +
    ' s / ' +
    esc(r.clock?.timebase ?? 'recording') +
    ' · Label ' +
    esc(r.word?.label ?? e.label) +
    ' · ' +
    esc(r.verdict) +
    '</p><b>② 규칙 · 왜 표시했는가</b>' +
    r.rules
      .filter(x => x.state === 'VIOLATION')
      .map(
        x =>
          '<p title="' +
          esc(x.limits) +
          '">' +
          esc(x.code) +
          ' · ' +
          esc(x.explanation) +
          ' · ' +
          esc(x.source) +
          ' · ' +
          esc(JSON.stringify(x.evidence)) +
          '</p>'
      )
      .join('') +
    (!r.symptoms.length ? '<p>현재 검사에서 증상 없음. 값의 정확성을 증명하지 않음.</p>' : '') +
    '<details><summary>평가 불가·비활성 규칙과 한계</summary>' +
    r.rules
      .filter(x => ['NOT_ASSESSABLE', 'DISABLED'].includes(x.state))
      .map(
        x =>
          '<p>' +
          esc(x.code) +
          ' / ' +
          esc(x.state) +
          ' · ' +
          esc(x.evidence?.reason ?? x.limits) +
          '</p>'
      )
      .join('') +
    '</details><b>③ 실험 정답 · 수신 판정 이후 비교</b><p>' +
    esc(e.evaluation?.outcome ?? '실험 아님') +
    ' · ' +
    esc(e.layer ?? 'WORD_LAYER') +
    ' · ' +
    esc(e.evaluation?.reason ?? '원본 참조 비교는 별도 검증') +
    '</p><p>변경 원본 ' +
    esc(e.original ?? '해당 없음') +
    ' → 수신 ' +
    esc(e.received ?? '해당 없음') +
    ' · 주입 ' +
    esc(e.field ?? e.scenario ?? '없음') +
    '</p><b>④ 의미와 한계</b><p>수치 사용 ' +
    (r.usable ? '가능 (현재 정책)' : '주의/불가') +
    ' · ' +
    esc(r.limits) +
    ' · 물리 I/O 미측정</p></div>'
  );
}
const RULE_NAME = {
  PARITY_ERROR: '패리티 오류',
  UNKNOWN_LABEL: '미등록 Label',
  UNMAPPED_ICD: 'ICD 미대응 SDI',
  SDI_POLICY_MISMATCH: 'SDI 정책 위반',
  SSM_FAILURE_WARNING: 'SSM 고장 경고',
  SSM_NO_COMPUTED_DATA: 'SSM 계산값 없음',
  SSM_FUNCTIONAL_TEST: 'SSM 기능 시험',
  ICD_RANGE_VIOLATION: '범위 초과',
  RATE_OF_CHANGE_ANOMALY: '변화율 이상',
  STALE_OR_MISSING_UPDATE: '갱신 누락',
  DATA_FIELD_OR_FORMAT_INVALID: '데이터 형식 오류'
};
export function mountWorkbench(root, state, onChange) {
  const $ = id => root.getElementById(id),
    host = document.createElement('details');
  host.className = 'policy-controls';
  host.innerHTML =
    '<summary>③ 비교·저장 / 규칙 정책 / 검출 범위</summary><div class="policy-storage"><label title="기본 해제. 정상 전체 저장 안 함. 이상·시험·설정만 로컬에 보관"><input id="persistConsent" type="checkbox"> 로컬 기록 동의 (이상·시험·설정만)</label><button id="historyLoad">저장 이력 열기</button><button id="historyPrev">이전</button><button id="historyNext">다음</button><label><input id="historyArchived" type="checkbox">보관 이력 포함</label><a id="historyCsv" href="#">저장 CSV</a><a id="historyJson" href="#">저장 JSONL</a><a href="./integration/receiver-v3/coverage.json" target="_blank">검출 범위 JSON</a><a href="./integration/receiver-v3/coverage.csv" target="_blank">범위 CSV</a></div><p id="storageStatus" role="status">로컬 저장 해제 · 새로고침 전 현재 세션 CSV 저장 가능</p><div class="policy-rules">' +
    RULES.map(
      r =>
        '<label title="' +
        esc(r.explanation + ' · ' + r.inputs + ' · ' + r.limits) +
        '"><input type="checkbox" data-rule="' +
        r.code +
        '" checked>' +
        r.code +
        (RULE_NAME[r.code] ? ' · ' + RULE_NAME[r.code] : '') +
        '</label>'
    ).join('') +
    '</div><p>수신 규칙: 범위·변화율·주기·SDI는 출처가 있는 정책만 적용합니다. 예제의 범위는 사용자 가정입니다.</p><div id="savedHistory"></div>';
  $('diagDetail').parentElement.before(host);
  let offset = 0,
    limit = 10,
    total = 0,
    pending = 0,
    chain = Promise.resolve();
  const evaluations = new Map(),
    seenReplay = new Set();
  const post = async (path, b) => {
    const { status, data } = await (
      await evidence()
    ).post('/history/' + path, JSON.parse(JSON.stringify({ consent: true, ...b })));
    if (status >= 400) throw Error(data.error);
    return data;
  };
  const config = () => ({
    signals: state.policies.signals ?? {},
    enabled: Object.fromEntries(
      [...root.querySelectorAll('[data-rule]')].map(c => [c.dataset.rule, c.checked])
    )
  });
  const exportQuery = () => ({ includeArchived: $('historyArchived').checked });
  $('historyCsv').onclick = async ev => {
    ev.preventDefault();
    try {
      await download(
        'ARINC429_EVIDENCE.csv',
        'text/csv;charset=utf-8',
        (await evidence()).exportLines(exportQuery(), true)
      );
    } catch (e) {
      $('storageStatus').textContent = '내보내기 실패: ' + e.message;
    }
  };
  $('historyJson').onclick = async ev => {
    ev.preventDefault();
    try {
      await download(
        'ARINC429_EVIDENCE.jsonl',
        'application/x-ndjson',
        (await evidence()).exportLines(exportQuery(), false)
      );
    } catch (e) {
      $('storageStatus').textContent = '내보내기 실패: ' + e.message;
    }
  };
  async function history() {
    try {
      const q = { offset, limit, includeArchived: $('historyArchived').checked },
        svc = await evidence();
      const [a, b] = await Promise.all([svc.history(q), svc.evaluations(q)]);
      total = a.total;
      for (const e of b.events ?? []) evaluations.set(e.event_id, e.evaluation);
      $('storageStatus').textContent =
        '보관 ' +
        a.total +
        '건 · ' +
        (offset + 1) +
        '~' +
        Math.min(offset + limit, total) +
        ' · ' +
        a.directory +
        ' · 경고 ' +
        a.warnings.length +
        (a.warnings.length ? ' ' + JSON.stringify(a.warnings) : '');
      const box = $('savedHistory');
      box.replaceChildren();
      for (const e of a.events) {
        const btn = document.createElement('button');
        btn.title = e.event_id;
        btn.textContent =
          e.event_id.split(':').at(-1).slice(0, 8) +
          ' · 장비 ' +
          e.equipment +
          ' · Label ' +
          e.label +
          ' · ' +
          e.receiver.verdict +
          ' · ' +
          e.receiver.symptoms.join(',');
        btn.onclick = () => {
          $('diagDetail').innerHTML = ladder({
            receiver: e.receiver,
            evaluation: evaluations.get(e.event_id),
            received: e.received_hex,
            time: e.source_seconds
          });
        };
        box.append(btn);
      }
      $('historyPrev').disabled = offset === 0;
      $('historyNext').disabled = offset + limit >= total;
    } catch (e) {
      $('storageStatus').textContent = '저장 이력 조회 실패: ' + e.message;
    }
  }
  function enqueue(fn) {
    pending++;
    $('storageStatus').textContent = '로컬 저장 대기 ' + pending;
    chain = chain
      .then(fn)
      .then(() => {
        $('storageStatus').textContent = '로컬 저장 완료 · 대기 ' + --pending;
      })
      .catch(e => {
        pending--;
        $('storageStatus').textContent =
          '로컬 저장 실패: ' + e.message + ' · 현재 세션 CSV를 내보내세요.';
      });
    return chain;
  }
  const controls = document.createElement('div');
  controls.className = 'policy-storage';
  controls.innerHTML =
    '<b>현재 신호 실험 정책 · USER_ASSUMPTION</b><label>최소<input id="policyMin" type="number" step="any" style="width:70px"></label><label>최대<input id="policyMax" type="number" step="any" style="width:70px"></label><label>초당 변화율<input id="policyRate" type="number" min="0" step="any" style="width:65px"></label><label>주기(s)<input id="policyPeriod" type="number" min="0.001" step="any" style="width:60px"></label><button id="policyApply">현재 신호에 적용</button><button id="policyReset">실험 정책 해제</button><span id="policyStatus">기본: 실험 범위·변화율·주기 없음</span>';
  root.getElementById('storageStatus').after(controls);
  $('policyApply').onclick = () => {
    try {
      const row = state.sourceRow;
      if (!row) throw Error('먼저 +1로 워드를 수신하세요.');
      const w = decode429(row.raw_hex),
        d = getIcd(state.icd, Number(row.bus_index_0based), w.label, w.sdi);
      if (!d) throw Error('ICD 없음');
      const key = [Number(row.bus_index_0based), row.equipment_id, w.label, w.sdi].join('|'),
        base = { source: 'USER_ASSUMPTION', version: crypto.randomUUID(), unit: d.unit },
        p = {};
      const val = id => ($(id).value === '' ? null : Number($(id).value));
      const min = val('policyMin'),
        max = val('policyMax'),
        rate = val('policyRate'),
        period = val('policyPeriod');
      if (min !== null || max !== null) {
        if (min === null || max === null || min > max) throw Error('최소/최대 모두 입력');
        p.range = { ...base, min, max };
      }
      if (rate !== null) {
        if (rate < 0) throw Error('변화율은 0 이상');
        p.rate = { ...base, timebase: 'recording', maxPerSecond: rate };
      }
      if (period !== null) {
        if (period <= 0) throw Error('주기는 양수');
        p.schedule = { ...base, key, timebase: 'recording', periodSeconds: period };
      }
      state.policies = { ...config(), signals: { ...state.policies.signals, [key]: p } };
      $('policyStatus').textContent =
        'USER_ASSUMPTION ' + key + ' · 단위 ' + d.unit + ' · ' + JSON.stringify(p);
      onChange();
      if ($('persistConsent').checked)
        enqueue(() =>
          post('config', {
            session_id: state.sessionId,
            key: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            configuration: state.policies
          })
        );
    } catch (e) {
      $('policyStatus').textContent = e.message;
    }
  };
  $('policyReset').onclick = () => {
    state.policies = { enabled: config().enabled, signals: {} };
    $('policyStatus').textContent = '실험 정책 해제';
    onChange();
    if ($('persistConsent').checked)
      enqueue(() =>
        post('config', {
          session_id: state.sessionId,
          key: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          configuration: state.policies
        })
      );
  };
  $('persistConsent').onchange = () => {
    if ($('persistConsent').checked)
      enqueue(() =>
        post('config', {
          session_id: state.sessionId,
          key: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          configuration: { consent: true, ...config() }
        })
      );
    else $('storageStatus').textContent = '로컬 저장 해제 · 기존 이력 보존';
  };
  for (const c of root.querySelectorAll('[data-rule]'))
    c.onchange = () => {
      state.policies = config();
      onChange();
      if ($('persistConsent').checked)
        enqueue(() =>
          post('config', {
            session_id: state.sessionId,
            key: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            configuration: config()
          })
        );
    };
  $('historyLoad').onclick = () => {
    offset = 0;
    void history();
  };
  $('historyPrev').onclick = () => {
    offset = Math.max(0, offset - limit);
    void history();
  };
  $('historyNext').onclick = () => {
    offset += limit;
    void history();
  };
  $('historyArchived').onchange = () => {
    offset = 0;
    void history();
  };
  return {
    config,
    history,
    async archive() {
      await chain;
      if ($('persistConsent').checked) await post('archive', { confirm: 'ARCHIVE' });
      else {
        const r = await (await evidence()).history({ limit: 1 });
        if (r.total) throw Error('저장 이력은 로컬 기록 동의 후 보관 처리하세요.');
      }
    },
    persist(e, row) {
      if (!$('persistConsent').checked) return;
      if (!e.receiver) return;
      if (e.replay) {
        const fingerprint = JSON.stringify([
          e.record,
          e.scenario,
          e.received,
          e.receiver.symptoms,
          e.policies ?? state.policies
        ]);
        if (seenReplay.has(fingerprint)) return;
        seenReplay.add(fingerprint);
      }
      const payload = {
        session_id: state.sessionId,
        key: e.eventKey ?? (e.eventKey = crypto.randomUUID()),
        timestamp: e.injected_at ?? (e.injected_at = new Date().toISOString()),
        epoch: String(state.generation),
        record: Number(row.record_index),
        rawHex: e.receiver.word?.hex,
        arrivalInput: e.receiver.arrivalInput,
        previousEvidence: e.receiver.previousEvidence,
        policies: e.policies ?? state.policies ?? {},
        evaluation: e.evaluation?.truth ? { ...e.evaluation.truth } : undefined
      };
      return enqueue(async () => {
        const x = await post('events', payload);
        if (x.receiver.verdict !== e.receiver.verdict)
          throw Error('서버/화면 수신 판정 불일치 · 저장 판정 확인 필요');
      });
    },
    flush: () => chain
  };
}
