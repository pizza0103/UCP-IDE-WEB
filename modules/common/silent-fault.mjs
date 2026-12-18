// Silent errors: the receiver's own checks (parity, CRC, framing) all pass, yet the value is wrong.
// The labs use these to show what a receiver cannot detect. The receiver code itself is never told.

/** RS-232: which byte actually goes on the line when the user meant `byte`. */
export function rs232Silent(byte, mode, dataBits = 8) {
  const mask = (1 << dataBits) - 1,
    b = byte & mask;
  // Sender UART set to one data bit less than the receiver expects: the top bit is lost, parity is computed on what is sent.
  if (mode === 'MSB_LOSS')
    return {
      sent: b & (mask >> 1),
      note: `최상위 비트(D${dataBits - 1}) 손실 · 패리티는 손실된 값으로 계산`
    };
  // Two data bits flipped on the line: the count of ones keeps its parity, so even/odd parity still matches.
  if (mode === 'TWO_BIT')
    return { sent: b ^ 0b110, note: '데이터 비트 D1·D2 동시 반전 · 1의 개수 홀짝 유지' };
  return { sent: b, note: '' };
}
/** CAN: payload corrupted in the sender's buffer before the CRC is computed, so CRC and ACK are valid. */
export function canSilent(bytes, mode) {
  if (mode !== 'PAYLOAD_BEFORE_CRC' || !bytes.length) return { sent: [...bytes], note: '' };
  const sent = [...bytes];
  sent[0] ^= 0b00011000;
  return { sent, note: 'DATA BYTE 1의 비트 3·4가 CRC 계산 전에 반전 · CRC·ACK 정상' };
}
/** ARINC 429: two DATA bits (word bits 11 and 12) flipped; odd parity over 32 bits still holds. */
export function arincSilent(raw) {
  return { sent: (raw ^ (0b11 << 10)) >>> 0, note: 'DATA 비트 11·12 동시 반전 · 홀수 패리티 유지' };
}
/** Compare what was meant with what the receiver accepted. */
export function silentVerdict(meant, received, accepted) {
  const same = JSON.stringify(meant) === JSON.stringify(received);
  return accepted && !same ? 'SILENT_DATA_ERROR' : accepted ? 'OK' : 'DETECTED';
}
/** One-line CAN result suffix: binary first, because that is what the lab teaches. */
export function canSilentNote(meant, silent, accepted) {
  if (!silent.note) return '';
  const bin = bytes => bytes.map(x => x.toString(2).padStart(8, '0')).join(' ');
  return accepted
    ? ` · ⚠ 조용한 오류: 수신기는 CRC·ACK 정상으로 승인 · 보내려던 DATA ${bin(meant)} ≠ 수신 DATA ${bin(silent.sent)} · ${silent.note}`
    : ' · 수신기가 오류를 검출해 승인하지 않음';
}
