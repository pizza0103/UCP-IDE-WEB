import test from 'node:test';
import assert from 'node:assert/strict';
import {EXAMPLE_GROUND_SPEED_WORD,parseBinaryWord,fieldBitsFromWord,composeFieldWord,decodeTeachingWord,bitsOf} from '../src/word-input.mjs';
import {encodeBcd,injectBitFlip,injectTwoBitFlip,countOnes} from '../src/training-engine.mjs';

// Label 312(8진) = 11001010 with bit 1 as MSB, so bits 8..1 of the word read 01010011 (byte 0x53).
test('independent known vector: 312 octal BNR 245.5 kt is 0x603D6053',()=>{
 assert.equal(EXAMPLE_GROUND_SPEED_WORD,0x603d6053);
 const result=decodeTeachingWord(parseBinaryWord('01100000001111010110000001010011'));
 assert.equal(result.reading.value,245.5);
 assert.equal(result.word.label,'312');
 assert.equal(result.components.label,'11001010');
 assert.equal(result.components.data.length,19);
 assert.equal(result.calculation.includes('3928'),true);
 assert.equal(result.calculation.includes('0.0625'),true);
 assert.equal(result.ones%2,1);
});
test('field input -> 32 bit -> decode => round trip from raw bits, auto odd parity',()=>{
 const fields=fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
 const composed=composeFieldWord({...fields,parity:'1'},{autoParity:true});
 assert.equal(composed,EXAMPLE_GROUND_SPEED_WORD);
 assert.equal(countOnes(composed)%2,1);
 assert.deepEqual(fieldBitsFromWord(composed),fields);
});
test('manual odd parity error stays invalid, never auto repaired',()=>{
 const fields=fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
 const corrupted=composeFieldWord({...fields,parity:fields.parity==='0'?'1':'0'},{autoParity:false});
 assert.equal(corrupted,injectBitFlip(EXAMPLE_GROUND_SPEED_WORD,32));
 const result=decodeTeachingWord(corrupted);
 assert.equal(result.reading.accepted,false);
 assert.equal(result.reading.status,'PARITY_ERROR');
});
test('1 bit DATA corruption detectable; 2 bit DATA corruption not detected by odd parity',()=>{
 const one=decodeTeachingWord(injectBitFlip(EXAMPLE_GROUND_SPEED_WORD,11));
 const two=decodeTeachingWord(injectTwoBitFlip(EXAMPLE_GROUND_SPEED_WORD,11,12));
 assert.equal(one.word.parityValid,false);
 assert.equal(one.reading.accepted,false);
 assert.equal(two.word.parityValid,true);
 assert.equal(two.reading.accepted,true);
 assert.notEqual(two.reading.value,245.5);
});
test('unknown label keeps valid parity but never invents units or values',()=>{
 const fields=fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
 fields.label='00000000';
 const raw=composeFieldWord(fields);
 const result=decodeTeachingWord(raw);
 assert.equal(result.word.parityValid,true);
 assert.equal(result.reading.status,'UNMAPPED');
 assert.equal(result.reading.accepted,false);
 assert.equal(result.reading.value,null);
 assert.equal(result.calculation.includes('추측하지 않습니다'),true);
});
test('bad bits and wrong length are rejected',()=>{
 for(const bits of ['1010','2'.repeat(32),'0'.repeat(31),'0'.repeat(33),'0b'+'0'.repeat(32),'']){
  assert.throws(()=>parseBinaryWord(bits));
 }
 const fields=fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
 for(const [key,bad] of [['label','111'],['sdi','222'],['data','0'.repeat(18)],['ssm','111'],['parity','01']]){
  assert.throws(()=>composeFieldWord({...fields,[key]:bad},{autoParity:false}));
 }
 assert.equal(parseBinaryWord('0110000000111101 0110000001010011'),EXAMPLE_GROUND_SPEED_WORD);
});
test('32-bit view is bit32 to bit1, label field is shown MSB (bit 1) first',()=>{
 assert.equal(bitsOf(EXAMPLE_GROUND_SPEED_WORD,32),'01100000001111010110000001010011');
 const g=fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
 assert.equal(g.label,'11001010');
 assert.equal(g.parity+g.ssm+g.data+g.sdi+[...g.label].reverse().join(''),bitsOf(EXAMPLE_GROUND_SPEED_WORD,32));
});
test('BCD training label 120 is decoded using BCD and its own sign SSM',()=>{
 const raw=encodeBcd({label:'120',value:-12.3,resolution:0.1,ssm:3});
 const result=decodeTeachingWord(raw);
 assert.equal(result.reading.accepted,true);
 assert.equal(result.reading.value,-12.3);
 assert.equal(result.spec.format,'BCD');
 assert.equal(result.calculation.includes('BCD'),true);
});
test('BNR abnormal SSM rejects value as valid even if parity is correct',()=>{
 const fields=fieldBitsFromWord(EXAMPLE_GROUND_SPEED_WORD);
 fields.ssm='00';
 const raw=composeFieldWord(fields);
 const r=decodeTeachingWord(raw);
 assert.equal(r.word.parityValid,true);
 assert.equal(r.reading.accepted,false);
 assert.equal(r.reading.status,'BNR_FAILURE_WARNING');
});
