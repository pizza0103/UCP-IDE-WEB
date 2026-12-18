// Virtual harness panel in Data Hub and routing from a CSV to the matching lab tab.
import { createHarnessState, PROTOCOLS, workspaceFromHash } from './harness-state.js';

export function initSharedHarness() {
  const panel = document.querySelector('#view-comm .cable-bay-panel');
  const host = document.querySelector('#view-datahub .datahub-shell');
  if (!panel || !host)
    throw new Error('Shared harness requires the original RS-232 visual and Data Hub');
  const state = createHarnessState();
  let selected = PROTOCOLS[0];
  const section = document.createElement('section');
  section.className = 'datahub-harness';
  section.setAttribute('aria-label', 'Virtual protocol harness');
  const label = document.createElement('label');
  label.textContent = '가상 하네스 ';
  const select = document.createElement('select');
  select.id = 'datahub-harness-protocol';
  select.setAttribute('aria-label', '하네스 프로토콜');
  for (const p of PROTOCOLS) select.add(new Option(p, p));
  label.append(select);
  section.append(label, panel);
  host.querySelector('.ui-title').after(section);
  panel.setAttribute('role', 'button');
  panel.tabIndex = 0;
  const render = () => {
    const connected = state.connected(selected),
      color = connected ? '#00e676' : '#ff3d71';
    document
      .getElementById('cableMovingGroup')
      .setAttribute(
        'class',
        'connector-moving-group connector-' + (connected ? 'plugged' : 'unplugged')
      );
    document.getElementById('cableStatusTitle').textContent =
      selected + ' · ' + (connected ? 'CONNECTED' : 'DISCONNECTED');
    const led = document.getElementById('cableLedBadge');
    led.style.background = color;
    led.style.boxShadow = '0 0 8px ' + color;
    const hint = document.getElementById('cableActionHint');
    hint.textContent = connected ? '시뮬레이션 연결됨 · 클릭하여 해제' : '클릭하여 시뮬레이션 연결';
    hint.style.color = 'var(--text-muted)';
    panel.setAttribute('aria-pressed', String(connected));
    panel.setAttribute(
      'aria-label',
      selected + ' 가상 하네스 ' + (connected ? '연결 해제' : '연결')
    );
    // Keep all original geometry, cable colors and connector animation.
    panel.querySelector('svg text').textContent =
      selected === 'RS-232'
        ? 'DEVICE UART'
        : selected === 'MIL-STD-1553B'
          ? 'DEVICE MIL'
          : selected === 'ARINC 429'
            ? 'DEVICE ARINC'
            : 'DEVICE CAN';
  };
  state.subscribe((protocol, connected) => {
    if (protocol === 'RS-232') window.applyRsCableConnection(connected);
    if (protocol === selected) render();
  });
  select.addEventListener('change', () => {
    selected = select.value;
    render();
  });
  panel.addEventListener('click', () => state.toggle(selected));
  panel.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      state.toggle(selected);
    }
  });
  window.appHarness = state;
  render();
}

export function initWorkspaceRouting() {
  const switchTab = window.switchMainTab;
  window.switchMainTab = target => {
    if (workspaceFromHash('#' + target) !== target) return;
    switchTab(target);
    if (location.hash !== '#' + target) history.pushState(null, '', '#' + target);
  };
  const restore = () => switchTab(workspaceFromHash(location.hash));
  window.addEventListener('popstate', restore);
  window.addEventListener('hashchange', restore);
  restore();
}
