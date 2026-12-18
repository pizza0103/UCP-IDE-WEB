/** Shared shell connection; never touches Flight/AIS registration or protocol state. */
let mounted = false;
export async function initUnifiedUI() {
  if (mounted) return;
  mounted = true;
  const host = document.getElementById('view-arinc429');
  const root = host.attachShadow({ mode: 'open' });
  root.textContent = 'ARINC 429 실습을 불러오는 중…';
  try {
    const response = await fetch('./modules/arinc429/workspace.html');
    if (!response.ok) throw Error('ARINC_WORKSPACE_LOAD_FAILED');
    root.innerHTML =
      '<link rel="stylesheet" href="./modules/arinc429/src/app.css"><link rel="stylesheet" href="./modules/arinc429/integration.css"><link rel="stylesheet" href="./modules/arinc429/field-ui.css">' +
      (await response.text());
    const get = id => root.getElementById(id);
    const modeSwitch = (await import('./src/learning-modes.mjs')).mountArincLearningModes(root);
    function select(diagnostics) {
      get('emulatorWorkspace').hidden = diagnostics;
      get('fmsWorkspace').hidden = !diagnostics;
      for (const [id, on] of [
        ['tabEmulator', !diagnostics],
        ['tabFms', diagnostics]
      ]) {
        get(id).classList.toggle('selected', on);
        get(id).setAttribute('aria-selected', String(on));
      }
      modeSwitch.refresh();
      window.dispatchEvent(new Event('resize'));
    }
    get('tabEmulator').addEventListener('click', () => select(false));
    get('tabFms').addEventListener('click', () => select(true));
    select(false);
    await import('./src/app.mjs');
    await import('./src/training.mjs');
  } catch (e) {
    host.textContent = 'ARINC 초기화 실패: ' + e.message;
    console.error(e);
  }
}
