/** 32-bit ARINC 429 teaching view. Derived exclusively from training engine results. */
import { decodeWord, interpret, wireBits, LAB_ICD } from './training-engine.mjs';
const bin = (value, width) => Number(value).toString(2).padStart(width, '0');
export function buildWordGuide(txRaw, rxRaw) {
  const tx = decodeWord(txRaw),
    rx = decodeWord(rxRaw),
    meaning = interpret(rx),
    spec = LAB_ICD[rx.label];
  const groups = [
    {
      id: 'LABEL',
      name: '① Label',
      bits: '1–8',
      width: 8,
      binary: bin(rx.raw & 0xff, 8).split('').reverse().join(''),
      help: '어떤 데이터인지 구분하는 8비트 식별자. 일반적으로 8진수 Label을 사용합니다.',
      extra: `Label ${rx.label} (8진수) · ${spec?.name ?? '미정의'}`
    },
    {
      id: 'SDI',
      name: '② SDI',
      bits: '10–9',
      width: 2,
      binary: bin(rx.sdi, 2),
      help: '출처/목적지 구분 필드. 사용 방법은 기기별 ICD에 따릅니다.',
      extra: `SDI ${rx.sdi}`
    },
    {
      id: 'DATA',
      name: '③ DATA',
      bits: '29–11',
      width: 19,
      binary: bin(rx.data, 19),
      help: '숫자/상태를 담는 데이터 비트. BNR·BCD 방식과 분해능은 Label별 예제 정의에 따릅니다.',
      extra: `${spec?.format ?? 'UNKNOWN'} · ${meaning.value == null ? '해석 불가' : `${Number(meaning.value.toFixed(5))} ${meaning.unit}`}`
    },
    {
      id: 'SSM',
      name: '④ SSM',
      bits: '31–30',
      width: 2,
      binary: bin(rx.ssm, 2),
      help: '데이터 부호 또는 상태. BNR과 BCD의 의미가 같지 않습니다.',
      extra: meaning.ssmMeaning.replaceAll('_', ' ')
    },
    {
      id: 'PARITY',
      name: '⑤ Parity',
      bits: '32',
      width: 1,
      binary: bin(rx.parityBit, 1),
      help: '전체 32비트의 1 개수를 홀수로 유지해 오류를 검사합니다.',
      extra: rx.parityValid ? '홀수 패리티 정상' : '패리티 오류'
    }
  ];
  const changed = [];
  for (let n = 1; n <= 32; n++)
    if (((tx.raw >>> (n - 1)) & 1) !== ((rx.raw >>> (n - 1)) & 1)) changed.push(n);
  const raw32 = bin(rx.raw >>> 0, 32);
  const onWire = wireBits(rx).join('');
  const rxOnes = [...raw32].filter(b => b === '1').length;
  return {
    tx,
    rx,
    meaning,
    groups,
    changed,
    raw32,
    onWire,
    rxOnes,
    rxOdd: rx.parityValid,
    receiverAccept: meaning.accepted,
    comparisonEvidence: changed.length > 0,
    undetectedTwoBit: changed.length > 0 && rx.parityValid
  };
}
