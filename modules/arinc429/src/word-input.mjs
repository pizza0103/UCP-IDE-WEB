/** Pure ARINC 429 training input/receiver-decoder helpers.
 * Canonical binary spelling: bit32 -> bit1 (parity,SSM,DATA,SDI,label).
 * This is NOT the on-wire transmission order and NOT an aircraft ICD.
 */
import { LAB_ICD, countOnes, decodeWord, interpret, encodeBnr } from './training-engine.mjs';
import { reverseByte } from './nasa429.mjs';

export const FIELD_WIDTHS = Object.freeze({ label: 8, sdi: 2, data: 19, ssm: 2, parity: 1 });
export const EXAMPLE_GROUND_SPEED_WORD = encodeBnr({
  label: '312',
  value: 245.5,
  resolution: 1 / 16,
  sdi: 0,
  ssm: 3
});
export const bitsOf = (n, width) => Number(n).toString(2).padStart(width, '0');

export function parseBinaryWord(input) {
  if (typeof input !== 'string') throw Error('32비트 이진수 문자열을 입력하세요.');
  const bits = input.replace(/\s+/g, '');
  if (!/^[01]{32}$/.test(bits)) throw Error('0 또는 1로 된 정확히 32비트가 필요합니다.');
  return Number.parseInt(bits, 2) >>> 0;
}
export function fieldBitsFromWord(raw) {
  const w = decodeWord(raw);
  return {
    label: bitsOf(reverseByte(raw & 255), 8), // label MSB (bit 1) first
    sdi: bitsOf(w.sdi, 2),
    data: bitsOf(w.data, 19),
    ssm: bitsOf(w.ssm, 2),
    parity: bitsOf(w.parityBit, 1)
  };
}
export function composeFieldWord(fields, { autoParity = true } = {}) {
  if (!fields || typeof fields !== 'object') throw Error('필드 입력이 필요합니다.');
  for (const [key, width] of Object.entries(FIELD_WIDTHS)) {
    if (key === 'parity' && autoParity) continue;
    if (typeof fields[key] !== 'string' || !new RegExp(`^[01]{${width}}$`).test(fields[key]))
      throw Error(`${key.toUpperCase()}는 0과 1로 된 ${width}비트여야 합니다.`);
  }
  // Written bit 31→1: the label field (entered MSB = bit 1 first) goes in reversed.
  const lower31 = `${fields.ssm}${fields.data}${fields.sdi}${[...fields.label].reverse().join('')}`;
  const parity = autoParity
    ? String(countOnes(Number.parseInt(lower31, 2)) % 2 === 0 ? 1 : 0)
    : fields.parity;
  return parseBinaryWord(parity + lower31);
}
export function decodeTeachingWord(raw) {
  const word = decodeWord(raw),
    reading = interpret(word),
    spec = LAB_ICD[word.label];
  const components = fieldBitsFromWord(raw),
    ones = countOnes(raw);
  let calculation = '';
  if (!word.parityValid) {
    calculation = '홀수 패리티 불일치: 물리량 해석을 승인하지 않습니다.';
  } else if (!spec) {
    // No ICD entry: still show what the bits say in each common encoding, without claiming a unit or meaning.
    const signed = word.data & 0x40000 ? word.data - 0x80000 : word.data,
      bcd = [
        (word.data >>> 16) & 7,
        (word.data >>> 12) & 15,
        (word.data >>> 8) & 15,
        (word.data >>> 4) & 15,
        word.data & 15
      ];
    calculation = `Label ${word.label} (8진수)는 교육용 ICD에 정의되지 않았습니다. 의미를 추측하지 않습니다 (물리량·단위 없음). 비트 구조만 해석: SDI ${components.sdi} · SSM ${components.ssm} · DATA 19비트 = 부호 없는 ${word.data} / BNR 부호 있는 ${signed}${bcd.every(d => d < 10) ? ` / BCD ${bcd.join('')}` : ' / BCD 불가(자리값 >9)'}`;
  } else if (!reading.accepted) {
    calculation = `SSM ${components.ssm} (${reading.ssmMeaning.replaceAll('_', ' ')}) 또는 DATA 형식 때문에 수신 해석을 승인하지 않습니다.`;
  } else if (spec.format === 'BNR') {
    const signed = word.data & 0x40000 ? word.data - 0x80000 : word.data;
    calculation = `DATA ${components.data} (19비트 부호 있는 정수 ${signed}) × 분해능 ${spec.resolution} ${spec.unit} = ${Number(reading.value.toFixed(6))} ${spec.unit}`;
  } else if (spec.format === 'BCD') {
    const digits = [
      (word.data >>> 16) & 7,
      (word.data >>> 12) & 15,
      (word.data >>> 8) & 15,
      (word.data >>> 4) & 15,
      word.data & 15
    ];
    const sign = word.ssm === 3 ? -1 : 1;
    calculation = `BCD ${digits.join('')} × 분해능 ${spec.resolution} ${spec.unit} × 부호(${sign > 0 ? '+' : '−'}) = ${Number(reading.value.toFixed(6))} ${spec.unit}`;
  }
  return { word, reading, spec, components, ones, calculation, rawBits: bitsOf(raw, 32) };
}
