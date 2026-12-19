import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const entry=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
test('creating a new session clears pinned receiver-history selection',()=>{
 assert.match(entry,/function newSession\(kind,datasetId=null\)\{archiveCurrent\(\);resetFlightHistorySelection\(\);/);
});
test('archived-session switching UI was removed with the CAN Data Hub Stream panel',()=>{
 assert.doesNotMatch(entry,/ui-session-select/);
});
test('UART-only playback never reapplies stale CAN controls',()=>{
 assert.match(entry,/function play\(\)\{const engine=route==='FLIGHT_UART'\?uartSim:sim;if\(engine&&route!=='FLIGHT_UART'\)applyFlightControls\(\);/);
 assert.match(entry,/on\('g9-step'\)\.onclick=\(\)=>\{const engine=g9Engine\(\);if\(!engine\)return;pause\(\);if\(route!=='FLIGHT_UART'\)applyFlightControls\(\);/);
});
