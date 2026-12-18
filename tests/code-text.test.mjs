// Checks the source-text helper: layout spaces go, strings, templates, comments and regexes stay.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compactCode, codeText} from './code-text.mjs';

test('formatted code compacts back to the original one-line form', () => {
  const formatted = "button.onclick = () => {\n  stopPlayback();\n  const x = a ? { ok: true } : null;\n};";
  assert.equal(compactCode(formatted), 'button.onclick=()=>{stopPlayback();const x=a?{ok:true}:null;};');
});
test('strings, templates, comments and regexes are kept exactly', () => {
  const src = "const s = 'RS-232 실습 CSV', t = `a  ${b}  c`; // keep  this\nconst r = /a b/g;";
  assert.equal(compactCode(src), "const s='RS-232 실습 CSV',t=`a  ${b}  c`;// keep  this\nconst r=/a b/g;");
});
test('only formatted JavaScript files are compacted', () => {
  assert.equal(codeText('a { b: c }', 'x.css'), 'a { b: c }');
  assert.equal(codeText('a = 1', 'ui/shell.js'), 'a = 1');
  assert.equal(codeText('a = 1', 'modules/rs232/uart-lab.js'), 'a=1');
  assert.equal(codeText('a = 1', 'flight-gateway/index.js'), 'a=1');
  assert.equal(compactCode("import { a } from './a.js';"), "import{a}from './a.js';");
});
test('templates inside ${} of another template are handled', () => {
  const src = "x = `<b>${ok ? `yes ${n} items` : 'no'} · done</b>`;\nconst y = 1;";
  assert.equal(compactCode(src), "x=`<b>${ok?`yes ${n} items`:'no'} · done</b>`;const y=1;");
});
