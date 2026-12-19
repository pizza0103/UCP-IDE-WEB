/** Pure status-word diagnostic model. MIL-STD-1553B 4.3.3.5.3.
 * Separates STATUS information-word validity from RT operational indicators.
 * The source is a simulated/captured word; this module never actuates a bus.
 */
import { decodeStatus, checkOddParity, hex16 } from './core.mjs';

export const STATUS_FLAGS = Object.freeze([
  Object.freeze({
    key: 'messageError',
    bit: 10,
    code: 'ME',
    label: 'Message Error',
    severity: 'FAULT',
    detail: 'RT가 직전 메시지의 유효성 또는 명령 처리 오류를 보고',
    action: '관련 명령과 이전 DATA 유효성을 조사'
  }),
  Object.freeze({
    key: 'instrumentation',
    bit: 9,
    code: 'I',
    label: 'Instrumentation',
    severity: 'INVALID',
    detail: 'STATUS에서 이 비트는 항상 0이어야 함',
    action: 'STATUS 형식 검증 실패로 분리 기록'
  }),
  Object.freeze({
    key: 'serviceRequest',
    bit: 8,
    code: 'SR',
    label: 'Service Request',
    severity: 'REQUEST',
    detail: 'RT가 별도 서비스 처리를 요청',
    action: 'BC가 Transmit Vector Word (Mode Code 16)로 요청 내용을 조회'
  }),
  Object.freeze({
    key: 'broadcastReceived',
    bit: 4,
    code: 'BCR',
    label: 'Broadcast Command Received',
    severity: 'INFORMATION',
    detail: '직전 유효한 Broadcast 명령 수신 상태를 나타냄',
    action: '후속 개별 RT STATUS 조회가 있는 경우에만 수신 확인 가능'
  }),
  Object.freeze({
    key: 'busy',
    bit: 3,
    code: 'BUSY',
    label: 'Busy',
    severity: 'BLOCKED',
    detail: 'RT/서브시스템이 요청된 데이터 전송을 처리할 수 없는 상태',
    action: 'BC가 같은 메시지를 다시 스케줄하거나 후속 조회'
  }),
  Object.freeze({
    key: 'subsystemFlag',
    bit: 2,
    code: 'SF',
    label: 'Subsystem Flag',
    severity: 'FAULT',
    detail: 'RT와 연결된 서브시스템 오류 상태',
    action: '서브시스템 데이터 신뢰도와 장치별 진단 정보 검토'
  }),
  Object.freeze({
    key: 'dynamicBusControl',
    bit: 1,
    code: 'DBCA',
    label: 'Dynamic Bus Control Acceptance',
    severity: 'INFORMATION',
    detail: '동적 버스 제어 인수 요청에 대한 승인 상태',
    action: '직전 Dynamic Bus Control (Mode Code 0) 명령과 함께 확인'
  }),
  Object.freeze({
    key: 'terminalFlag',
    bit: 0,
    code: 'TF',
    label: 'Terminal Flag',
    severity: 'FAULT',
    detail: 'RT 자체의 이상 상태',
    action: 'RT 자체 진단 결과 (Transmit BIT Word, Mode Code 19) 확인'
  })
]);
export function analyzeStatusWord(word) {
  if (!word || word.kind !== 'STATUS') throw new TypeError('STATUS_WORD_REQUIRED');
  if (
    !Number.isInteger(word.value) ||
    word.value < 0 ||
    word.value > 0xffff ||
    ![0, 1].includes(word.parity)
  )
    throw new RangeError('INVALID_STATUS_WORD');
  const decoded = decodeStatus(word.value);
  const parityValid = checkOddParity(word.value, word.parity);
  const syncValid = word.sync === 'CMD/STATUS';
  const reservedValid = decoded.reserved === 0;
  const instrumentationValid = !decoded.flags.instrumentation;
  const wordValid = parityValid && syncValid && reservedValid && instrumentationValid;
  const active = STATUS_FLAGS.filter(flag => decoded.flags[flag.key]).map(flag =>
    Object.freeze({ ...flag })
  );
  const faults = active.filter(flag => flag.severity === 'FAULT');
  const blockers = active.filter(flag => flag.severity === 'BLOCKED');
  const requests = active.filter(flag => flag.severity === 'REQUEST');
  const invalidReasons = Object.freeze([
    ...(!parityValid ? ['PARITY_ERROR'] : []),
    ...(!syncValid ? ['STATUS_SYNC_ERROR'] : []),
    ...(!reservedValid ? ['STATUS_RESERVED'] : []),
    ...(!instrumentationValid ? ['STATUS_INSTRUMENTATION'] : [])
  ]);
  const classification = !wordValid
    ? 'INVALID_WORD'
    : faults.length
      ? 'RT_FAULT_REPORTED'
      : blockers.length
        ? 'RT_BUSY_REPORTED'
        : requests.length
          ? 'RT_SERVICE_REQUEST'
          : 'NORMAL_OR_INFORMATION';
  return Object.freeze({
    raw: hex16(word.value),
    rt: decoded.rt,
    flags: decoded.flags,
    reserved: decoded.reserved,
    parityValid,
    syncValid,
    reservedValid,
    instrumentationValid,
    wordValid,
    classification,
    active: Object.freeze(active),
    invalidReasons,
    // A nonempty fault/request is not equivalent to a damaged 1553 STATUS word.
    protocolWordAccepted: wordValid,
    operationalAttention: !!(faults.length || blockers.length || requests.length),
    hardwareVerified: false
  });
}
