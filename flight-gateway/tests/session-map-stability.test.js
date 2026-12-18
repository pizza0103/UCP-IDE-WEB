import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {shouldDisplay2DPosition} from '../ui/flight-map.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const mapSource=codeText(readFileSync(new URL('../ui/flight-map.js',import.meta.url),'utf8'),new URL('../ui/flight-map.js',import.meta.url));
const entrySource=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
test('3D pose absence never hides real GNSS-only position',()=>{
 assert.equal(shouldDisplay2DPosition('2d',null),true);
 assert.equal(shouldDisplay2DPosition('3d',null),true);
 assert.equal(shouldDisplay2DPosition('3d',{lon:127,lat:37,altitude:100}),false);
});
test('Flight map receives the actual session identity',()=>{
 assert.match(entrySource,/currentSession\?\.session_id\?\?null\);/);
 assert.match(mapSource,/updateFlightMap\(node,frames,sourceLabel='CAN RX',telemetry=null,sessionId=null\)/);
});
test('history cursor and cached GNSS frames reset at session boundary',()=>{
 assert.match(mapSource,/if\(sessionId!==null&&s\.sessionId!==sessionId\)/);
 assert.match(mapSource,/stopHistoryPlayback\(s\);s\.sessionId=sessionId;s\.historyPinned=false/);
 assert.match(mapSource,/s\.lastFrameCount=null;s\.lastFrameIdentity=null;s\.lastFramesReference=null/);
});
