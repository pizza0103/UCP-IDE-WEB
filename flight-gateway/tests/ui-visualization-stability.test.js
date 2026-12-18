import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildNumericChart,numericChartMarkup} from '../ui/data-hub-chart.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

const mapSource=codeText(readFileSync(new URL('../ui/flight-map.js',import.meta.url),'utf8'),new URL('../ui/flight-map.js',import.meta.url));

test('GCS live 2D marker reads validated received signal coordinates',()=>{
  assert.match(mapSource,/Number\.isFinite\(p\.signal\.LAT\)/);
  assert.match(mapSource,/Number\.isFinite\(p\.signal\.LON\)/);
  assert.match(mapSource,/\[p\.signal\.LON,p\.signal\.LAT\]/);
  assert.doesNotMatch(mapSource,/Number\.isFinite\(p\.LAT\)/);
});
test('Data Hub connects receiver source numeric values with visible stroke, leaves row points searchable',()=>{
  const dataset={headers:['t','lat'],records:[{t:'0',lat:'36.0'},{t:'1',lat:'36.01'},{t:'2',lat:'36.02'}],rowNumbers:[2,3,4]};
  const chart=buildNumericChart(dataset,{x:'t',y:'lat'});
  const html=numericChartMarkup(chart);
  assert.match(html,/<polyline class="datahub-series-line"[^>]*stroke="#[A-Fa-f0-9]{6}"[^>]*fill="none"|<polyline class="datahub-series-line"[^>]*fill="none"[^>]*stroke="#[A-Fa-f0-9]{6}"/);
  assert.equal((html.match(/<circle /g)||[]).length,3);
  assert.match(html,/data-source-row="4"/);
  assert.equal(chart.points[2].y,36.02);
});
test('Data Hub never fabricates a connecting series with fewer than 2 valid points',()=>{
  const dataset={headers:['t','v'],records:[{t:'0',v:'15'},{t:'1',v:''}],rowNumbers:[2,3]};
  const html=numericChartMarkup(buildNumericChart(dataset,{x:'t',y:'v'}));
  assert.doesNotMatch(html,/class="datahub-series-line"/);
  assert.match(html,/data-source-row="2"/);
});
