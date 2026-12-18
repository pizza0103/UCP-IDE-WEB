// CAN receiver view: decodes the bits seen on the virtual bus back into ID, DLC, DATA and CRC.
import { crc15 } from './frame.js';
const bitsToNum = bits => bits.reduce((n, b) => (n << 1) | b, 0);

// Decode only sampled/resolved BUS wire; never access entry.id, entry.bytes, or transmitter's frame.data.
export function decodeObservedCanWire(wire) {
  if (!Array.isArray(wire) || !wire.length) return { valid: false, reason: 'NO BUS FRAME' };
  const delimiter = wire.findIndex(b => b.field === 'CRC_DELIM');
  if (delimiter < 0) return { valid: false, reason: 'INCOMPLETE / ERROR FLAG' };
  let run = 0,
    last = null;
  const logical = [];
  for (let i = 0; i < delimiter; i++) {
    const bit = wire[i]?.bit;
    if (bit !== 0 && bit !== 1) return { valid: false, reason: 'INVALID BUS BIT' };
    if (run === 5) {
      if (bit === last) return { valid: false, reason: 'STUFF ERROR', bitIndex: i };
      run = 1;
      last = bit;
      continue;
    }
    logical.push(bit);
    if (bit === last) run++;
    else {
      run = 1;
      last = bit;
    }
  }
  if (logical.length < 34 || logical[0] !== 0)
    return { valid: false, reason: 'INCOMPLETE SOF / CRC' };
  const id = bitsToNum(logical.slice(1, 12)),
    rtr = logical[12],
    ide = logical[13],
    r0 = logical[14],
    dlc = bitsToNum(logical.slice(15, 19));
  if (rtr !== 0 || ide !== 0 || r0 !== 0 || dlc > 8)
    return { valid: false, reason: 'UNSUPPORTED / INVALID FRAME' };
  const crcStart = 19 + dlc * 8;
  if (logical.length !== crcStart + 15) return { valid: false, reason: 'DLC / FRAME LENGTH' };
  const data = Array.from({ length: dlc }, (_, i) =>
    bitsToNum(logical.slice(19 + i * 8, 27 + i * 8))
  );
  const observedCrc = bitsToNum(logical.slice(crcStart, crcStart + 15));
  const computedCrc = crc15(logical.slice(0, crcStart));
  if (computedCrc !== observedCrc)
    return { valid: false, reason: 'CRC ERROR', id, dlc, data, observedCrc, computedCrc };
  if (wire[delimiter].bit !== 1) return { valid: false, reason: 'CRC DELIMITER ERROR' };
  const ack = wire[delimiter + 1]?.bit;
  if (ack !== 0 && ack !== 1) return { valid: false, reason: 'INCOMPLETE ACK' };
  if (
    wire[delimiter + 2]?.bit !== 1 ||
    wire.slice(delimiter + 3, delimiter + 10).some(b => b.bit !== 1)
  )
    return { valid: false, reason: 'FORM / EOF ERROR' };
  return { valid: true, id, dlc, data, crc: observedCrc, ack, wireBits: wire.length };
}
