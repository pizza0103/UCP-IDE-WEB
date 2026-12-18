import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as hub from '../flight-gateway/data/data-hub.js';
import {routeDecision,ROUTES} from '../flight-gateway/data/route-policy.js';

test('AT-01 CP949/UTF-8 decoding and delimiter changes retain original byte SHA and dataset identity',async()=>{
 const bytes=Uint8Array.from([0xc0,0xcc,0xb8,0xa7,0x3b,0x76,0x61,0x6c,0x75,0x65,0x0a,0xb1,0xe8,0x3b,0x32]);
 const file=new File([bytes],'korean.csv');
 assert.equal(typeof hub.inspectCSVFile,'function');
 const cp=await hub.inspectCSVFile(file,{encoding:'cp949',delimiter:'auto'});
 assert.deepEqual(cp.headers,['이름','value']);assert.equal(cp.records[0]['이름'],'김');assert.equal(cp.delimiter,';');
 const comma=await hub.inspectCSVFile(file,{encoding:'cp949',delimiter:','});
 assert.equal(cp.sha,comma.sha);assert.equal(cp.dataset_id,comma.dataset_id);
 await assert.rejects(()=>hub.inspectCSVFile(file,{encoding:'utf-8'}),/UTF-8|CP949|encoding/i);
 const utf=await hub.inspectCSVFile(new File(['시간\t온도\n0\t2\n1\t3'],'utf.csv'),{encoding:'utf-8',delimiter:'auto'});
 assert.equal(utf.delimiter,'\t');assert.deepEqual(utf.headers,['시간','온도']);
});

test('AT-01 delimiter detection ignores quoted delimiters, preserves multiline fields and physical error rows',()=>{
 const d=hub.parseCSV('time;value;note\r\n0;2;"commas,,, and tab\t"\r\n1;4;"two\nlines"\r\n2;6\r\n',{delimiter:'auto'});
 assert.equal(d.delimiter,';');assert.equal(d.records[1].note,'two\nlines');
 assert.deepEqual(d.errors.map(e=>e.row),[5]);assert.deepEqual(d.rowNumbers,[2,3,5]);
 assert.deepEqual(d.validRows,[true,true,false]);
 const blank=hub.parseCSV('\ufeff\n\ntime;value\n0;2\n;\n1;3',{delimiter:'auto'});
 assert.equal(blank.delimiter,';');assert.equal(blank.records.length,3);assert.deepEqual(blank.rowNumbers,[4,5,6]);
});

test('AT-01 malformed quote syntax and duplicate column names block all dedicated routes',()=>{
 for(const csv of ['t_s,lat_deg,lon_deg\n0,"35"oops,129','t_s,lat_deg,lon_deg\n0,35"oops,129','t_s,lat_deg,lon_deg\n0,"35,129','t_s,lat_deg,lon_deg,lat_deg\n0,35,129,36']){
  const d=hub.parseCSV(csv);assert.ok(d.errors.length,csv);
  for(const route of Object.values(ROUTES))assert.equal(routeDecision({...d,profile:hub.detectProfile(d.headers),dataset_id:'sha256:test'},route).allowed,false);
 }
});

test('AT-01 recognized but unmapped dedicated schemas remain available as tables and block dispatch',async()=>{
 for(const csv of ['t_s;lat_deg;lon_deg\n0;35;129','t_s,lat_deg,lon_deg\n0,35,129','mmsi,value\n440123456,3']){
  const d=await hub.inspectCSVFile(new File([csv],'unmapped.csv'));
  assert.ok(d.mappingErrors?.length);assert.ok(d.records.length);
  for(const route of Object.values(ROUTES))assert.equal(routeDecision(d,route).allowed,false);
 }
});

test('AT-01 explicit numeric chart mapping plots only finite valid source rows with real values and stable axes',async()=>{
 const chart=await import('../flight-gateway/ui/data-hub-chart.js');
 const d=hub.parseCSV('time,value,note\n0,-3,first\n1,0,second\n2,,missing\n3,no,bad\n4,9,good\n5,12\n6,Infinity,bad');
 assert.deepEqual(chart.numericColumns(d),['time','value']);
 const m=chart.buildNumericChart(d,{x:'time',y:'value',xLabel:'Elapsed',xUnit:'s',yLabel:'Temperature',yUnit:'°C'});
 assert.deepEqual(m.points.map(p=>[p.x,p.y,p.row]),[[0,-3,2],[1,0,3],[4,9,6]]);assert.equal(m.excludedRows,4);
 assert.deepEqual(m.xDomain,[0,4]);assert.deepEqual(m.yDomain,[-3,9]);
 const svg=chart.numericChartMarkup(m);assert.match(svg,/Elapsed \(s\)/);assert.match(svg,/Temperature \(°C\)/);
 assert.equal((svg.match(/data-source-row=/g)||[]).length,3);assert.match(svg,/data-x="4" data-y="9"/);
 assert.equal(svg,chart.numericChartMarkup(m));assert.ok(!/NaN/.test(svg));
 const none=chart.buildNumericChart(d,{x:'note',y:'value'});assert.equal(none.points.length,0);assert.match(none.warning,/numeric/i);
 const single=chart.buildNumericChart(hub.parseCSV('a,b\n2,4'),{x:'a',y:'b',yLabel:'<script>bad</script>'});
 assert.deepEqual(single.xDomain,[1.9,2.1]);assert.deepEqual(single.yDomain,[3.8,4.2]);
 assert.match(chart.numericChartMarkup(single),/&lt;script&gt;/);assert.doesNotMatch(chart.numericChartMarkup(single),/<script>/);
});

test('AT-03/34 original Flight and Denmark remain byte-identified and recognized after auto parsing',async()=>{
 for(const [filename,rows,profile] of [['flight_3min.csv',1358,'FLIGHT'],['Denmark_AIS_Routes_2026_10_16_24H.csv',43200,'AIS']]){
  const bytes=await readFile(new URL('../verification/fixtures/'+filename,import.meta.url));
  assert.equal(typeof hub.inspectCSVFile,'function');
  const d=await hub.inspectCSVFile(new File([bytes],filename),{delimiter:'auto'});
  assert.equal(d.records.length,rows);assert.equal(d.profile,profile);assert.equal(d.errors.length,0);
  assert.equal(d.sha,await hub.fileSha256(new File([bytes],filename)));
 }
});
