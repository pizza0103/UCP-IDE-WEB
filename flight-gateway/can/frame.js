// Classical CAN 2.0A standard data frame, logic only (not a physical transceiver).
export function crc15(bits) {
  let r = 0;
  for (const b of bits) {
    const top = (r >> 14) & 1;
    r = (r << 1) & 0x7fff;
    if (top ^ b) r ^= 0x4599;
  }
  return r;
}
export function bitStuff(items) {
  let output = [],
    last = null,
    run = 0;
  for (const item of items) {
    if (last !== null && run === 5) {
      output.push({ bit: 1 - last, field: 'STUFF', stuff: true });
      last = 1 - last;
      run = 1;
    }
    output.push({ ...item });
    if (item.bit === last) run++;
    else {
      last = item.bit;
      run = 1;
    }
  }
  if (run === 5) output.push({ bit: 1 - last, field: 'STUFF', stuff: true });
  return output;
}
export function deStuff(items) {
  const out = [];
  let last = null,
    run = 0;
  for (let i = 0; i < items.length; i++) {
    const v = items[i].bit;
    if (run === 5) {
      if (v === last) throw new Error('STUFF_ERROR at ' + i);
      last = v;
      run = 1;
      continue;
    }
    out.push(items[i]);
    if (v === last) run++;
    else {
      last = v;
      run = 1;
    }
  }
  return out;
}
const bitsOf = (n, size) => Array.from({ length: size }, (_, i) => (n >> (size - i - 1)) & 1);
export function createFrame(id, data) {
  if (!Number.isInteger(id) || id < 0 || id > 0x7ff || data.length > 8)
    throw Error('invalid standard CAN frame');
  const items = [];
  const add = (field, values) =>
    values.forEach((bit, index) => items.push({ bit, field, fieldIndex: index }));
  add('SOF', [0]);
  add('ID', bitsOf(id, 11));
  add('RTR', [0]);
  add('IDE', [0]);
  add('r0', [0]);
  add('DLC', bitsOf(data.length, 4));
  for (let i = 0; i < data.length; i++) add(`DATA[${i}]`, bitsOf(data[i], 8));
  const crc = crc15(items.map(x => x.bit));
  add('CRC', bitsOf(crc, 15));
  const stuffed = bitStuff(items);
  const fixed = [];
  const append = (field, a) => a.forEach((bit, i) => fixed.push({ field, bit, fieldIndex: i }));
  append('CRC_DELIM', [1]);
  append('ACK', [1]);
  append('ACK_DELIM', [1]);
  append('EOF', Array(7).fill(1));
  append('IFS', Array(3).fill(1));
  return {
    id,
    data: [...data],
    crc,
    logical: items,
    stuffed,
    wire: [...stuffed, ...fixed],
    bits: stuffed.length + 13
  };
}
export function receiveFrame(frame, { ack = true, filter = () => true } = {}) {
  const destuffed = deStuff(frame.stuffed);
  const actual = destuffed.map(x => x.bit);
  const payload = actual.slice(0, -15),
    observed = actual.slice(-15).reduce((a, b) => a * 2 + b, 0);
  if (crc15(payload) !== observed) return { ok: false, error: 'CRC_ERROR' };
  return { ok: true, acked: ack, accepted: filter(frame.id), payload: frame.data, crc: observed };
}
// Observed bus sequence: a successful protocol receiver drives ACK dominant.
// Keep TX logical bits unmodified; ACK belongs to a particular bus attempt.
export function observeAck(frame, rx) {
  const wire = frame.wire.map(bit => ({ ...bit }));
  const ack = wire.find(bit => bit.field === 'ACK');
  if (!ack) throw Error('CAN ACK slot missing');
  ack.bit = rx.ok && rx.acked ? 0 : 1;
  return { ...frame, wire, ackObserved: ack.bit };
}
export const hex = b =>
  b
    .map(x => x.toString(16).padStart(2, '0'))
    .join(' ')
    .toUpperCase();
