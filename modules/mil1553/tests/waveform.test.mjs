import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWord,makeMessage,MODELS,injectFault} from '../core.mjs';
import {encodeManchesterWord,decodeManchesterWord,HALF_BIT_US,WORD_TIME_US,HALF_BITS_PER_WORD} from '../waveform.mjs';

test('1553B word is 3us sync + 16 data bits + parity at 1Mbps',()=>{
 const x=encodeManchesterWord(createWord('COMMAND',0x2821,'BC'));
 assert.equal(x.levels.length,40);assert.equal(HALF_BIT_US,0.5);assert.equal(WORD_TIME_US,20);assert.equal(HALF_BITS_PER_WORD,40);
});
test('COMMAND and STATUS sync is +1.5us then -1.5us',()=>{
 for(const kind of ['COMMAND','STATUS'])assert.deepEqual(encodeManchesterWord(createWord(kind,0x2821,'BC')).levels.slice(0,6),[1,1,1,-1,-1,-1]);
});
test('DATA sync is -1.5us then +1.5us',()=>{
 assert.deepEqual(encodeManchesterWord(createWord('DATA',0x55aa,'BC')).levels.slice(0,6),[-1,-1,-1,1,1,1]);
});
test('Manchester 1 is positive->negative; 0 is negative->positive',()=>{
 const s=encodeManchesterWord(createWord('DATA',0x8000,'BC')).levels;
 assert.deepEqual(s.slice(6,10),[1,-1,-1,1]);
});
test('0x2821, 0x55AA, 0x2800 waveform independently decoded',()=>{
 const ws=makeMessage(MODELS.BC_TO_RT,{rt:5,sa:1,data:[0x55aa]}).words;
 assert.deepEqual(ws.map(w=>w.value),[0x2821,0x55aa,0x2800]);
 for(const w of ws){const result=decodeManchesterWord(encodeManchesterWord(w).levels);assert.equal(result.ok,true);assert.equal(result.value,w.value);assert.equal(result.parity,w.parity);assert.equal(result.syncType,w.sync);}
});
test('decode uses only samples, not original word kind/sender',()=>{
 const w=createWord('DATA',0x1234,'RT5'); const levels=encodeManchesterWord(w).levels;
 const out=decodeManchesterWord(levels);
 assert.equal(out.syncType,'DATA');assert.equal(out.value,0x1234);assert.equal('kind' in out,false);
});
test('invalid sync is detected without referring to the injected fault',()=>{
 const levels=[...encodeManchesterWord(createWord('DATA',0x55aa,'BC')).levels];levels[0]*=-1;
 const out=decodeManchesterWord(levels);assert.equal(out.ok,false);assert.ok(out.errors.includes('SYNC_ERROR'));
});
test('invalid Manchester half-bit transition is detected',()=>{
 const levels=[...encodeManchesterWord(createWord('DATA',0x55aa,'BC')).levels];levels[7]=levels[6];
 const out=decodeManchesterWord(levels);assert.ok(out.errors.includes('MANCHESTER_ERROR'));
});
test('incorrect parity is detected even with valid Manchester transitions',()=>{
 const w=createWord('DATA',0x55aa,'BC');const levels=encodeManchesterWord({...w,parity:w.parity^1}).levels;
 assert.deepEqual(decodeManchesterWord(levels).errors,['PARITY_ERROR']);
});
test('valid-parity wrong data can pass the word-level physical model',()=>{
 const message=makeMessage(MODELS.BC_TO_RT,{rt:5,sa:1,data:[0x55aa]});
 const changed=injectFault(message,'DATA_VALID_PARITY');const badData=changed.words.find(w=>w.kind==='DATA');
 const rx=decodeManchesterWord(encodeManchesterWord(badData).levels);
 assert.equal(rx.ok,true);assert.notEqual(rx.value,0x55aa);
});
test('sync-corrupted word is classified by received sync, not by original kind',()=>{
 const message=makeMessage(MODELS.BC_TO_RT,{rt:5,sa:1,data:[0x55aa]});
 const changed=injectFault(message,'SYNC_ERROR').words.find(w=>w.kind==='DATA');
 const decoded=decodeManchesterWord(encodeManchesterWord(changed).levels);
 assert.equal(decoded.syncType,'CMD/STATUS');assert.equal(decoded.value,0x55aa);assert.equal(decoded.ok,true);
 // Without message context, valid CMD/STATUS sync plus bits is an *ambiguous* word,
 // not intrinsically a waveform decoding error. The higher layer detects mismatch.
});
test('malformed samples fail closed',()=>{
 assert.equal(decodeManchesterWord([]).ok,false);assert.equal(decodeManchesterWord(new Array(40).fill(0)).ok,false);
 assert.throws(()=>encodeManchesterWord({value:0x10000,parity:1,sync:'DATA'}),TypeError);
});
test('roundtrip 512 representative 16-bit values for both sync patterns',()=>{
 for(let v=0;v<65536;v+=127){
  for(const kind of ['DATA','COMMAND']){
   const word=createWord(kind,v,'BC');const result=decodeManchesterWord(encodeManchesterWord(word).levels);
   assert.equal(result.ok,true);assert.equal(result.value,v);
  }
 }
});
