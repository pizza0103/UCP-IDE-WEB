/** MIL-STD-1553B Manchester-II word-level *idealized* digital signal model.
 * 1 Mbit/s => one 1us bit time, 0.5us half-bit time.
 * 3us non-Manchester sync + 16 information bits + 1 parity bit = 20us.
 * Positive is +1, negative is -1: 1 => [+1,-1], 0 => [-1,+1].
 * COMMAND/STATUS sync => +++---; DATA sync => ---+++.
 * This does not implement cable voltage, edge slew, reflections, timing jitter,
 * BC/RT turnarounds, bus idle, transformer coupling or physical compliance.
 * References: MIL-STD-1553B 4.3.3.2, 4.3.3.4 and 4.3.3.5.1.1/5.2.1.
 */
import { checkOddParity } from './core.mjs';

export const HALF_BIT_US = 0.5;
export const WORD_TIME_US = 20;
export const HALF_BITS_PER_WORD = 40;
export const SYNC_HALF_BITS = 6;
const CMD_STATUS = Object.freeze([1, 1, 1, -1, -1, -1]);
const DATA = Object.freeze([-1, -1, -1, 1, 1, 1]);
const value16 = value => Number.isInteger(value) && value >= 0 && value <= 0xffff;

export function encodeManchesterWord(word) {
  if (!word || !value16(word.value) || (word.parity !== 0 && word.parity !== 1))
    throw new TypeError('16비트 워드와 패리티 비트가 필요합니다.');
  if (word.sync !== 'CMD/STATUS' && word.sync !== 'DATA')
    throw new TypeError('동기 신호 유형은 CMD/STATUS 또는 DATA만 허용합니다.');
  const levels = [...(word.sync === 'DATA' ? DATA : CMD_STATUS)];
  const bits = word.value.toString(2).padStart(16, '0') + String(word.parity);
  for (const bit of bits) levels.push(...(bit === '1' ? [1, -1] : [-1, 1]));
  return Object.freeze({
    levels: Object.freeze(levels),
    halfBitUs: HALF_BIT_US,
    durationUs: WORD_TIME_US,
    syncType: word.sync,
    value: word.value,
    parity: word.parity
  });
}

/** Independent of sender, word.kind and fault ground truth. Only level samples enter. */
export function decodeManchesterWord(levels) {
  if (
    !Array.isArray(levels) ||
    levels.length !== HALF_BITS_PER_WORD ||
    !levels.every(x => x === -1 || x === 1)
  )
    return Object.freeze({
      ok: false,
      errors: Object.freeze(['INVALID_WAVEFORM_LENGTH_OR_LEVEL']),
      syncType: 'UNKNOWN',
      value: null,
      parity: null,
      bits: null
    });
  const errors = [];
  const sync = levels.slice(0, SYNC_HALF_BITS);
  const equal = a => sync.every((n, i) => n === a[i]);
  const syncType = equal(CMD_STATUS) ? 'CMD/STATUS' : equal(DATA) ? 'DATA' : 'UNKNOWN';
  if (syncType === 'UNKNOWN') errors.push('SYNC_ERROR');
  let bits = '';
  for (let i = SYNC_HALF_BITS; i < HALF_BITS_PER_WORD; i += 2) {
    const a = levels[i],
      b = levels[i + 1];
    if (a === 1 && b === -1) bits += '1';
    else if (a === -1 && b === 1) bits += '0';
    else {
      bits += '?';
      if (!errors.includes('MANCHESTER_ERROR')) errors.push('MANCHESTER_ERROR');
    }
  }
  const value = bits.includes('?') ? null : parseInt(bits.slice(0, 16), 2);
  const parity = bits.includes('?') ? null : Number(bits[16]);
  if (value !== null && !checkOddParity(value, parity)) errors.push('PARITY_ERROR');
  return Object.freeze({
    ok: errors.length === 0,
    errors: Object.freeze(errors),
    syncType,
    value,
    parity,
    bits
  });
}
