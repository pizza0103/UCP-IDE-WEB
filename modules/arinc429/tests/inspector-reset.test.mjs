import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
const script=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8'),start=script.indexOf('function renderBitInspector()'),end=script.indexOf('\nfunction ',start+1);
assert.ok(start>=0&&end>start);
for(const inspect of [null,{v:{word:null}}])test(`empty inspector removes prior raw HEX and tooltip: ${inspect===null?'reset':'no decoded word'}`,()=>{
 let removed=false,title='Previous received word 0xE76E0113';
 const secondary={remove(){removed=true;}},host={parentNode:{querySelector:s=>{assert.equal(s,'[data-rx-hex-secondary]');return secondary;}},removeAttribute:name=>{assert.equal(name,'title');title=null;}};
 vm.runInNewContext(script.slice(start,end)+';renderBitInspector();',{state:{inspect},$:id=>{assert.equal(id,'inspectHex');return host;}});
 assert.equal(removed,true,'Old raw word must not survive reset');assert.equal(title,null,'Old raw word tooltip must not survive reset');
});
