import test from 'node:test';
import assert from 'node:assert/strict';
import {
 LAB_ICD,labelToNumber,numberToLabel,countOnes,withOddParity,buildWord,parseHex,decodeWord,
 encodeBnr,decodeBnr,encodeBcd,decodeBcd,ssmDescription,interpret,wireBits,timingPlan,injectBitFlip,injectTwoBitFlip
} from '../src/training-engine.mjs';

test('labels round-trip all 256 octal labels',()=>{
 for(let i=0;i<256;i++) assert.equal(labelToNumber(numberToLabel(i)),i);
 for(const bad of ['400','38A','9','038', '3 7','']) assert.throws(()=>labelToNumber(bad));
 assert.throws(()=>numberToLabel(256));
});
test('32-bit canonical layout: label/SDI/data/SSM/parity',()=>{
 const w=decodeWord(buildWord({label:'310',sdi:2,data:0x34567,ssm:3}));
 assert.deepEqual([w.label,w.sdi,w.data,w.ssm,w.parityValid],['310',2,0x34567,3,true]);
 assert.equal(w.bits.length,32);
});
test('odd parity across all 32 individual bit flips',()=>{
 for(const raw of [0,0x7fffffff,buildWord({label:'312',data:1337}),encodeBcd({label:'120',value:123.4,resolution:0.1})]){
   const good=withOddParity(raw&0x7fffffff);
   assert.equal(countOnes(good)%2,1);
   for(let bit=1;bit<=32;bit++) assert.equal(decodeWord(injectBitFlip(good,bit)).parityValid,false);
 }
});
test('bad hex, data, SDI, parity inputs fail closed',()=>{
 for(const x of ['xyz','CAFEBABE0','1234567','0xGGGGGGGG']) assert.throws(()=>parseHex(x));
 assert.equal(parseHex('0x603D60CA'),0x603D60CA);
 for(const x of [-1,2**32]) assert.throws(()=>decodeWord(x));
 assert.throws(()=>buildWord({label:'312',data:0x80000}));
 assert.throws(()=>buildWord({label:'312',sdi:4}));
 assert.throws(()=>withOddParity(-1));
});
test('BNR signed 19-bit fractional practice roundtrips',()=>{
 for(const v of [-150.25,-1,0,1,150.25,-16384,16383.9375]){
   const raw=encodeBnr({label:'312',value:v,resolution:1/16});
   assert.equal(decodeBnr(raw,1/16),v);
   assert.equal(decodeWord(raw).ssm,3);
 }
 assert.throws(()=>encodeBnr({label:'312',value:9999999,resolution:1}));
});
test('BNR uses bit29 sign and type-specific SSM interpretations',()=>{
 const w=decodeWord(encodeBnr({label:'312',value:-1,resolution:1}));
 assert.equal((w.data>>>18)&1,1);
 assert.equal(ssmDescription('BNR',0),'FAILURE_WARNING');
 assert.equal(ssmDescription('BNR',3),'NORMAL_OPERATION');
 for(const ssm of [0,1,2]){
   const raw=encodeBnr({label:'312',value:245.5,resolution:1/16,ssm});
   const i=interpret(raw); assert.equal(i.accepted,false); assert.equal(i.value,null);
 }
});
test('BCD training profile 5 decimal digits and top 3-bit digit',()=>{
 for(const v of [0,1.2,50,7999.9]){
   const w=decodeWord(encodeBcd({label:'120',value:v,resolution:0.1}));
   const data=decodeBcd(w,0.1);
   assert.equal(data.valid,true);
   assert.ok(Math.abs(data.value-v)<1e-6);
   assert.equal(w.ssm,0);
 }
 const max=decodeWord(encodeBcd({label:'120',value:79999,resolution:1}));
 assert.equal((max.data>>>16)&7,7);
 assert.deepEqual(decodeBcd(max,1).digits,[7,9,9,9,9]);
 assert.throws(()=>encodeBcd({label:'120',value:80000,resolution:1}));
});
test('BCD SSM is sign/direction, not BNR normal status',()=>{
 const neg=encodeBcd({label:'121',value:-12.3,resolution:0.1});
 assert.equal(decodeWord(neg).ssm,3);
 assert.ok(Math.abs(interpret(neg).value+12.3)<1e-6);
 assert.equal(ssmDescription('BCD',0),'POSITIVE');
 assert.equal(ssmDescription('BCD',3),'NEGATIVE');
 assert.throws(()=>encodeBcd({label:'121',value:-1,ssm:0}));
 assert.throws(()=>encodeBcd({label:'121',value:1,ssm:3}));
 for(const ssm of [1,2]){
   const raw=encodeBcd({label:'120',value:22.5,resolution:0.1,ssm});
   const i=interpret(raw);assert.equal(i.accepted,false);assert.equal(i.value,null);
 }
});
test('invalid BCD nibble is rejected even with valid parity',()=>{
 const word=buildWord({label:'120',data:0x000A,ssm:0});
 assert.equal(decodeWord(word).parityValid,true);
 assert.equal(decodeBcd(word).valid,false);
 assert.equal(interpret(word).status,'INVALID_BCD_DIGIT');
 assert.equal(interpret(word).value,null);
});
test('unmapped and parity error gate values',()=>{
 const unknown=buildWord({label:'377',data:123});
 assert.equal(interpret(unknown).status,'UNMAPPED');
 assert.equal(interpret(unknown).value,null);
 const bad=injectBitFlip(encodeBnr({label:'312',value:245.5,resolution:1/16}),1);
 assert.equal(interpret(bad).status,'PARITY_ERROR');
 assert.equal(interpret(bad).accepted,false);
});
test('wire bits: bit8 first through bit1, then bit9..32',()=>{
 const raw=buildWord({label:'001',sdi:3,data:1,ssm:3});
 const b=wireBits(raw);
 assert.equal(b.length,32);
 assert.deepEqual(b.slice(0,8),[0,0,0,0,0,0,0,1]);
 assert.deepEqual(b.slice(8,10),[1,1]);
 assert.equal(b[31],(raw>>>31)&1);
});
test('ideal timing 100kbps and 12.5kbps plus >=4 bit gap',()=>{
 const raw=encodeBnr({label:'312',value:100,resolution:1/16});
 for(const [rate,bitUs,cycleUs] of [[100000,10,360],[12500,80,2880]]){
   const t=timingPlan(raw,{rate});
   assert.deepEqual([t.bitUs,t.wordUs,t.gapUs,t.cycleUs,t.segments.length],[bitUs,bitUs*32,bitUs*4,cycleUs,65]);
   assert.equal(t.segments[0].v,t.bits[0]?10:-10);
   assert.equal(t.segments[1].v,0);
   assert.equal(t.segments.at(-1).v,0);
   assert.equal(t.physicalVerified,false);
 }
 for(const gapBits of [0,3,3.5,129])assert.throws(()=>timingPlan(raw,{gapBits}));
 assert.throws(()=>timingPlan(raw,{rate:50000}));
});
test('two-bit corruption parity misses fault (do NOT call it validated data)',()=>{
 const raw=encodeBnr({label:'312',value:245.5,resolution:1/16});
 const bad=injectTwoBitFlip(raw,11,12);
 assert.notEqual(bad,raw);
 assert.equal(decodeWord(bad).parityValid,true);
 assert.notEqual(interpret(bad).value,interpret(raw).value);
 assert.equal(interpret(bad).accepted,true); // limitation of parity-only receiver, not proof of source integrity.
 assert.throws(()=>injectTwoBitFlip(raw,11,11));
 assert.throws(()=>injectBitFlip(raw,0));
});
