import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appSource} from '../../tests/app-source.mjs'; // index.html + the scripts and styles it links
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const html=appSource;
const index=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
test('AIS MapLibre original style retained with recoverable raster fallback',()=>{
  assert.match(html,/const CARTO_DARK_STYLE='https:\/\/basemaps\.cartocdn\.com/);
  assert.match(html,/function recoverAisBasemap\(reason\)/);
  assert.match(html,/aisMap\.setStyle\(AIS_RECOVERY_STYLE,\{diff:false\}\)/);
  assert.match(html,/aisMap\.on\('error'/);
  assert.match(html,/installAisMapLayers\(\)/);
});
test('AIS original transport and replay functions not replaced',()=>{
  assert.match(html,/function executeTransmissionInternal\(/);
  assert.match(html,/function processDueAisPackets\(/);
  assert.match(html,/function renderAisState\(/);
});
test('Flight GCS v2 route/source remains aligned with validated UART or CAN receiver',()=>{
  assert.match(index,/flightGcsBasic\(gcsLabel\(\)\)/);
  assert.match(index,/source:gcsLabel\(\)/);
  assert.match(index,/subtitle\.textContent=`\$\{gcsLabel\(\)\} · OBSERVED POSITIONS ONLY`/);
  assert.match(index,/drawFlightMap\(\)/);
});
test('CAN emulator explains empty FLIGHT_UART session without inventing frames',()=>{
  assert.match(index,/route==='FLIGHT_UART'\?'현재 FLIGHT_UART 세션은 CAN 버스를 사용하지 않습니다/);
  assert.match(index,/function manualSend\(/);
  assert.match(index,/newSession\('MANUAL_CAN'\)/);
});
