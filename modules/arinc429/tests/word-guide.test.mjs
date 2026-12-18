import test from 'node:test';
import assert from 'node:assert/strict';
import {buildWordGuide} from '../src/word-guide.mjs';
import {encodeBnr,encodeBcd,injectBitFlip,injectTwoBitFlip} from '../src/training-engine.mjs';

test('BNR 32-bit field widths sum exactly 32, in teaching order',()=>{
 const tx=encodeBnr({label:'312',value:245.5,resolution:1/16,ssm:3,sdi:0});
 const g=buildWordGuide(tx,tx);
 assert.deepEqual(g.groups.map(x=>x.id),['LABEL','SDI','DATA','SSM','PARITY']);
 assert.deepEqual(g.groups.map(x=>x.width),[8,2,19,2,1]);
 assert.equal(g.groups.reduce((n,x)=>n+x.binary.length,0),32);
 assert.equal(g.groups[0].extra.includes('8진수'),true);
 assert.equal(g.raw32.length,32);
 assert.equal(g.onWire.length,32);
 assert.equal(g.rxOdd,true);
 assert.equal(g.receiverAccept,true);
 assert.deepEqual(g.changed,[]);
});
test('wire order starts with label bit 8 and ends with parity bit 32',()=>{
 const tx=encodeBnr({label:'312',value:245.5,resolution:1/16});
 const g=buildWordGuide(tx,tx);
 assert.equal(g.onWire.slice(0,8),g.groups[0].binary);
 assert.equal(g.onWire.at(-1),g.groups.at(-1).binary);
 assert.equal(g.groups[3].binary,'11');
});
test('one bit flipped is rejected by odd parity and compared to TX',()=>{
 const tx=encodeBnr({label:'312',value:245.5,resolution:1/16});
 const g=buildWordGuide(tx,injectBitFlip(tx,11));
 assert.equal(g.rxOdd,false);assert.equal(g.receiverAccept,false);assert.deepEqual(g.changed,[11]);assert.equal(g.undetectedTwoBit,false);
});
test('two bit flipped can pass parity; reference comparison is NOT receiver detection',()=>{
 const tx=encodeBnr({label:'312',value:245.5,resolution:1/16});
 const g=buildWordGuide(tx,injectTwoBitFlip(tx,11,12));
 assert.equal(g.rxOdd,true);assert.equal(g.undetectedTwoBit,true);assert.deepEqual(g.changed,[11,12]);
});
test('BCD example uses its own SSM semantics, never BNR normal status labels',()=>{
 const tx=encodeBcd({label:'120',value:-12.3,resolution:0.1,ssm:3});
 const g=buildWordGuide(tx,tx);
 assert.equal(g.groups[3].binary,'11');
 assert.notEqual(g.groups[3].extra,'NORMAL OPERATION');
});
