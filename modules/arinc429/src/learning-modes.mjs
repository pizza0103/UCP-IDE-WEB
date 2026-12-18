/** ARINC 429 modes — one primary learning surface at a time. NASA/diagnostics data never mutated. */
export function mountArincLearningModes(root) {
  const el = id => root.getElementById(id);
  const shell = root.querySelector('.shell');
  const lab = root.querySelector('.lab-panel'),
    nasa = root.querySelector('.nasa-panel');
  const advanced = el('arincAdvancedPanel');
  const transport = root.querySelector('.transport'),
    metrics = root.querySelector('.metrics');
  const fms = el('fmsWorkspace');
  // Keep one persistent task navigation in LAB, Advanced, NASA, and Diagnostics.
  const taskNav = root.querySelector('.arinc-learning-nav');
  const oldNav = root.querySelector('.primary-tabs');
  if (taskNav && oldNav) oldNav.after(taskNav);
  let mode = 'LAB';
  function refresh() {
    const diagnostics = !fms.hidden;
    const simple = !diagnostics && (mode === 'LAB' || mode === 'ADV');
    shell.classList.toggle('arinc-basic-mode', simple);
    shell.classList.toggle('arinc-redesigned', true);
    transport.hidden = simple;
    metrics.hidden = simple;
    lab.hidden = diagnostics || mode !== 'LAB';
    if (advanced) advanced.hidden = diagnostics || mode !== 'ADV';
    nasa.hidden = diagnostics || mode !== 'NASA';
    for (const [id, active] of [
      ['arincShowLab', !diagnostics && mode === 'LAB'],
      ['arincShowAdvanced', !diagnostics && mode === 'ADV'],
      ['arincShowNasa', !diagnostics && mode === 'NASA'],
      ['arincShowDiagnostics', diagnostics]
    ]) {
      const b = el(id);
      if (!b) continue;
      b.classList.toggle('selected', active);
      b.setAttribute('aria-pressed', String(active));
    }
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  for (const [id, value] of [
    ['arincShowLab', 'LAB'],
    ['arincShowAdvanced', 'ADV'],
    ['arincShowNasa', 'NASA']
  ]) {
    el(id)?.addEventListener('click', () => {
      mode = value;
      if (fms.hidden) refresh();
      else el('tabEmulator').click();
    });
  }
  el('arincShowDiagnostics')?.addEventListener('click', () => el('tabFms').click());
  refresh();
  return { refresh, getMode: () => mode };
}
