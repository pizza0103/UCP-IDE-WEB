/** Seven classroom no-data mode codes: UI-visible, deterministic RT state model.
 * This does not certify real 1553 timing, dual-redundant hardware or self-test.
 */
import { NO_DATA_MODE_CODES, BROADCAST_MODE_CODES, encodeStatus } from './core.mjs';
export const MODE_LESSONS = Object.freeze({
  0: {
    name: 'Dynamic Bus Control',
    description: 'RT가 BC 역할 인수를 수락할지 응답합니다.',
    effect: 'STATUS의 DB 비트를 확인',
    broadcast: false
  },
  1: {
    name: 'Synchronize',
    description: 'RT에 동기화를 요청합니다.',
    effect: 'STATUS 확인 · 실제 동기 정확도는 별도 검증',
    broadcast: true
  },
  2: {
    name: 'Transmit Status Word',
    description: '직전 STATUS를 다시 요청합니다.',
    effect: '이전 STATUS 비트 유지 · Broadcast 뒤 BR 확인 가능',
    broadcast: false
  },
  3: {
    name: 'Initiate Self Test',
    description: 'RT에 자체 진단을 시작하도록 요청합니다.',
    effect: 'STATUS 후 진단 시작 · 완료 여부는 별도 확인(100 ms 기준)',
    broadcast: true
  },
  4: {
    name: 'Transmitter Shutdown',
    description: '수신한 버스 반대쪽 송신기를 끕니다.',
    effect: '수신기까지 끄는 것은 아님',
    broadcast: true
  },
  5: {
    name: 'Override Transmitter Shutdown',
    description: '꺼진 반대쪽 버스 송신기를 켭니다.',
    effect: 'A/B 송신기 상태를 비교',
    broadcast: true
  },
  8: {
    name: 'Reset Remote Terminal',
    description: 'RT를 초기화하도록 요청합니다.',
    effect: 'STATUS 이후 초기화 · 완료 여부는 별도 확인(5 ms 기준)',
    broadcast: true
  }
});
export function modeLabInitial() {
  return { terminals: {}, controller: 'BC' };
}
const validRt = n => Number.isInteger(n) && n >= 0 && n <= 30;
export function rtModeState(state, rt) {
  if (!validRt(rt)) throw new RangeError('RT_ADDRESS_INVALID');
  return (
    state.terminals[rt] ?? {
      lastStatus: encodeStatus(rt),
      busA: true,
      busB: true,
      syncCount: 0,
      selfTest: 'IDLE',
      resetCount: 0
    }
  );
}
function updateRt(base, rt, code, { broadcast, bus, accept, statusFlags }) {
  const old = rtModeState(base, rt);
  if (code === 2)
    return {
      next: { ...old },
      status: old.lastStatus,
      note: '저장된 이전 STATUS 재전송 (초기에는 상태 비트 0 가정)'
    };
  const next = { ...old };
  const status = encodeStatus(rt, {
    ...statusFlags,
    broadcastReceived: broadcast,
    dynamicBusControl: code === 0 && accept
  });
  next.lastStatus = status;
  let note = '';
  switch (code) {
    case 0:
      note = accept ? '버스 제어권 수락 (DB=1)' : '버스 제어권 거절 (DB=0)';
      break;
    case 1:
      next.syncCount++;
      note = '동기화 요청 기록 (실제 동기 정밀도 미검증)';
      break;
    case 3:
      next.selfTest = 'REQUESTED';
      note = '자가 진단 시작 요청 · 100 ms 완료 검증 미구현';
      break;
    case 4:
      next[bus === 'A' ? 'busB' : 'busA'] = false;
      note = `BUS ${bus === 'A' ? 'B' : 'A'} 송신기 비활성화`;
      break;
    case 5:
      next[bus === 'A' ? 'busB' : 'busA'] = true;
      note = `BUS ${bus === 'A' ? 'B' : 'A'} 송신기 활성화`;
      break;
    case 8:
      next.busA = true;
      next.busB = true;
      next.syncCount = 0;
      next.selfTest = 'IDLE';
      next.resetCount++;
      note = 'STATUS 후 RT 상태 초기화 · 5 ms 완료 검증 미구현';
      break;
  }
  return { next, status, note };
}
export function simulateModeCommand(
  state,
  { rt = 5, modeCode = 1, broadcast = false, bus = 'A', accept = true, statusFlags = {} } = {}
) {
  if (!Object.hasOwn(NO_DATA_MODE_CODES, modeCode)) throw new RangeError('UNSUPPORTED_MODE_CODE');
  if (!validRt(rt)) throw new RangeError('RT_ADDRESS_INVALID');
  if (!['A', 'B'].includes(bus)) throw new RangeError('INVALID_BUS');
  if (typeof accept !== 'boolean') throw new RangeError('INVALID_ACCEPT');
  if (broadcast && !BROADCAST_MODE_CODES.includes(modeCode))
    throw new RangeError('MODE_BROADCAST_FORBIDDEN');
  const terminals = { ...state.terminals };
  const targets = broadcast ? Array.from({ length: 31 }, (_, i) => i) : [rt];
  let example;
  for (const target of targets) {
    const updated = updateRt(state, target, modeCode, { broadcast, bus, accept, statusFlags });
    terminals[target] = updated.next;
    if (target === rt) example = updated;
  }
  const controller = modeCode === 0 && accept ? `RT${rt}` : state.controller;
  const newState = { terminals, controller };
  const live = rtModeState(newState, rt);
  return {
    next: newState,
    statusValue: broadcast ? null : example.status,
    name: MODE_LESSONS[modeCode].name,
    note: example.note,
    targetCount: targets.length,
    statusOnWire: !broadcast,
    display: `${broadcast ? '전체 RT (STATUS 없음)' : `RT${rt}`} · ${example.note} · 송신기 A:${live.busA ? 'ON' : 'OFF'} / B:${live.busB ? 'ON' : 'OFF'}`,
    preview: `${MODE_LESSONS[modeCode].description} ${MODE_LESSONS[modeCode].effect}`
  };
}
