/** ARINC 429 logical-word teaching lab — NOT a physical-bus implementation.
 * Word integer: bit n of the word = integer bit n-1 (bit 1 = LSB), bit 1 is sent first.
 * The label's MSB is bit 1 (ARINC 429 Part 1), so the label byte sits bit-reversed in the integer,
 * the same packing as the recorded NASA/Data Bus Tools words (nasa429.mjs). */
import { reverseByte } from './nasa429.mjs';
const FIELD_MAX = 0x7ffff;
const MAX_WORD = 0xffffffff;

// Explicit TRAINING mappings only. No aircraft- or equipment-specific ICD claim.
export const LAB_ICD = Object.freeze({
  310: Object.freeze({
    name: 'LAB latitude',
    format: 'BNR',
    unit: 'deg',
    resolution: 1 / 1024,
    source: 'TRAINING_ONLY'
  }),
  311: Object.freeze({
    name: 'LAB longitude',
    format: 'BNR',
    unit: 'deg',
    resolution: 1 / 1024,
    source: 'TRAINING_ONLY'
  }),
  312: Object.freeze({
    name: 'LAB ground speed',
    format: 'BNR',
    unit: 'kt',
    resolution: 1 / 16,
    source: 'TRAINING_ONLY'
  }),
  203: Object.freeze({
    name: 'LAB altitude',
    format: 'BNR',
    unit: 'ft',
    resolution: 1,
    source: 'TRAINING_ONLY'
  }),
  120: Object.freeze({
    name: 'LAB BCD distance',
    format: 'BCD',
    unit: 'NM',
    resolution: 0.1,
    source: 'TRAINING_ONLY'
  }),
  121: Object.freeze({
    name: 'LAB BCD temperature',
    format: 'BCD',
    unit: '°C',
    resolution: 0.1,
    source: 'TRAINING_ONLY'
  })
});
export const SSM = Object.freeze({
  BNR: Object.freeze([
    'FAILURE_WARNING',
    'NO_COMPUTED_DATA',
    'FUNCTIONAL_TEST',
    'NORMAL_OPERATION'
  ]),
  BCD: Object.freeze(['POSITIVE', 'NO_COMPUTED_DATA', 'FUNCTIONAL_TEST', 'NEGATIVE'])
});

export function labelToNumber(octalLabel) {
  if (typeof octalLabel !== 'string' || !/^[0-3][0-7]{2}$/.test(octalLabel))
    throw new Error('Label must be octal 000..377');
  return parseInt(octalLabel, 8);
}
export function numberToLabel(n) {
  if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error('Label byte out of range');
  return n.toString(8).padStart(3, '0');
}
export function countOnes(raw) {
  let n = 0,
    x = raw >>> 0;
  for (let i = 0; i < 32; i++) {
    n += x & 1;
    x >>>= 1;
  }
  return n;
}
export function withOddParity(lower31) {
  if (!Number.isInteger(lower31) || lower31 < 0 || lower31 > 0x7fffffff)
    throw new Error('Expected unsigned lower 31 bits');
  return (lower31 | ((countOnes(lower31) % 2 === 0 ? 1 : 0) << 31)) >>> 0;
}
export function buildWord({ label, sdi = 0, data = 0, ssm = 3 }) {
  const lb = labelToNumber(label);
  if (![sdi, ssm].every(v => Number.isInteger(v) && v >= 0 && v <= 3))
    throw new Error('SDI and SSM must be integers 0..3');
  if (!Number.isInteger(data) || data < 0 || data > FIELD_MAX)
    throw new Error('Data must be uint19');
  return withOddParity(reverseByte(lb) | (sdi << 8) | (data << 10) | (ssm << 29));
}
export function parseHex(input) {
  if (typeof input !== 'string' || !/^(?:0[xX])?[a-fA-F0-9]{8}$/.test(input.trim()))
    throw new Error('Exactly 8 hex digits required');
  return Number.parseInt(input.trim().replace(/^0x/i, ''), 16) >>> 0;
}
export function decodeWord(raw) {
  if (!Number.isInteger(raw) || raw < 0 || raw > MAX_WORD) throw new Error('Word must be uint32');
  const word = raw >>> 0;
  return {
    raw: word,
    hex: word.toString(16).toUpperCase().padStart(8, '0'),
    bits: word.toString(2).padStart(32, '0'),
    label: numberToLabel(reverseByte(word & 255)),
    sdi: (word >>> 8) & 3,
    data: (word >>> 10) & FIELD_MAX,
    ssm: (word >>> 29) & 3,
    parityBit: (word >>> 31) & 1,
    parityValid: countOnes(word) % 2 === 1
  };
}

