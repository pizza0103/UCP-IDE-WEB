/**
 * Harness gate: protocol actions run only while that protocol's virtual harness is connected.
 * Does NOT modify protocol decoders, fixture bytes, replay clock, diagnosis rules,
 * MIL visualization or ARINC workspace internals.
 * Browser UX acceptance on the user's current installation remains required.
 */
import {
  PROTOCOLS,
  KOREAN_HARNESS_PROMPT,
  normalizeProtocol,
  classifyDiagnosticCategory
} from './harness-gate-core.mjs';

const $ = id => document.getElementById(id);
const FLAG = 'harness-gate';
if (!window.__ucpHarnessGate) {
  window.__ucpHarnessGate = true;
  const state = Object.fromEntries(PROTOCOLS.map(p => [p, false])); // A reload starts with every harness disconnected.
  const active = { harnessSelect: null, lastWarning: null };
  let diagnosisTimer = 0;

  function style() {
    if ($('harness-gate-css')) return;
    const link = document.createElement('link');
    link.id = 'harness-gate-css';
    link.rel = 'stylesheet';
    link.href = new URL('./harness-gate.css', import.meta.url).href;
    document.head.append(link);
  }
  function textOf(el) {
    return String(el?.textContent || '').trim();
  }
  function findHarnessSelect() {
    const hub = $('view-datahub');
    if (!hub) return null;
    return (
      [...hub.querySelectorAll('select')].find(select => {
        const values = [...select.options].map(
          o => normalizeProtocol(o.value) || normalizeProtocol(o.textContent)
        );
        return PROTOCOLS.every(p => values.includes(p));
      }) || null
    );
  }
  function visibleHarnessStatus() {
    const el =
      $('cableStatusTitle') ||
      $('view-datahub')?.querySelector('[id*=cableStatusTitle],.cable-status-title');
    const value = textOf(el);
    if (/DISCONNECTED|LINE OPEN|미연결|연결 대기|결속 대기/i.test(value)) return false;
    if (/(?:^|\s|·|:)CONNECTED\b|LINE CLOSED|연결 완료/i.test(value)) return true;
    return null;
  }
  function notify(protocol) {
    let box = $('app-harness-warning');
    if (!box) {
      box = document.createElement('div');
      box.id = 'app-harness-warning';
      box.setAttribute('role', 'alert');
      box.innerHTML =
        '<strong>가상 통신 연결 대기</strong><span></span><button type="button" data-connect>하네스 연결</button><button type="button" data-dismiss aria-label="안내 닫기">×</button>';
      // Connects only on this click (D5: never automatic); the person then presses ▶ again.
      box.querySelector('[data-connect]').onclick = () => {
        const p = box.dataset.protocol;
        if (p && !window.appHarness?.connected(p)) window.appHarness?.toggle(p);
        box.hidden = true;
      };
      box.querySelector('[data-dismiss]').onclick = () => {
        box.hidden = true;
      };
      document.body.append(box);
      // The warning belongs to the screen that raised it; leaving that screen clears it.
      document.querySelector('.bus-tabs')?.addEventListener('click', () => {
        box.hidden = true;
      });
    }
    box.dataset.protocol = protocol;
    box.querySelector('[data-connect]').textContent = `${protocol} 하네스 연결`;
    box.querySelector('span').textContent =
      `${protocol} · ${KOREAN_HARNESS_PROMPT} 연결한 뒤 ▶을 다시 누르세요.`;
    box.hidden = false;
    active.lastWarning = { protocol, at: Date.now() };
  }
  // The shared harness is the source of truth; the mirrored state only drives pause-on-disconnect.
  function connected(protocol) {
    const p = normalizeProtocol(protocol);
    return window.appHarness && p ? window.appHarness.connected(p) : Boolean(state[p]);
  }
  function ensure(protocol) {
    const p = normalizeProtocol(protocol);
    if (p && connected(p)) return true;
    notify(p || String(protocol));
    return false;
  }
  function pauseProtocol(protocol) {
    const p = normalizeProtocol(protocol);
    try {
      window.appDiagnosis?.pauseReplay?.(p);
    } catch (e) {
      console.warn(FLAG, 'diagnostic pause:', e);
    }
    const click = id => {
      const el = $(id);
      if (el && !el.disabled) el.click();
    };
    if (p === 'RS-232') {
      window.appFlightUartPause?.();
      window.appGatewayPause?.();
      if (/재생 중|일시정지|⏸|Ⅱ/.test(textOf($('btnStreamPlayPause')))) click('btnStreamStop');
    }
    if (p === 'CAN') {
      click('ui-stop');
      click('g9-pause');
    }
    if (p === 'MIL-STD-1553B') {
      const root = $('view-mil1553')?.shadowRoot || $('view-mil1553');
      const btn = root?.querySelector('#mil1553CsvPause');
      if (btn && !btn.disabled) btn.click();
    }
    if (p === 'ARINC 429') {
      const root = $('view-arinc429')?.shadowRoot || $('view-arinc429');
      const play = root?.querySelector('#play');
      if (play && !play.disabled && /일시정지|PAUSE|Ⅱ|⏸/i.test(textOf(play))) play.click();
    }
  }
  function syncVisibleHarness() {
    const select = active.harnessSelect || findHarnessSelect();
    if (!select) return;
    const choice =
      normalizeProtocol(select.value) ||
      normalizeProtocol(select.selectedOptions?.[0]?.textContent);
    const present = visibleHarnessStatus();
    if (!choice || present === null) return;
    const old = state[choice];
    state[choice] = present;
    if (old === true && !present) pauseProtocol(choice);
    if (present && active.lastWarning?.protocol === choice) {
      const warn = $('app-harness-warning');
      if (warn) warn.hidden = true;
    }
  }
  function attachHarness() {
    const selector = findHarnessSelect();
    if (!selector) return false;
    if (active.harnessSelect !== selector) {
      active.harnessSelect = selector;
      selector.addEventListener('change', () => setTimeout(syncVisibleHarness, 0));
      const hub = $('view-datahub');
      hub.addEventListener(
        'click',
        e => {
          if (e.target.closest('.cable-bay-panel')) setTimeout(syncVisibleHarness, 0);
        },
        true
      );
      const title = $('cableStatusTitle');
      if (title) {
        new MutationObserver(() => queueMicrotask(syncVisibleHarness)).observe(title, {
          subtree: true,
          characterData: true,
          childList: true
        });
      }
    }
    syncVisibleHarness();
    return true;
  }
  window.appHarnessGate = { connected, ensure, snapshot: () => Object.freeze({ ...state }) };

  // UI entrypoint guarding, including controls inside protocol ShadowRoots.
  const actions = {
    'datahub-flight': ['RS-232'],
    'datahub-ais': ['RS-232'],
    'datahub-direct': ['CAN'],
    'ui-manual-send': ['CAN'],
    'ui-arbitrate': ['CAN'],
    'ui-busoff': ['CAN'],
    'ui-recover': ['CAN'],
    'ui-play': ['CAN'],
    'ui-step': ['CAN'],
    'g9-play': ['CAN'],
    'g9-step': ['CAN'],
    'g9-seek': ['CAN'],
    'ui-seek-apply': ['CAN'],
    mil1553Send: ['MIL-STD-1553B'],
    mil1553CsvPlay: ['MIL-STD-1553B'],
    mil1553CsvStep: ['MIL-STD-1553B'],
    mil1553CsvNext: ['MIL-STD-1553B'],
    mil1553CsvSeek: ['MIL-STD-1553B'],
    btnStreamPlayPause: ['RS-232'],
    'app-convert-to-can': ['RS-232', 'CAN'],
    play: ['ARINC 429'],
    step: ['ARINC 429'],
    seek: ['ARINC 429'],
    labSend: ['ARINC 429'],
    arincFaultApply: ['ARINC 429'],
    labFlip: ['ARINC 429'],
    labFlip2: ['ARINC 429'],
    faultParity: ['ARINC 429'],
    faultRef: ['ARINC 429']
  };
  function guardTargets(el, root) {
    const id = el.id || '';
    if (id in actions) {
      if (
        (id === 'btnStreamPlayPause' || id === 'play' || id === 'g9-play' || id === 'ui-play') &&
        /일시정지|PAUSE|Ⅱ|⏸|■/i.test(textOf(el))
      )
        return null;
      // The GCS replay rides the RS-232 link when Data Hub opened it through the Flight UART route.
      if (id.startsWith('g9-') && window.appIsFlightUartActive?.()) return ['RS-232'];
      return actions[id];
    }
    const replayButton = el.closest('[data-replay]');
    if (replayButton && ['play', 'step', 'seek'].includes(replayButton.dataset.replay)) {
      const host = root?.host || el.closest('.tab-content');
      if (host?.id === 'view-can') return ['CAN'];
      if (host?.id === 'view-comm') return ['RS-232'];
    }
    if (el.matches('[data-can-lesson]')) return ['CAN'];
    if (el.matches('.btn-transmit')) return ['RS-232'];
    // MIL Direct buttons are explicitly named. Read-only inspection/export remains available.
    return null;
  }
  function capture(event, root) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const control = target.closest('button,input[type=range]');
    if (!control) return;
    if (event.type === 'click' && control.matches('input[type=range]')) return;
    if (
      event.type !== 'click' &&
      !(control.matches('input[type=range]') && ['change', 'input'].includes(event.type))
    )
      return;
    const required = guardTargets(control, root);
    if (!required) return;
    const first = required.find(p => !connected(p));
    if (first) {
      event.preventDefault();
      event.stopImmediatePropagation();
      notify(first);
    }
  }
  function installCapture(root) {
    if (!root || root.__ucpHotfixCapture) return;
    root.__ucpHotfixCapture = true;
    root.addEventListener('click', e => capture(e, root), true);
    root.addEventListener('change', e => capture(e, root), true);
    root.addEventListener('input', e => capture(e, root), true);
    if (root === document)
      root.addEventListener(
        'keydown',
        e => {
          if (e.key === 'Enter' && e.target?.id === 'txDataInput' && !connected('RS-232')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            notify('RS-232');
          }
        },
        true
      );
  }
  installCapture(document);
  function ensureShadowCaptures() {
    for (const id of ['view-mil1553', 'view-arinc429']) {
      const shadow = $(id)?.shadowRoot;
      if (!shadow) continue;
      installCapture(shadow);
      if (!shadow.querySelector('link[data-ucp-hotfix-css]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.dataset.appOverrideCss = 'true';
        link.href = new URL('./harness-gate.css', import.meta.url).href;
        shadow.append(link);
      }
    }
  }
  function wrapOne(obj, name, protocolFor) {
    const original = obj?.[name];
    if (typeof original !== 'function' || original.__ucpHarnessWrapped) return;
    const wrapped = function (...args) {
      const req = protocolFor(...args);
      for (const p of req) {
        if (!ensure(p)) return null;
      }
      return original.apply(this, args);
    };
    wrapped.__ucpHarnessWrapped = true;
    obj[name] = wrapped;
  }
  function wrapApis() {
    wrapOne(window, 'appStartFlightUart', () => ['RS-232']);
    wrapOne(window, 'appStartDirectComparison', () => ['CAN']);
    wrapOne(window, 'appRunGateway', () => ['RS-232', 'CAN']);
    wrapOne(window, 'executeTransmission', () => ['RS-232']);
    wrapOne(window, 'appFlightUartStep', () => ['RS-232']);
    wrapOne(window, 'appFlightUartToggle', () => ['RS-232']);
    wrapOne(window, 'appGatewayToggle', () => ['RS-232', 'CAN']);
    const diag = window.appDiagnosis;
    if (diag) {
      // A completed diagnostic CSV can be replayed again without manually pressing Reset.
      if (typeof diag.startReplay === 'function' && !diag.startReplay.__ucpHarnessWrapped) {
        const original = diag.startReplay;
        const replacement = function (p, ...args) {
          if (!ensure(p)) return null;
          const stream = diag.replayOf?.(p);
          if (stream?.rows?.length && stream.cursor >= stream.rows.length - 1)
            diag.seekReplay?.(p, -1);
          return original.call(this, p, ...args);
        };
        replacement.__ucpHarnessWrapped = true;
        diag.startReplay = replacement;
      }
      if (typeof diag.seekReplay === 'function' && !diag.seekReplay.__ucpHarnessWrapped) {
        const originalSeek = diag.seekReplay;
        const replacementSeek = function (p, index, ...args) {
          const before = diag.replayOf?.(p)?.cursor ?? -1;
          if (Number(index) > before && !ensure(p)) return null;
          return originalSeek.call(this, p, index, ...args);
        };
        replacementSeek.__ucpHarnessWrapped = true;
        diag.seekReplay = replacementSeek;
      }
    }
  }

  function annotateDiagTable(shell) {
    const rows = shell.querySelectorAll('.diag-table tbody tr');
    for (const tr of rows) {
      const cells = tr.querySelectorAll('td');
      if (cells.length < 4) continue;
      const category = textOf(cells[1]),
        kind = textOf(cells[3]);
      const status = classifyDiagnosticCategory(category, kind);
      if (status) tr.dataset.appStatus = status;
      else delete tr.dataset.appStatus;
    }
    shell.querySelectorAll('[data-tab="DETECTED"]').forEach(btn => {
      const count = Number(textOf(btn.querySelector('b')).replace(/[^\d]/g, ''));
      btn.dataset.appDetected = String(count > 0);
    });
    const source = window.appDiagnosis;
    if (source?.summary) {
      const parent = shell.closest('[data-protocol]');
      const p = parent?.dataset.protocol;
      if (p) {
        const counts = source.summary(p);
        const card = shell.querySelector('.diag-stats>div:nth-child(3)');
        if (card) card.dataset.appDetected = String((counts?.detected || 0) > 0);
      }
    }
  }
  function annotateMilReplay(root) {
    // Color existing detection evidence, never raw ISOT malicious/error source labels.
    for (const el of root.querySelectorAll(
      '.mil1553-replay-detected,[data-evidence-status="DETECTED"]'
    ))
      el.dataset.appStatus = 'detected';
  }
  function updateDiagnosisColors() {
    for (const shell of document.querySelectorAll('.diag-shell')) annotateDiagTable(shell);
    const mil = $('view-mil1553')?.shadowRoot;
    if (mil) {
      for (const shell of mil.querySelectorAll('.diag-shell')) annotateDiagTable(shell);
      annotateMilReplay(mil);
    }
  }
  function scheduleDiagnosisColors() {
    if (diagnosisTimer) return;
    diagnosisTimer = setTimeout(() => {
      diagnosisTimer = 0;
      updateDiagnosisColors();
    }, 210);
  }
  function observeDiagnostics() {
    for (const root of [document, $('view-mil1553')?.shadowRoot].filter(Boolean)) {
      if (root.__ucpDiagnosisObserver) continue;
      root.__ucpDiagnosisObserver = true;
      new MutationObserver(scheduleDiagnosisColors).observe(root, {
        subtree: true,
        childList: true,
        characterData: true
      });
    }
  }
  function enhanceDirectCanLabel() {
    const btn = $('datahub-direct');
    if (btn && !btn.dataset.appLabeled) {
      btn.dataset.appLabeled = 'yes';
      btn.title =
        'Direct DBC 비교는 전체 데이터를 즉시 계산합니다. 오류 혼합 CSV의 순차 검출은 교육용 CAN CSV를 선택하세요.';
      if (textOf(btn) === 'Direct CAN 비교') btn.textContent = 'Direct CAN 비교 (일괄)';
    }
  }
  function boot() {
    style();
    ensureShadowCaptures();
    attachHarness();
    wrapApis();
    enhanceDirectCanLabel();
    observeDiagnostics();
    scheduleDiagnosisColors();
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
  // Shadow-DOM workspaces start asynchronously; stop when ready.
  let rounds = 0;
  const timer = setInterval(() => {
    boot();
    rounds++;
    if (
      rounds > 80 ||
      (active.harnessSelect &&
        $('view-arinc429')?.shadowRoot &&
        $('view-mil1553')?.shadowRoot &&
        window.appDiagnosis)
    )
      clearInterval(timer);
  }, 250);
}
