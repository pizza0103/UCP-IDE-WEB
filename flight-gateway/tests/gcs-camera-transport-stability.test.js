import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {receivedTrackFitBounds} from '../ui/flight-map.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

test('antimeridian fit bounds stay narrow without changing received positions',()=>{
 const received=[[179.999,36],[-179.999,36.0001],[-179.998,36.0002]];
 const source=JSON.stringify(received);
 const bounds=receivedTrackFitBounds(received);
 assert.ok(bounds[1][0]-bounds[0][0]<0.01);
 assert.deepEqual(bounds,[[179.999,36],[180.002,36.0002]]);
 assert.equal(JSON.stringify(received),source);
});
test('fit bounds reject invalid lat/lon and empty samples',()=>{
 assert.equal(receivedTrackFitBounds([]),null);
 assert.deepEqual(receivedTrackFitBounds([[400,0],[127,37],[NaN,31]]),[[127,37],[127,37]]);
});
test('ordinary track bounds and westbound antimeridian are continuous',()=>{
 assert.deepEqual(receivedTrackFitBounds([[127,37],[127.4,36.8]]),[[127,36.8],[127.4,37]]);
 const b=receivedTrackFitBounds([[-179.9,0],[179.9,1]]);
 assert.ok(b[1][0]-b[0][0]<1);
});
test('first GCS mount reconciles transport controls after building DOM',()=>{
 const src=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
 const mount=src.indexOf('root.innerHTML=basic()');
 const wire=src.indexOf('wireG9Transport()',mount);
 const update=src.indexOf('updateG9Transport()',wire);
 assert.ok(mount>0&&wire>mount&&update>wire);
 assert.ok(update<src.indexOf('paintFlightInstruments(root)',mount));
});
