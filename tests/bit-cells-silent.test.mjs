// Shared binary input (0 -> 1 -> P) and silent-error rules used by all four protocol labs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {NEXT,bitsValue,valueBits,cleanBits,allUnused} from '../modules/common/bit-cells.mjs';
import {rs232Silent,canSilent,arincSilent,silentVerdict} from '../modules/common/silent-fault.mjs';
import {parseBinaryCanDraft} from '../flight-gateway/ui/can-binary-editor.js';

const ones=n=>n.toString(2).split('').filter(c=>c==='1').length;

test('bit cells cycle 0 -> 1 -> P -> 0 and P is sent as 0', () => {
  assert.equal(NEXT['0'], '1'); assert.equal(NEXT['1'], 'P'); assert.equal(NEXT.P, '0');
  assert.equal(bitsValue('P1000011'), 0x43);
  assert.equal(valueBits(0xC3, 8), '11000011');
  assert.equal(cleanBits('0b11', 8), '00000011');
  assert.equal(cleanBits('2F', 8), null);
  assert.equal(cleanBits('111111111', 8), null);
  assert.ok(allUnused('PPPP')); assert.ok(!allUnused('PP0P'));
});

test('RS-232 silent error: 0xC3 arrives as 0x43 with parity still valid', () => {
  const r = rs232Silent(0xC3, 'MSB_LOSS', 8);
  assert.equal(r.sent, 0x43);
  const t = rs232Silent(0xC3, 'TWO_BIT', 8);
  assert.notEqual(t.sent, 0xC3);
  assert.equal(ones(t.sent) % 2, ones(0xC3) % 2, 'two flipped bits keep the parity of the ones count');
  assert.equal(rs232Silent(0xC3, 'NONE', 8).sent, 0xC3);
  assert.equal(silentVerdict(0xC3, 0x43, true), 'SILENT_DATA_ERROR');
  assert.equal(silentVerdict(0xC3, 0xC3, true), 'OK');
  assert.equal(silentVerdict(0xC3, 0x43, false), 'DETECTED');
});

test('CAN silent error changes DATA before CRC; normal mode leaves it alone', () => {
  assert.deepEqual(canSilent([1, 2], 'NONE').sent, [1, 2]);
  assert.deepEqual(canSilent([1, 2], 'PAYLOAD_BEFORE_CRC').sent, [0b00011001, 2]);
  assert.deepEqual(canSilent([], 'PAYLOAD_BEFORE_CRC').sent, []);
});

test('ARINC 429 silent error flips two DATA bits and keeps odd parity', () => {
  const word = 0b01100000001111010110000011001010;
  const sent = arincSilent(word).sent;
  assert.equal(ones(sent) % 2, ones(word) % 2);
  assert.equal((word ^ sent) >>> 0, 0b11 << 10);
});

test('CAN binary draft accepts P: P bits are 0, trailing all-P bytes are not sent', () => {
  const d = parseBinaryCanDraft('0010010001P', ['00000001', '0000001P', 'PPPPPPPP']);
  assert.deepEqual(d.bytes, [1, 2]);
  assert.equal(d.id, 0x122);
  assert.throws(() => parseBinaryCanDraft('001001000112', []));
});
