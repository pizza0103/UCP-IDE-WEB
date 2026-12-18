import test from 'node:test';
import assert from 'node:assert/strict';
import {describe1553Word} from '../binary-view.mjs';
const describe=(kind,value,parity)=>describe1553Word({kind,value,parity});

test('COMMAND 0x2821 BC→RT5, 16 bits and correct field values',()=>{
 const x=describe('COMMAND',0x2821,1);
 assert.equal(x.rawBinary,'0010100000100001');
 assert.deepEqual(x.groups.map(g=>g.value),[5,0,1,1]);
 assert.deepEqual(x.groups.map(g=>g.width),[5,1,5,5]);
 assert.equal(x.parityValid,true);
 assert.equal(x.bits.length,16);
 assert.deepEqual(x.bits.map(b=>b.position),Array.from({length:16},(_,i)=>15-i));
});
test('MODE_SYNC 0x2C01 is T/R=1, SA=0, Mode Code 1',()=>{
 const x=describe('COMMAND',0x2C01,1);
 assert.deepEqual(x.groups.map(g=>g.value),[5,1,0,1]);
 assert.equal(x.groups[3].label,'Mode Code');
 assert.equal(x.parityValid,true);
});
test('STATUS 0x2800 RT5 has no status flags, 3 reserved bits zero',()=>{
 const x=describe('STATUS',0x2800,1);
 assert.equal(x.groups[0].value,5);
 assert.equal(x.groups.length,10);
 assert.equal(x.groups.find(g=>g.type==='reserved').binary,'000');
 assert.equal(x.groups.filter(g=>g.type==='flag').every(g=>g.value===0),true);
 assert.equal(x.parityValid,true);
});
test('STATUS bit10 is Message Error, bit3 is Busy',()=>{
 const x=describe('STATUS',0x2c08,1);
 assert.equal(x.groups.find(g=>g.label==='Message Error').value,1);
 assert.equal(x.groups.find(g=>g.label==='Busy').value,1);
 assert.equal(x.bits.find(b=>b.position===10).role,'Message Error');
 assert.equal(x.bits.find(b=>b.position===3).role,'Busy');
});
test('DATA 0x55AA is independent 16-bit information without assumed unit',()=>{
 const x=describe('DATA',0x55AA,1);
 assert.equal(x.rawBinary,'0101010110101010');
 assert.equal(x.groups.length,1);
 assert.match(x.groups[0].description,/장비별 정의/);
 assert.equal(x.bits.find(b=>b.position===15).value,0);
 assert.equal(x.bits.find(b=>b.position===14).value,1);
 assert.equal(x.parityValid,true);
});
test('Parity bit is separate, and invalid parity is shown',()=>{
 assert.equal(describe('DATA',0x55AA,0).parityValid,false);
});
test('Command count zero means 32 data words, not zero words',()=>{
 const x=describe('COMMAND',0x2820,0);
 assert.match(x.groups[3].description,/32개/);
});
test('Reserved status bits are visible, not silently discarded',()=>{
 const x=describe('STATUS',0x28E0,1);
 assert.equal(x.groups.find(g=>g.type==='reserved').binary,'111');
});
test('Reject invalid inputs',()=>{
 for(const word of [{kind:'BAD',value:0,parity:1},{kind:'DATA',value:-1,parity:1},{kind:'DATA',value:0x10000,parity:1},{kind:'COMMAND',value:0,parity:4}]){
  assert.throws(()=>describe1553Word(word),RangeError);
 }
});
