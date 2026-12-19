// Starts every ES-module part of the app. index.html loads it once, after the classic RS-232 / AIS / shell scripts.
import { inspectAisObservation } from '../flight-gateway/ui/app-fault-detection.mjs';
import { initSharedHarness, initWorkspaceRouting } from '../flight-gateway/ui/shared-harness.js';
import { initDiagnosticCenter } from '../flight-gateway/ui/diagnostic-center.js';
import { initFlightGateway } from '../flight-gateway/index.js';
import { initUnifiedUI } from '../modules/arinc429/ui-integration.mjs';
import { initMil1553UI } from '../modules/mil1553/ui.mjs';
import { initGlossary } from './glossary.js';
import { initRs232DirectInput, reportSilent } from '../modules/rs232/direct-input.mjs';

// AIS Radar (classic script) checks each received AIS row with this.
window.appAisSourceInspector = inspectAisObservation;

// Diagnosis centre first: every lab reports detections into it.
window.appDiagnosis = initDiagnosticCenter();
initFlightGateway(); // CAN lab, Data Hub, Flight GCS
initSharedHarness(); // virtual cable per protocol
initWorkspaceRouting();
window.appDiagnosis.attach('RS-232');
window.appDiagnosis.attach('CAN');

// ARINC 429 mounts when its tab is first opened (ui/shell.js calls appMountArinc).
window.appMountArinc = initUnifiedUI;
if (document.getElementById('view-arinc429').classList.contains('active')) void initUnifiedUI();
// First visits were slow: the ARINC lab and Mission page load on demand, and a tab that was never shown
// pays its first style/layout pass on the click. Do both while the page is idle, one tab per idle slot.
const idle = cb => (window.requestIdleCallback ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 1500));
function layoutOnce(view) {
  if (view.classList.contains('active')) return;
  view.style.cssText = `display:flex;position:fixed;left:-10000px;top:0;width:${innerWidth}px;height:${innerHeight}px;visibility:hidden`;
  void view.offsetHeight; // forces the layout, then the view goes back to display:none in the same task
  view.style.cssText = '';
}
idle(async () => {
  const mission = document.getElementById('app-mission-frame');
  if (mission) mission.loading = 'eager';
  await initUnifiedUI();
  const views = [...document.querySelectorAll('.tab-content')];
  const next = () => {
    const view = views.shift();
    if (!view) return;
    layoutOnce(view);
    idle(next);
  };
  idle(next);
});

void initMil1553UI().then(() => window.appDiagnosis.attach('MIL-STD-1553B'));
initGlossary();

// RS-232 binary bit cells and silent-error option (modules/rs232/uart-lab.js calls appRs232ReportSilent).
initRs232DirectInput();
window.appRs232ReportSilent = reportSilent;
