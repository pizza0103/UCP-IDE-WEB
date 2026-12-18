// Classroom FDIR policy proposal. The software can hold untrusted messages;
// it cannot command real 1553 hardware, certify an RT, or prove failover.
const BUS_POLICY = Object.freeze({
  RESPONSE_TIMEOUT: '응답 시간 재확인, 정책에 따른 제한적 재시도 검토',
  RT_BUSY: 'RT Busy 해제 여부를 추후 STATUS 기록으로 확인',
  RT_MESSAGE_ERROR: '오류 STATUS 데이터를 사용하지 않고 재검사',
  PARITY_ERROR: '이상 워드 격리 및 BC 재전송 정책 검토',
  MESSAGE_LENGTH_MISMATCH: '선언된 WC와 기록 DATA 수 불일치: 해당 메시지 사용 보류',
  STATUS_FORMAT_ERROR: 'STATUS 형식 오류: 해당 상태값 사용 보류'
});
export function createSafetyTracker({ requiredGood = 2 } = {}) {
  if (!Number.isInteger(requiredGood) || requiredGood < 1) throw Error('INVALID_RECOVERY_POLICY');
  const terminals = new Map();
  let total = 0;
  function observe({ rt, findings = [], row, bus = 'UNKNOWN', messageId } = {}) {
    const errors = [
      ...new Set(findings.map(f => (typeof f === 'string' ? f : f.type)).filter(Boolean))
    ];
    if (!Number.isInteger(rt) || rt < 0 || rt > 30)
      return {
        phase: 'NOT_VERIFIABLE',
        rt: null,
        findings: errors,
        sourceRow: row,
        policy: 'RT가 명확하지 않아 장비별 자동 격리·해제 불가',
        recovery: 'UNKNOWN',
        action: '수동 출처 확인 필요',
        provenance: 'POLICY_SIMULATION'
      };
    const last = terminals.get(rt) || {
      rt,
      phase: 'OBSERVING',
      good: 0,
      held: false,
      events: 0,
      sourceRow: null,
      reason: [],
      bus: 'UNKNOWN'
    };
    total++;
    if (errors.length) {
      last.good = 0;
      last.held = true;
      last.events += errors.length;
      last.phase = errors.every(e => e === 'RT_BUSY') ? 'HELD_BUSY' : 'ISOLATED';
      last.reason = errors;
      last.sourceRow = row;
      last.bus = bus;
      last.messageId = messageId;
    } else if (last.held) {
      last.good++;
      last.phase = last.good >= requiredGood ? 'RELEASE_REVIEW' : 'VALIDATING';
    } else {
      last.phase = last.phase === 'RELEASED_SIMULATED' ? 'RELEASED_SIMULATED' : 'OBSERVING';
    }
    terminals.set(rt, last);
    return describe(last);
  }
  function describe(t) {
    return {
      ...t,
      findings: [...t.reason],
      policy: t.reason.length
        ? t.reason.map(e => BUS_POLICY[e] || `${e}: 검사 근거를 확인하고 사용 보류`).join(' / ')
        : '새 오류 미검출',
      recovery:
        t.phase === 'RELEASED_SIMULATED'
          ? '사용자 모의 승인 완료 · 교육용 값만 재사용. 실장비 복구 미검증'
          : t.held
            ? t.good >= requiredGood
              ? '후속 정상 메시지 기준 충족 · 운용 복구는 별도 승인/실장비 근거 필요'
              : `후속 정상 메시지 ${t.good}/${requiredGood} · 재사용 보류`
            : '모의 데이터 사용 가능',
      action: t.held
        ? 'SYNTHETIC_DATA_HOLD'
        : t.phase === 'RELEASED_SIMULATED'
          ? 'RELEASED_SIMULATED'
          : 'MONITOR',
      provenance: 'POLICY_SIMULATION'
    };
  }
  function release(rt, { operatorApproved = false } = {}) {
    const terminal = terminals.get(rt);
    if (!operatorApproved || !terminal || terminal.phase !== 'RELEASE_REVIEW' || !terminal.held)
      return { ok: false, reason: 'NEED_TWO_FOLLOWUP_RECORDS_AND_EXPLICIT_APPROVAL' };
    terminal.held = false;
    terminal.phase = 'RELEASED_SIMULATED';
    terminal.good = 0;
    return {
      ok: true,
      state: describe(terminal),
      note: '교육용 기록 재사용 승인만 표시. 물리 RT·Bus A/B 또는 항공기 출력 변경 없음'
    };
  }
  function snapshot(rt) {
    return terminals.has(rt) ? describe(terminals.get(rt)) : null;
  }
  function reset() {
    terminals.clear();
    total = 0;
  }
  return {
    observe,
    snapshot,
    release,
    reset,
    get total() {
      return total;
    },
    get terminalCount() {
      return terminals.size;
    }
  };
}
