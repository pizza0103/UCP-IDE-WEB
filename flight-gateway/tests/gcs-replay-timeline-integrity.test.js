import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {formatFlightReplayPosition} from '../ui/flight-history.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

test('CSV source replay clock is not confused with selected RX history timestamp',()=>{
 const replay={index:50,rows:Array(100).fill(null),simUs:12000000};
 const history={position:{timeUs:3000000}};
 const label=formatFlightReplayPosition(replay,history);
 assert.match(label,/RX HISTORY 00:03.000/);
 assert.match(label,/SOURCE ROW 50 \/ 100/);
 assert.match(label,/SOURCE T 12.00 s/);
 assert.doesNotMatch(label,/SOURCE T 3.00 s/);
});
test('live source row and missing replay never invent timestamps',()=>{
 assert.equal(formatFlightReplayPosition(null,null),'ROW — / — · SOURCE T —');
 assert.equal(formatFlightReplayPosition({index:0,rows:[{}],simUs:0},null),'SOURCE ROW 0 / 1 · SOURCE T 0.00 s');
 assert.equal(formatFlightReplayPosition({index:0,rows:[],simUs:NaN},{position:{timeUs:NaN}}),'SOURCE ROW 0 / 0 · SOURCE T —');
});
test('source and RX history position label updates after GCS first mount',()=>{
 const src=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
 const mount=src.indexOf('root.innerHTML=basic()');
 const position=src.indexOf('positionLabel.textContent=formatFlightReplayPosition(playback,selection)',mount);
 const paint=src.indexOf('paintFlightInstruments(root)',mount);
 assert.ok(mount>0&&position>mount&&paint>position);
});
