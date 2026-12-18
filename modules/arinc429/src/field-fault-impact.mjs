/** Concise educational interpretation of a synthetic ARINC429 field fault.
 * Never substitutes a hypothetical corrected value for the receiver verdict.
 */
export function describeFieldFaultImpact(report) {
  const bitChanges = report.positions
    .map(bit => {
      const field =
        bit <= 8 ? 'Label' : bit <= 10 ? 'SDI' : bit <= 29 ? 'DATA' : bit <= 31 ? 'SSM' : 'Parity';
      const before = (report.reference >>> (bit - 1)) & 1,
        after = (report.rx >>> (bit - 1)) & 1;
      return `${field} bit ${bit}: ${before}→${after}`;
    })
    .join(' · ');
  const messages = [];
  const b = report.original.components,
    a = report.received.components;
  if (report.fields.includes('LABEL'))
    messages.push(
      `Label ${report.original.word.label}→${report.received.word.label}(8진수): 메시지 종류가 달라집니다`
    );
  if (report.fields.includes('SDI'))
    messages.push(`SDI ${b.sdi}→${a.sdi}: 출처·목적지 구분이 달라집니다 (적용은 ICD 기준)`);
  if (report.fields.includes('DATA')) {
    const before = report.original.word.data,
      after = report.received.word.data;
    let detail = `DATA 원시값 ${before}→${after}: 계산값이 달라질 수 있습니다`;
    const changedValue = report.hypothetical?.reading?.accepted
      ? report.hypothetical.reading
      : report.received.reading;
    if (
      changedValue?.accepted &&
      report.original.reading?.accepted &&
      changedValue.value !== null &&
      changedValue.value !== undefined
    ) {
      detail += report.received.word.parityValid
        ? ` (재해석 ${report.original.reading.value}→${changedValue.value} ${changedValue.unit}; 값의 진위 검증 아님)`
        : ` (가정 ${report.original.reading.value}→${changedValue.value} ${changedValue.unit}; 수신 승인 아님)`;
    }
    messages.push(detail);
  }
  if (report.fields.includes('SSM'))
    messages.push(
      `SSM ${b.ssm}→${a.ssm}: 상태/부호 의미가 달라집니다 (${report.original.reading.ssmMeaning}→${report.received.reading.ssmMeaning})`
    );
  if (report.fields.includes('PARITY'))
    messages.push(
      `Parity ${b.parity}→${a.parity}: 다른 필드가 같다면 정보 비트는 그대로이며 검사만 실패합니다`
    );
  const verdict = !report.received.word.parityValid
    ? '수신 거부: 홀수 패리티 오류입니다. 위 변화는 실습용 비교이며 승인된 수신값이 아닙니다.'
    : report.received.reading.accepted
      ? '패리티 통과: 수신기는 손상을 검출하지 못할 수 있습니다. 기준 워드와 비교하면 내용이 다릅니다.'
      : '패리티는 통과했지만 이 LAB의 ICD/상태 기준에서 해석되지 않습니다. 기준과는 다릅니다.';
  return { change: bitChanges, meaning: messages.join(' · '), verdict };
}
