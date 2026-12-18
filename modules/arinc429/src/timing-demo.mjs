// ARINC 429: timing demo (word gaps and refresh rate) for the advanced tools.
import { ReceiverTimeline } from './receiver-timeline.mjs';
import { receive, immutable, RULES, RULE_VERSION } from './receiver-pipeline.mjs';
/** Separate timestamped arrival event. No fabricated invalid raw word. */
export function receiveTiming({ lastReceived, now, schedule, enabled = true }, icd) {
  const r = receive(lastReceived, icd),
    timeline = new ReceiverTimeline();
  timeline.accept(r);
  const gaps = timeline.advance(now, schedule, enabled);
  const rules = RULES.map(rule => ({
    ...rule,
    state:
      rule.code === 'STALE_OR_MISSING_UPDATE'
        ? gaps.length
          ? 'VIOLATION'
          : schedule?.source
            ? 'PASS'
            : 'NOT_ASSESSABLE'
        : 'NOT_ASSESSABLE',
    evidence:
      rule.code === 'STALE_OR_MISSING_UPDATE'
        ? { gaps, schedule, active: now.active }
        : { reason: '시각 사건 · 워드 검사 아님' },
    source: schedule?.source ?? 'NONE'
  }));
  return immutable({
    version: RULE_VERSION,
    kind: 'MISSING_ARRIVAL_ASSESSMENT',
    channel: r.channel,
    clock: { ...now },
    word: null,
    definition: r.definition,
    reading: null,
    value: null,
    unit: r.unit,
    key: r.key,
    rules,
    symptoms: gaps.length ? ['STALE_OR_MISSING_UPDATE'] : [],
    verdict: gaps.length ? 'ACCEPTED_WITH_WARNING' : 'ACCEPTED',
    accepted: true,
    usable: !gaps.length,
    status: gaps.length ? 'STALE_OR_MISSING_UPDATE' : 'ACCEPT',
    limits: '합성 수신 시각 예제 · USER_ASSUMPTION 주기. 물리 링크 누락이나 항공기 장애율 아님',
    arrivalInput: { lastReceived, now, schedule, enabled }
  });
}
export function timingInput(row, id, policies = {}) {
  const seconds = Number(row.time_seconds_relative),
    epoch = 'timing-demo',
    timebase = 'synthetic-arrival';
  return {
    lastReceived: {
      rawHex: row.raw_hex,
      channel: { bus: Number(row.bus_index_0based), equipment: row.equipment_id },
      clock: { seconds, timebase, epoch }
    },
    now: {
      seconds: seconds + 4,
      timebase,
      epoch: id === 'seek' ? 'seek' : epoch,
      active: !['pause', 'end'].includes(id)
    },
    schedule: {
      source: 'USER_ASSUMPTION',
      version: 'field-timing-3.0.0',
      timebase,
      periodSeconds: 1
    },
    enabled: policies.enabled?.STALE_OR_MISSING_UPDATE !== false
  };
}
