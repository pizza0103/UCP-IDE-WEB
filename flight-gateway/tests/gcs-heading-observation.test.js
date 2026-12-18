import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const src=codeText(readFileSync(new URL('../ui/flight-map.js',import.meta.url),'utf8'),new URL('../ui/flight-map.js',import.meta.url));
test('live heading is read from independently validated attitude signal',()=>{
 assert.match(src,/const heading=valid\(a\)&&Number\.isFinite\(a\.signal\.HEADING\)\?a\.signal\.HEADING:null/);
 assert.doesNotMatch(src,/Number\.isFinite\(a\.HEADING\)/);
});
test('valid GNSS position remains visible even when attitude heading is unavailable',()=>{
 assert.match(src,/markerElement\.style\.display=s\.mode==='2d'\?'block':'none'/);
 assert.match(src,/aircraftShape\.style\.display=directional\?'block':'none'/);
 assert.match(src,/dot\.style\.display=directional\?'none':'block'/);
 assert.match(src,/s\.marker\.setRotation\(directional\?displayHeading:0\)/);
});
test('history direction never inherits live heading when history heading missing',()=>{
 assert.match(src,/const displayHeading=s\.historyPinned\?pastAtt\?\.validity==='VALID'/);
 assert.match(src,/pastAtt\.signal\?\.HEADING\)\?pastAtt\.signal\.HEADING:null:heading/);
});
