import test from 'node:test';
import assert from 'node:assert/strict';
import {DiagnosticRegistry} from '../ui/diagnostic-core.js';
test('preserve an old diagnostic session when playback is reset',()=>{
 const r=new DiagnosticRegistry();
 r.ingestCAN({sessionId:'s1',frames:[{id:0x101,errors:[{type:'CRC_ERROR'}]}]});
 assert.equal(r.archiveSession('s1'),1);
 r.ingestCAN({sessionId:'s1',frames:[]});
 assert.equal(r.summary('CAN').total,1);
 assert.equal(r.summary('CAN').checked,1);
 assert.match(r.getAll('CAN')[0].session,/보관/);
});