/** BNR practice uses a signed 19-bit two's-complement fraction in bits 11..29,
 * with bit 29 also serving as its sign (see Part 1-17 §§2.1.5.2, 2.1.6).
 * Actual range, pad/significance and resolution remain label/ICD-specific. */
export function decodeBnr(rawOrDecoded, resolution = 1) {
  const w = typeof rawOrDecoded === 'number' ? decodeWord(rawOrDecoded) : rawOrDecoded;
  if (!Number.isFinite(resolution) || resolution <= 0)
    throw new Error('Resolution must be positive');
  const signed = w.data & 0x40000 ? w.data - 0x80000 : w.data;
  return signed * resolution;
}
export function encodeBnr({ label, value, resolution = 1, sdi = 0, ssm = 3 }) {
  if (!Number.isFinite(value) || !Number.isFinite(resolution) || resolution <= 0)
    throw new Error('Invalid BNR value/resolution');
  const quantized = Math.round(value / resolution);
  if (quantized < -262144 || quantized > 262143)
    throw new Error('BNR value out of 19-bit signed range');
  return buildWord({ label, sdi, ssm, data: quantized & FIELD_MAX });
}
/** Generic 5-character BCD training profile: bit 11 is units LSB; bits 27..29
 * hold a 3-bit most significant digit (0..7). Special BCD/ICD formats excluded. */
export function encodeBcd({ label, value, resolution = 1, sdi = 0, ssm }) {
  if (!Number.isFinite(value) || !Number.isFinite(resolution) || resolution <= 0)
    throw new Error('Invalid BCD value/resolution');
  if (ssm !== undefined && ![0, 1, 2, 3].includes(ssm)) throw new Error('Invalid BCD SSM');
  const effectiveSSM = ssm ?? (value < 0 ? 3 : 0);
  if (value < 0 && effectiveSSM === 0)
    throw new Error('Negative BCD value cannot use positive SSM');
  if (value > 0 && effectiveSSM === 3)
    throw new Error('Positive BCD value cannot use negative SSM');
  const quantity = Math.round(Math.abs(value) / resolution);
  if (!Number.isSafeInteger(quantity) || quantity > 79999)
    throw new Error('BCD out of range (0..79999 units)');
  let n = quantity,
    data = 0;
  for (let index = 0; index < 4; index++) {
    data |= (n % 10) << (4 * index);
    n = Math.floor(n / 10);
  }
  data |= n << 16; // 3-bit high BCD digit (0..7)
  return buildWord({ label, sdi, ssm: effectiveSSM, data });
}
export function decodeBcd(rawOrDecoded, resolution = 1) {
  const w = typeof rawOrDecoded === 'number' ? decodeWord(rawOrDecoded) : rawOrDecoded;
  if (!Number.isFinite(resolution) || resolution <= 0)
    throw new Error('Resolution must be positive');
  const digits = [];
  for (let index = 0; index < 4; index++) digits.push((w.data >>> (4 * index)) & 15);
  digits.push((w.data >>> 16) & 7);
  const validDigits = digits.every(d => d <= 9);
  if (!validDigits)
    return {
      valid: false,
      digits: digits.slice().reverse(),
      value: null,
      reason: 'INVALID_BCD_DIGIT'
    };
  const quantity = digits.reduce((sum, d, i) => sum + d * 10 ** i, 0);
  const signed = (w.ssm === 3 ? -1 : 1) * quantity * resolution;
  return { valid: true, digits: digits.slice().reverse(), value: signed, reason: null };
}
export function ssmDescription(format, ssm) {
  if (!(format in SSM) || !Number.isInteger(ssm) || ssm < 0 || ssm > 3)
    throw new Error('Bad format or SSM');
  return SSM[format][ssm];
}
export function interpret(rawOrDecoded, icd = LAB_ICD) {
  const w = typeof rawOrDecoded === 'number' ? decodeWord(rawOrDecoded) : rawOrDecoded;
  const spec = icd[w.label];
  const base = {
    name: spec?.name ?? 'Unmapped',
    format: spec?.format ?? 'UNKNOWN',
    unit: spec?.unit ?? '',
    value: null,
    source: spec?.source ?? 'UNKNOWN',
    ssmMeaning: spec ? ssmDescription(spec.format, w.ssm) : 'UNKNOWN'
  };
  if (!w.parityValid) return { ...base, status: 'PARITY_ERROR', accepted: false };
  if (!spec) return { ...base, status: 'UNMAPPED', accepted: false };
  if (
    !['BCD', 'BNR'].includes(spec.format) ||
    !Number.isFinite(spec.resolution) ||
    spec.resolution <= 0
  )
    return { ...base, status: 'INVALID_ICD', accepted: false };
  if (spec.format === 'BNR') {
    if (w.ssm !== 3)
      return { ...base, status: `BNR_${ssmDescription('BNR', w.ssm)}`, accepted: false };
    return {
      ...base,
      status: 'VALID_LAB_EXAMPLE',
      accepted: true,
      value: decodeBnr(w, spec.resolution)
    };
  }
  if (w.ssm === 1 || w.ssm === 2)
    return { ...base, status: `BCD_${ssmDescription('BCD', w.ssm)}`, accepted: false };
  const decoded = decodeBcd(w, spec.resolution);
  if (!decoded.valid) return { ...base, status: decoded.reason, accepted: false };
  return { ...base, status: 'VALID_LAB_EXAMPLE', accepted: true, value: decoded.value };
}
/** Canonical uint32 visual order is bit32→bit1, but on the ARINC link
 * label bits are sent in descending bit-number order (8..1), then 9..32. */
