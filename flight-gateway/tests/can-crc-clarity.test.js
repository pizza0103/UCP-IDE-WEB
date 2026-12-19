import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFrame} from '../can/frame.js';
import {formatCanCrc15,describeSelectedCanCrc,decorateCanPracticeMonitor} from '../ui/can-education-panel.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

test('Classical CAN CRC is a 15-digit binary string, including leading zero bits',()=>{
  assert.equal(formatCanCrc15(0), '000000000000000');
  assert.equal(formatCanCrc15(0x1095), '001000010010101');
  assert.equal(formatCanCrc15(0x4FAD), '100111110101101');
  assert.equal(formatCanCrc15(0x7FFF), '111111111111111');
  for(const v of [-1,0x8000,0.5,'0x1095',null,undefined,NaN])assert.equal(formatCanCrc15(v),'—');
});
test('CRC displayed for the frame is derived from the real CAN frame engine',()=>{
  const frame=createFrame(0x123,[0x55,0xAA]);
  assert.ok(Number.isInteger(frame.crc));
  const view=describeSelectedCanCrc(frame);
  assert.equal(view.bits,formatCanCrc15(frame.crc));
  assert.match(view.hex,/^0x[0-9A-F]{4}$/);
  assert.match(view.note,/송신기/);
  assert.equal(describeSelectedCanCrc(null).bits,'—');
});
test('CAN screen remains a DOM decorator: no bus engine edits, no destructive actions',()=>{
  const src=codeText(readFileSync(new URL('../ui/can-education-panel.js',import.meta.url),'utf8'),new URL('../ui/can-education-panel.js',import.meta.url));
  assert.match(src,/상세 관측 펼치기/);
  assert.match(src,/프레임 이력/);
  assert.match(src,/selectedFrame=null/);
  assert.match(src,/formatCanCrc15/);
  assert.equal(decorateCanPracticeMonitor(null,null,null),false);
  const entry=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
  assert.match(entry,/decorateCanPracticeMonitor\(el\('view-can'\),latestCanPractice/);
  assert.match(entry,/latestCanPractice:null,observedFrame\)/);
});
