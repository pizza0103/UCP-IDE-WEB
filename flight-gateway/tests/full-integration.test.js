import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,dirname} from 'node:path';
import {gcsSnapshot} from '../ui/gcs-state.js';
import {goldenBytes,compareFlightRoutes} from '../core/route-compare.js';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {FlightSimulator} from '../core/simulator.js';
import {DirectDBCSimulator} from '../core/direct-dbc-simulator.js';
import {encode} from '../gateway/dbc-codec.js';
import {appSource} from '../../tests/app-source.mjs'; // index.html + the scripts and styles it links
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const project=join(dirname(fileURLToPath(import.meta.url)),'../../');
const html=appSource;
const index=codeText(readFileSync(join(project,'flight-gateway/index.js'),'utf8'),join(project,'flight-gateway/index.js'));
const style=codeText(readFileSync(join(project,'flight-gateway/ui/workspace.css'),'utf8'),join(project,'flight-gateway/ui/workspace.css'));
const all=parseFlightCSV(codeText(readFileSync(join(project,'verification/fixtures/flight_3min.csv'),'utf8'),join(project,'verification/fixtures/flight_3min.csv')));
test('B UI independent CAN emulator and Flight GCS navigation panels',()=>{
 assert.match(html,/id="tab-flight"/);assert.match(html,/id="view-flight"/);
 assert.match(html,/classList\.toggle\('active', target === 'flight'\)/);
 assert.match(index,/el\('view-flight'\)\.innerHTML=flightMarkup/);
 assert.match(style,/#view-flight/);
});
test('B CAN v2 has one workspace, no CAN subtab navigation, and retains diagnostics',()=>{
 assert.match(index,/renderCanWorkspace/);
 assert.match(index,/can-shell/);
 assert.doesNotMatch(index,/data-sub="bus"|data-sub="timeline"|data-sub="uart"|data-sub="engineer"/);
 const tools=codeText(readFileSync(join(project,'flight-gateway/ui/can-lab.js'),'utf8'),join(project,'flight-gateway/ui/can-lab.js'));
 assert.match(tools,/ui-export/);assert.match(tools,/ui-compare/);assert.match(tools,/can-uart-tools/);
});
test('B Flight GCS view receives selected UART or CAN verified RX not CSV source values',()=>{
 assert.match(index,/gcsSnapshot\(route==='FLIGHT_UART'\?uartSim:sim,route,id\)/);
 assert.match(index,/function flightMarkup/);
 assert.match(index,/function renderFlight/);
});
test('B AIS and original RS232 components preserved',()=>{
 assert.match(html,/id="tab-radar"/);assert.match(html,/id="view-radar"/);assert.match(html,/function executeTransmissionInternal/);
 assert.match(html,/window\.appLoadHubAIS/);
});
test('B no GCS values without valid CAN RX',()=>{
 assert.equal(gcsSnapshot(null,'RS232_GATEWAY',64).validity,'NO DATA');
 assert.equal(gcsSnapshot({simUs:1000000,signals:{}},'DIRECT_DBC_CAN',64).validity,'NO DATA');
});
test('B manual CAN isolated from Flight GCS even when stale sim provided',()=>{
 assert.equal(gcsSnapshot({simUs:2e6,signals:{64:{LAT:1,receivedUs:2e6}}},'MANUAL_CAN',64).validity,'NO DATA');
});
test('B Flight RX valid and stale thresholds',()=>{
 const sim={simUs:2e6,signals:{64:{LAT:37,LON:127,receivedUs:1.5e6},80:{BATT_PCT:80,receivedUs:0}}};
 assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',64).validity,'VALID');
 sim.simUs=2.6e6;assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',64).validity,'STALE');
 assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',80).validity,'VALID');
 sim.simUs=3.5e6;assert.equal(gcsSnapshot(sim,'RS232_GATEWAY',80).validity,'STALE');
});
test('B independent golden byte builder matches DBC Flight sample all CAN IDs',()=>{
 const row=all[0];for(const id of [16,32,48,64,80]){
 const vals=Object.fromEntries({16:[['ROLL',row.roll_deg],['PITCH',row.pitch_deg],['YAW',row.yaw_deg],['HEADING',row.heading_deg]],32:[['AIRSPEED',row.airspeed_mps],['GROUNDSPEED',row.groundspeed_mps],['CLIMB',row.climb_mps],['THROTTLE',row.throttle_pct],['GPS_FIX',row.gps_fix],['AIRSPEED_VALID',row.airspeed_mps>0?1:0]],48:[['ALT_MSL',row.alt_msl_m],['ALT_REL',row.alt_rel_m]],64:[['LAT',row.lat_deg],['LON',row.lon_deg]],80:[['BATT_V',row.batt_v],['BATT_A',row.batt_a],['BATT_PCT',row.batt_pct],['GPS_SATS',row.gps_sats],['COUNTER',0]]}[id]);
 assert.deepEqual(goldenBytes(row,id),encode(id,vals),`id ${id}`);
 }
});
test('B Gateway and direct CAN comparison operates on separate instances',()=>{
 const rows=all.slice(0,15);const a=new FlightSimulator(rows).runAll(),b=new DirectDBCSimulator(rows).runAll();
 assert.notEqual(a,b);assert.ok(a.trace.some(x=>x.stage==='UART_RX'));assert.equal(b.trace.some(x=>x.stage==='UART_RX'),false);
 const report=compareFlightRoutes(rows);assert.equal(report.status,'PASS');assert.equal(report.gateway_frames,report.direct_frames);
});
test('B full flight dataset pairwise and golden multiset equal',()=>{
 const r=compareFlightRoutes(all);assert.equal(r.status,'PASS');assert.equal(r.rows,1358);assert.equal(r.gateway_frames,5612);assert.equal(r.golden_expected,5612);
});
test('B pairwise comparison rejects empty input',()=>{assert.throws(()=>compareFlightRoutes([]),/NO_FLIGHT_ROWS/);});
test('B CAN frame table shows actual DLC not fixed 8',()=>{assert.match(index,/\$\{f\.bytes\.length\}<\/td>/);});
test('B source protection old AIS parser left unchanged',()=>{
 const original=codeText(readFileSync(join(project,'tests/reference/original-app.html'),'utf8'),join(project,'tests/reference/original-app.html'));
 assert.match(original,/handleAisCsvFileSelect/);
 assert.match(html,/processDueAisPackets\(\)/);
});
test('B can adapter accepts actual A event shape without fabrication',async()=>{
 const {readCanBusEvents}=await import('../core/can-bus-adapter.js');
 const e={session_id:'s1',node_id:'FCC',stage:'ARBITRATION',outcome:'LOST',sim_time_ns:150,tec:0,rec:0};
 const observed=readCanBusEvents({events:[e]},'s1');assert.equal(observed[0].outcome,'LOST');assert.equal(observed[0].tec,0);
});
test('B can adapter blocks mixed sessions and missing truth',async()=>{
 const {readCanBusEvents}=await import('../core/can-bus-adapter.js');
 assert.throws(()=>readCanBusEvents(null,'s1'),/CAN_BUS_NOT_CONNECTED/);
 assert.throws(()=>readCanBusEvents({events:[{session_id:'a',node_id:'FCC',stage:'ACK',outcome:'OK',sim_time_ns:5}]},'b'),/CAN_EVENT_CROSS_SESSION/);
});
