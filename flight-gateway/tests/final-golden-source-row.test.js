import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {FlightSimulator} from '../core/simulator.js';import {DirectDBCSimulator} from '../core/direct-dbc-simulator.js';import {parseFlightCSV} from '../data/flight-csv-parser.js';
import {encode} from '../gateway/dbc-codec.js';
const read=name=>readFileSync(new URL('../../verification/fixtures/'+name,import.meta.url),'utf8');
test('Gateway and Direct each match independent Python parsed-DBC vector on the exact source row',()=>{
 const rows=parseFlightCSV(read('flight_3min.csv')),reference=JSON.parse(read('independent-golden.json'));
 const expected=new Map(reference.vectors.map(x=>[`${x.sourceRow}:${x.id}`,x]));
 for(const Sim of [FlightSimulator,DirectDBCSimulator]){
  const sim=new Sim(rows).runAll();assert.equal(sim.frames.length,expected.size,Sim.name);
  for(const f of sim.frames){const e=expected.get(`${f.sourceRow}:${f.id}`);assert.ok(e,`${Sim.name} missing ${f.sourceRow}:${f.id}`);assert.equal(f.sourceUs,e.sourceUs);assert.deepEqual(f.bytes,e.bytes,`${Sim.name} source row ${f.sourceRow}, ID ${f.id}`);assert.equal(f.crc,e.crc15,'Independent polynomial division CRC');assert.equal(f.delivered,true);}
 }
});
test('DBC signed/unsigned raw limits, reserved bits and half-even rounding match independent Python vectors',()=>{
 for(const row of JSON.parse(read('independent-boundaries.json'))){if(row.rejected)assert.throws(()=>encode(row.id,row.values),/outside DBC raw range/);else assert.deepEqual(encode(row.id,row.values),row.bytes,JSON.stringify(row.values));}
});
