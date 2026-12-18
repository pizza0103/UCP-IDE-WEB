/**
 * MIL-STD-1553B information-word bit layout.
 * Bit positions 15..0 refer ONLY to the 16 information bits of each word.
 * The 3-bit-time sync and 1 parity bit are shown separately.
 * This pure function is intentionally independent from the message generator.
 */
const assert = (condition, message) => {
  if (!condition) throw new RangeError(message);
};
const bits = (number, width) => number.toString(2).padStart(width, '0');
const hex = n => '0x' + n.toString(16).toUpperCase().padStart(4, '0');

function makeGroup(type, short, label, msb, lsb, raw, description, perBitMeaning) {
  return {
    type,
    short,
    label,
    msb,
    lsb,
    width: msb - lsb + 1,
    value: raw,
    binary: bits(raw, msb - lsb + 1),
    description,
    perBitMeaning
  };
}

export function describe1553Word(word) {
  assert(word && ['COMMAND', 'STATUS', 'DATA'].includes(word.kind), 'WORD_KIND');
  const value = word.value;
  assert(Number.isInteger(value) && value >= 0 && value <= 0xffff, 'WORD_16BIT');
  assert(word.parity === 0 || word.parity === 1, 'WORD_PARITY');
  const parityValid = (value.toString(2).replace(/0/g, '').length + word.parity) % 2 === 1;
  const groups = [];
  if (word.kind === 'COMMAND') {
    const rt = (value >>> 11) & 31;
    const tr = (value >>> 10) & 1;
    const sa = (value >>> 5) & 31;
    const count = value & 31;
    const isMode = sa === 0 || sa === 31;
    groups.push(
      makeGroup('rt', 'RT', 'RT 주소', 15, 11, rt, `원격 단말 주소 ${rt}`, '주소의 가중치'),
      makeGroup(
        'direction',
        'T/R',
        '전송 방향',
        10,
        10,
        tr,
        `T/R=${tr} · ${tr ? 'RT 송신' : 'RT 수신'}`,
        '0: RT 수신, 1: RT 송신'
      ),
      makeGroup(
        'subaddress',
        'SA',
        '서브주소',
        9,
        5,
        sa,
        isMode ? `서브주소 ${sa} · Mode Code 식별` : `서브주소 ${sa}`,
        '서브주소의 가중치'
      ),
      makeGroup(
        'count',
        isMode ? 'MODE' : 'COUNT',
        isMode ? 'Mode Code' : '데이터 워드 수',
        4,
        0,
        count,
        isMode
          ? `Mode Code ${count} (명령 의미는 코드별로 결정)`
          : `데이터 워드 ${count === 0 ? 32 : count}개 (0은 32개 의미)`,
        '워드 수/Mode Code의 가중치'
      )
    );
  } else if (word.kind === 'STATUS') {
    const rt = (value >>> 11) & 31;
    const flags = [
      [10, 'ME', 'Message Error', '메시지 오류'],
      [9, 'I', 'Instrumentation', '계측 비트'],
      [8, 'SR', 'Service Request', '서비스 요청'],
      [4, 'BC', 'Broadcast Received', '방송 명령 수신'],
      [3, 'B', 'Busy', '처리 중'],
      [2, 'SF', 'Subsystem Flag', '하위 시스템 이상'],
      [1, 'DB', 'Dynamic Bus Control', '동적 버스 제어 수락'],
      [0, 'TF', 'Terminal Flag', '단말 이상']
    ];
    groups.push(
      makeGroup('rt', 'RT', 'RT 주소', 15, 11, rt, `응답 원격 단말 주소 ${rt}`, '주소의 가중치')
    );
    for (const [pos, short, label, meaning] of flags.slice(0, 3)) {
      const v = (value >>> pos) & 1;
      groups.push(
        makeGroup(
          'flag',
          short,
          label,
          pos,
          pos,
          v,
          `${meaning}: ${v} (${v ? '설정' : '해제'})`,
          meaning
        )
      );
    }
    const reserved = (value >>> 5) & 7;
    groups.push(
      makeGroup(
        'reserved',
        'RSV',
        '예약 비트',
        7,
        5,
        reserved,
        `예약 영역 ${bits(reserved, 3)} (정상은 000)`,
        '예약 비트: 0이어야 함'
      )
    );
    for (const [pos, short, label, meaning] of flags.slice(3)) {
      const v = (value >>> pos) & 1;
      groups.push(
        makeGroup(
          'flag',
          short,
          label,
          pos,
          pos,
          v,
          `${meaning}: ${v} (${v ? '설정' : '해제'})`,
          meaning
        )
      );
    }
  } else {
    groups.push(
      makeGroup(
        'data',
        'DATA',
        '데이터',
        15,
        0,
        value,
        `16비트 원시 정보 ${hex(value)} · 부호/단위/측정값의 의미는 장비별 정의가 있어야 결정`,
        '2의 거듭제곱 가중치'
      )
    );
  }
  const everyBit = [];
  for (const group of groups) {
    for (let pos = group.msb; pos >= group.lsb; pos--) {
      const bit = (value >>> pos) & 1;
      const meaning =
        group.type === 'data'
          ? `가중치 ${2 ** pos}, 현재 기여값 ${bit * 2 ** pos} (부호/단위 미정)`
          : group.type === 'reserved'
            ? '예약 비트 (0이어야 함)'
            : group.width === 1
              ? group.description
              : `필드 내 가중치 ${2 ** (pos - group.lsb)}, 현재 기여값 ${bit * 2 ** (pos - group.lsb)}`;
      everyBit.push({ position: pos, value: bit, role: group.label, type: group.type, meaning });
    }
  }
  assert(
    everyBit.length === 16 && everyBit.every((b, i) => b.position === 15 - i),
    'WORD_LAYOUT_INCOMPLETE'
  );
  return {
    kind: word.kind,
    value,
    rawHex: hex(value),
    rawBinary: bits(value, 16),
    sync: word.kind === 'DATA' ? 'DATA' : 'COMMAND/STATUS',
    parity: word.parity,
    parityValid,
    groups,
    bits: everyBit
  };
}
