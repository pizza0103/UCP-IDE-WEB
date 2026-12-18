import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FlightUartOnly} from '../core/flight-uart-only.js';
import {FlightSimulator} from '../core/simulator.js';
import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {buildNumericChart,numericChartMarkup} from '../ui/data-hub-chart.js';
import {flightRxMonitorModel,flightRxMonitorMarkup} from '../ui/rs232-flight-monitor.js';
import {appSource} from '../../tests/app-source.mjs'; // index.html + the scripts and styles it links
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const file=name=>codeText(readFileSync(new URL('../../'+name,import.meta.url),'utf8'),new URL('../../'+name,import.meta.url));
const rows=parseFlightCSV(file('verification/fixtures/flight_3min.csv')).slice(0,4);

test('current-base GCS keeps 17 verified signals grouped into four always-visible systems',()=>{
 const css=file('flight-gateway/ui/workspace.css');
 assert.match(css,/#view-flight \.gcs-groups\{grid-template-columns:minmax\(0,1\.04fr\)/);
 assert.match(css,/@media\(min-width:1181px\)/);
 // The telemetry row sizes to its readings (a fixed row clipped and overlapped them).
 assert.match(css,/#view-flight \.gcs-readouts\.g5-system-ribbon\{min-height:0!important;overflow:visible!important/);
 assert.match(css,/#view-flight \.gcs-layout\{grid-template-rows:minmax\(200px,1fr\) auto!important\}/);
 for(const text of ['#view-can .layout-shell>.ui-tx','#view-datahub #datahub-chart-svg .datahub-series-line','#view-radar .ais-controls-strip'])assert.ok(css.includes(text));
 const gcs=file('flight-gateway/ui/flight-gcs.js');
 assert.match(gcs,/aria-label="All 17 decoded flight signals"/);
 for(const label of ['ATTITUDE / HEADING','AIR / MOTION','NAVIGATION / GNSS','POWER / RECEIVER'])assert.ok(gcs.includes(label));
});

test('current-base chart polyline visibly specifies stroke and never fills a series area',()=>{
 const css=file('flight-gateway/ui/workspace.css');
 assert.match(css,/\.datahub-series-line\{fill:none!important;stroke:#3fcfc0!important/);
 const dataset={headers:['t','v'],records:[{t:'0',v:'1'},{t:'1',v:'2'}],validRows:[true,true],rowNumbers:[2,3]};
 const chart=numericChartMarkup(buildNumericChart(dataset,{x:'t',y:'v'}));
 assert.match(chart,/<polyline class="datahub-series-line"[^>]*fill="none"[^>]*stroke=/);
 assert.match(chart,/data-source-row="2"/);
 assert.match(chart,/data-source-row="3"/);
 const onlyOne=numericChartMarkup(buildNumericChart({...dataset,validRows:[true,false]},{x:'t',y:'v'}));
 assert.doesNotMatch(onlyOne,/<polyline/);
 assert.match(onlyOne,/data-source-row="2"/);
 assert.doesNotMatch(onlyOne,/data-source-row="3"/);
});

test('current-base FLIGHT_UART retains actually sampled verified wire evidence',()=>{
 const uart=new FlightUartOnly(rows);uart.next();uart.flush();
 const model=flightRxMonitorModel(uart,{route:'FLIGHT_UART'});
 assert.ok(model.totalRx>0);
 assert.ok(model.wire?.bitCount>=10);
 assert.equal(model.wire.text,uart.receivedEvents.at(-1).sentence);
 assert.equal(model.lastVerified,null);
 const view=flightRxMonitorMarkup(model);
 assert.match(view,/ASCII \/ RECEIVED/);
 assert.match(view,/HEX \/ RECEIVED BYTES/);
 assert.doesNotMatch(view,/RAW CAPTURE <b>NOT RETAINED/);
});

test('current-base Gateway retains only truly verified sampled UART data',()=>{
 const sim=new FlightSimulator(rows);sim.next();sim.processThrough(sim.pending.reduce((max,p)=>Math.max(max,p.time),sim.simUs));
 const model=flightRxMonitorModel(sim,{route:'RS232_GATEWAY'});
 assert.ok(model.totalRx>0);
 assert.ok(model.wire?.bitCount>=10);
 assert.ok(model.wire.text.startsWith('$'));
 const view=flightRxMonitorMarkup(model);
 assert.match(view,/ASCII \/ RECEIVED/);
 assert.match(view,/HEX \/ RECEIVED BYTES/);
 assert.doesNotMatch(view,/NO VERIFIED RX YET/);
});

test('current-base idle UART model never fabricates a verified sentence',()=>{
 const uart=new FlightUartOnly(rows);
 const model=flightRxMonitorModel(uart,{route:'FLIGHT_UART'});
 assert.equal(model.totalRx,0);
 assert.equal(model.lastVerified,null);
 assert.match(flightRxMonitorMarkup(model),/NO VERIFIED RX YET/);
});

test('current-base screen status distinguishes verified history from a current sampled UART byte',()=>{
 const html=appSource,controller=file('flight-gateway/index.js');
 assert.match(html,/VERIFIED UART RX HISTORY/);
 assert.match(html,/RAW NOT RETAINED/);
 assert.match(controller,/previousAccepted\?\{verifiedNoCapture:true\}:null/);
 assert.doesNotMatch(html,/engineering-v6\.css"/);
 assert.match(html,/flight-gateway\/ui\/workspace\.css"/);// v7, v8 and help styles are merged into workspace.css
});
