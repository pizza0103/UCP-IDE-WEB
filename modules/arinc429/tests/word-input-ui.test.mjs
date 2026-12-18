import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {codeText} from '../../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const html=(name)=>codeText(readFileSync(new URL(`../${name}`,import.meta.url),'utf8'),new URL(`../${name}`,import.meta.url));
const script=codeText(readFileSync(new URL('../src/training.mjs',import.meta.url),'utf8'),new URL('../src/training.mjs',import.meta.url));
for(const name of ['workspace.html']){
 test(`${name}: user has raw/fields mode, 5 correct bit-field inputs, manual parity and decode`,()=>{
  const source=html(name);
  const ids=['arincInputByField','arincInputByRaw','arincFieldEditor','arincFieldLabel','arincFieldSdi',
   'arincFieldData','arincFieldSsm','arincFieldParity','arincAutoParity','arincRawInput',
   'arincWordPreview','arincDecodeWord','arincDecodeCalculation','arincWordGuide'];
  for(const id of ids){
   const occurrences=[...source.matchAll(new RegExp(`id="${id}"`,'g'))];
   assert.equal(occurrences.length,1,`need unique #${id}`);
  }
  for(const [id,width] of [['arincFieldLabel',8],['arincFieldSdi',2],['arincFieldData',19],['arincFieldSsm',2],['arincFieldParity',1]]){
   assert.match(source,new RegExp(`id="${id}"[^>]*maxlength="${width}"`));
  }
  assert.ok(source.indexOf('id="arincDecodeWord"')<source.indexOf('id="labSend"'));
  assert.ok(source.indexOf('id="labSend"')<source.indexOf('id="labHex"'));
  assert.ok(source.includes('arinc-legacy-encode'));
  assert.ok(source.includes('arincShowNasa'));
  assert.ok(source.includes('labFlip2'));
 });
}
test('UI logic calls pure raw word decoder and retains legacy encoder and parity errors',()=>{
 assert.ok(script.includes("from './word-input.mjs'"));
 assert.ok(script.includes('decodeTeachingWord(raw)'));
 assert.ok(script.includes("origin='USER_RX';tx=raw;compute(raw)"));
 assert.ok(script.includes("origin='TX'"));
 assert.ok(script.includes("autoParity.checked=false"));
 assert.ok(script.includes("parseBinaryWord(rawInput.value)"));
});
