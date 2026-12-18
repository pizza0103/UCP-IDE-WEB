import test from 'node:test';
import assert from 'node:assert/strict';
import {buildNumericChart,numericChartMarkup} from '../ui/data-hub-chart.js';
test('exact v10 Data Hub keeps selected-source inspector and adds visible stroke',()=>{
 const data={headers:['t_s','batt_v'],records:[{t_s:'0',batt_v:'12'},{t_s:'1',batt_v:'11.9'}],rowNumbers:[2,3]};
 const html=numericChartMarkup(buildNumericChart(data,{x:'t_s',y:'batt_v'}),3);
 assert.match(html,/SELECTED SOURCE ROW 3/);
 assert.match(html,/datahub-chart-crosshair/);
 assert.match(html,/<polyline class="datahub-series-line"[^>]*stroke="#49d6e6"/);
 assert.match(html,/data-source-row="3"/);
});
test('non-timeline chart also connects received numeric pairs without inventing a point',()=>{
 const data={headers:['x','y'],records:[{x:'1',y:'2'},{x:'2',y:'3'},{x:'3',y:''}],rowNumbers:[2,3,4]};
 const html=numericChartMarkup(buildNumericChart(data,{x:'x',y:'y'}),2);
 assert.match(html,/datahub-series-line/);
 assert.doesNotMatch(html,/data-source-row="4"/);
});
