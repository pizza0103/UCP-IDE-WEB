/** Teacher-facing CAN lesson presets. Virtual bus only; never imports Flight CSV. */
export const CAN_LESSONS = Object.freeze([
  Object.freeze({
    id: 'normal',
    label: '01 · 정상 DATA',
    description: '0x123, 2바이트 → SOF/ID/DLC/DATA/CRC/ACK 순서 확인',
    idText: '0x123',
    hex: '55 AA',
    mode: 'single',
    fault: '',
    listenOnly: false,
    filterReject: false
  }),
  Object.freeze({
    id: 'arbitration',
    label: '02 · ID 중재',
    description: 'A=0x120, B=0x080 동시 송신 → 낮은 ID가 먼저 전송',
    idText: '0x120',
    nodeB: '0x080',
    hex: '55 AA',
    mode: 'arbitrate',
    fault: '',
    listenOnly: false,
    filterReject: false
  }),
  Object.freeze({
    id: 'ack',
    label: '03 · ACK 없음',
    description: '유일한 수신기를 Listen-only로 전환 → ACK 오류',
    idText: '0x123',
    hex: '55 AA',
    mode: 'single',
    fault: '',
    listenOnly: true,
    filterReject: false
  }),
  Object.freeze({
    id: 'crc',
    label: '04 · CRC 오류',
    description: 'DATA 전송 중 CRC 필드 변조 → 수신 측 검출/오류 플래그',
    idText: '0x123',
    hex: '55 AA',
    mode: 'single',
    fault: 'CRC_ERROR',
    listenOnly: false,
    filterReject: false
  }),
  Object.freeze({
    id: 'filter',
    label: '05 · RX 필터',
    description: '프레임은 ACK되지만 애플리케이션 수신 필터는 거부',
    idText: '0x123',
    hex: '55 AA',
    mode: 'single',
    fault: '',
    listenOnly: false,
    filterReject: true
  })
]);
export function getCanLesson(id) {
  return CAN_LESSONS.find(x => x.id === id) ?? null;
}
export function summarizeCanEvidence(id, attempts = [], events = []) {
  const last = attempts.at(-1),
    errors = attempts.flatMap(a => a.errors ?? []).map(e => e.type),
    lost = events.filter(e => e.type === 'ARBITRATION_LOST');
  if (!last) return { matched: false, summary: '실행된 CAN 버스 Attempt가 없습니다.', facts: [] };
  const tests = {
    normal: () => last.ok === true && last.acked === true && last.accepted === true,
    arbitration: () =>
      lost.length > 0 &&
      attempts.length >= 2 &&
      attempts.some(a => a.frame?.id === 0x080 && a.ok === true),
    ack: () => !last.acked && errors.includes('ACK_ERROR'),
    crc: () => errors.includes('CRC_ERROR') && attempts.some(a => !a.ok),
    filter: () => last.ok === true && last.acked === true && last.accepted === false
  };
  const matched = tests[id]?.() ?? false;
  const facts = [
    `버스 attempt ${attempts.length}회 · 마지막 ID 0x${Number(last.frame?.id ?? last.id ?? 0)
      .toString(16)
      .toUpperCase()
      .padStart(3, '0')}`,
    `마지막 프레임 ${last.ok ? '유효' : '오류'} · ACK ${last.acked ? '수신됨' : '없음'} · RX 앱 수락 ${last.accepted ? 'YES' : 'NO'}`,
    `오류 검출 ${errors.join(', ') || '없음'} · 중재 패배 ${lost.length}건`,
    `근거: 선택 프레임 wire의 ACK/CRC 필드 및 Bus events 확인 · 이상화 소프트웨어 모델`
  ];
  return {
    matched,
    summary: matched ? '예상과 관측 일치 (가상 버스)' : '관측 불일치 / 구현 확인 필요',
    facts
  };
}
