// ARINC 429: keeps the last words per label so timing and rate checks can compare.
import { immutable } from './receiver-pipeline.mjs';
export class ReceiverTimeline {
  constructor() {
    this.reset();
  }
  reset() {
    this.last = new Map();
    this.reported = new Map();
  }
  accept(r) {
    if (r.accepted && r.key && r.clock.seconds !== null) this.last.set(r.key, r);
  }
  previous(key) {
    return this.last.get(key);
  }
  advance(clock, schedule, enabled = true) {
    if (
      !enabled ||
      !clock.active ||
      !schedule?.source ||
      !schedule?.version ||
      schedule.timebase !== clock.timebase ||
      !(schedule.periodSeconds > 0)
    )
      return [];
    const events = [];
    for (const [key, r] of this.last) {
      if (
        clock.epoch !== r.clock.epoch ||
        clock.timebase !== r.clock.timebase ||
        (schedule.key && schedule.key !== key)
      )
        continue;
      const deadline =
        r.clock.seconds + schedule.periodSeconds * (schedule.tolerancePeriods ?? 1.5);
      if (clock.seconds > deadline && this.reported.get(key) !== r.clock.seconds) {
        events.push(
          immutable({
            kind: 'MISSING_ARRIVAL',
            code: 'STALE_OR_MISSING_UPDATE',
            key,
            clock: { ...clock },
            lastArrival: r.clock.seconds,
            deadline,
            source: schedule.source,
            policyVersion: schedule.version,
            verdict: 'ACCEPTED_WITH_WARNING',
            limits: '활성 기록 시각의 예상 갱신 누락; 물리 링크 고장 원인 미확인'
          })
        );
        this.reported.set(key, r.clock.seconds);
      }
    }
    return events;
  }
}
