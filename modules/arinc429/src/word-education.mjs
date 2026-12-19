/** Field evidence for isolated ARINC 429 training; no NASA dataset access. */
import { decodeWord, interpret, wireBits } from './training-engine.mjs';
export function fieldOfBit(bit) {
  if (!Number.isInteger(bit) || bit < 1 || bit > 32) throw Error('bit number 1..32');
  return bit <= 8 ? 'LABEL' : bit <= 10 ? 'SDI' : bit <= 29 ? 'DATA' : bit <= 31 ? 'SSM' : 'PARITY';
}
export const FIELD_MEANING = Object.freeze({
  LABEL:
    'Label: 8진수로 읽는 데이터 종류 식별자 (bit 1..8, bit 1이 MSB). 가장 먼저 전송되며 MSB부터 나갑니다.',
  SDI: 'SDI: Source/Destination Identifier (bit 9..10). 장치·구성별 의미는 ICD로 결정.',
  DATA: 'DATA: 19비트 데이터 영역 (bit 11..29). BNR/BCD 해석은 Label의 ICD 정의에 의존.',
  SSM: 'SSM: Sign/Status Matrix (bit 30..31). BNR과 BCD의 상태 의미가 서로 다름.',
  PARITY: 'Parity: bit 32 홀수 패리티. 한 비트 손상 검출 가능, 두 비트 손상은 놓칠 수 있음.'
});
export function compareTrainingWords(txRaw, rxRaw) {
  const tx = decodeWord(txRaw),
    rx = decodeWord(rxRaw),
    result = interpret(rx),
    changed = [];
  for (let bit = 1; bit <= 32; bit++)
    if (((tx.raw >>> (bit - 1)) & 1) !== ((rx.raw >>> (bit - 1)) & 1)) changed.push(bit);
  return {
    tx,
    rx,
    result,
    changed,
    wireOrder: wireBits(rx),
    parityValid: rx.parityValid,
    limitedConfidence: changed.length > 0 && rx.parityValid
  };
}
