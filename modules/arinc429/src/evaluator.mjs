// ARINC 429: runs one word through the receiver rules and returns the verdict.
import { immutable } from './receiver-pipeline.mjs';
/** Runs AFTER inference. Never imported by the receiver. */
export function evaluate(receiver, truth = {}) {
  if (!Object.isFrozen(receiver)) throw Error('IMMUTABLE_RECEIVER_REQUIRED');
  const layer =
    truth.layer === 'REFERENCE'
      ? 'OFFLINE_REFERENCE_COMPARISON'
      : truth.layer === 'RECORDING'
        ? 'RECORDING_LAYER'
        : 'WORD_LAYER';
  const valid = truth.valid !== false && truth.changed !== false,
    detected = receiver.symptoms.length > 0;
  const observable = truth.detectability === 'DETECTABLE' && layer === 'WORD_LAYER';
  const outcome = !valid
    ? 'TEST_INVALID'
    : layer !== 'WORD_LAYER' || truth.detectability === 'UNOBSERVABLE'
      ? 'UNOBSERVABLE_BY_CURRENT_CHECKS'
      : detected
        ? 'DETECTED'
        : observable
          ? 'NOT_DETECTED'
          : 'UNOBSERVABLE_BY_CURRENT_CHECKS';
  return immutable({
    layer,
    outcome,
    detected: layer === 'WORD_LAYER' && detected,
    groundTruthDetectability: truth.detectability ?? 'UNKNOWN',
    testValidity: valid ? 'VALID' : 'INVALID',
    reason: !valid
      ? '변경 없음 또는 적용 불가'
      : layer !== 'WORD_LAYER'
        ? '워드 밖의 기록/참조 비교'
        : !observable && !detected
          ? '현재 정책으로 정답을 관측할 근거 부족'
          : detected
            ? '수신 규칙의 독립 증상 관측'
            : '명시 정책상 검출 가능하나 놓침',
    truth: JSON.parse(JSON.stringify(truth))
  });
}