export function wireBits(raw) {
  const w = typeof raw === 'number' ? decodeWord(raw) : raw;
  const bits = [];
  // Sent bit 1 first: label MSB→LSB, then SDI, DATA (LSB first), SSM, parity.
  for (let bit = 1; bit <= 32; bit++) bits.push((w.raw >>> (bit - 1)) & 1);
  return bits;
}
export function timingPlan(raw, { rate = 100000, gapBits = 4 } = {}) {
  if (![12500, 100000].includes(rate)) throw new Error('Use 12.5 kbps or 100 kbps nominal');
  if (!Number.isInteger(gapBits) || gapBits < 4 || gapBits > 128)
    throw new Error('Gap must be >=4 whole bit times');
  const bitUs = 1e6 / rate,
    bits = wireBits(raw);
  const segments = [];
  for (let i = 0; i < bits.length; i++) {
    const t = i * bitUs;
    segments.push({
      startUs: t,
      endUs: t + bitUs / 2,
      v: bits[i] ? 10 : -10,
      index: i,
      bit: bits[i]
    });
    segments.push({ startUs: t + bitUs / 2, endUs: t + bitUs, v: 0, index: i, bit: bits[i] });
  }
  segments.push({ startUs: 32 * bitUs, endUs: (32 + gapBits) * bitUs, v: 0, index: 32, bit: null });
  return {
    rate,
    bitUs,
    wordUs: 32 * bitUs,
    gapBits,
    gapUs: gapBits * bitUs,
    cycleUs: (32 + gapBits) * bitUs,
    bits,
    segments,
    approximate: true,
    physicalVerified: false
  };
}
export function injectBitFlip(raw, bitNumber) {
  if (!Number.isInteger(bitNumber) || bitNumber < 1 || bitNumber > 32)
    throw new Error('Bit number must be 1..32');
  return ((raw >>> 0) ^ (2 ** (bitNumber - 1))) >>> 0;
}
export function injectTwoBitFlip(raw, bitA = 11, bitB = 12) {
  if (bitA === bitB) throw new Error('Two distinct bit numbers required');
  return injectBitFlip(injectBitFlip(raw, bitA), bitB);
}
