// ARINC 429 advanced tools: per-field fault experiments screen.
import { PACK, demoRequest } from './scenario-pack.mjs';
import { decode429, getIcd } from './nasa429.mjs';
const esc = v =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const fieldName = bit =>
  bit === 32 ? 'Parity' : bit >= 30 ? 'SSM' : bit >= 11 ? 'Data' : bit >= 9 ? 'SDI' : 'Label';
export function fieldEvidence(a) {
  const words = [
    ['원본', a.originalHex, a.original],
    ['주입', a.injected, a.received]
  ];
  const bits = words
    .map(
      ([name, hex, r]) =>
        '<div><strong>' +
        name +
        ' HEX ' +
        esc(hex) +
        '</strong><div class="field-bit-grid">' +
        Array.from({ length: 32 }, (_, i) => {
          const bit = 32 - i;
          return (
            '<i class="field-bit-' +
            fieldName(bit).toLowerCase() +
            (a.bits.includes(bit) ? ' field-changed' : '') +
            '" title="Bit ' +
            bit +
            ' / ' +
            fieldName(bit) +
            '">' +
            r.word.binary[i] +
            '</i>'
          );
        }).join('') +
        '</div></div>'
    )
    .join('');
  const facts = words
    .map(
      ([name, hex, r]) =>
        '<tr><th>' +
        name +
        '</th><td>' +
        esc((r.word.raw & 255).toString(16).padStart(2, '0').toUpperCase()) +
        ' / ' +
        r.word.label +
        '</td><td>' +
        r.word.sdi +
        '</td><td>' +
        r.word.dataBits +
        '</td><td>' +
        r.word.ssm.toString(2).padStart(2, '0') +
        '</td><td>' +
        r.word.parityBit +
        ' / ' +
        (r.word.oddParity ? '홀수 일치' : '홀수 불일치') +
        '</td></tr>'
    )
    .join('');
  const ruleSources =
    a.received.rules
      .filter(x => x.state === 'VIOLATION')
      .map(x => x.source + ' / ' + JSON.stringify(x.evidence))
      .join('; ') || '기본 구조 검사 · 선언된 추가 정책 없음';
  return (
    '<div class="field-evidence"><p>정책 근거: ' +
    esc(ruleSources) +
    '</p><p>수신 판정: ' +
    esc(a.received.verdict) +
    ' · 실험 평가: ' +
    esc(a.evaluation?.outcome ?? a.outcome) +
    '</p><b>' +
    esc(
      a.outcome === 'NOT_DETECTED'
        ? '검출 안 됨 · 수신기는 이 워드를 수용'
        : a.outcome === 'NO_CHANGE'
          ? '비트 변경 없음'
          : '규칙 증상 관측 · 수신 판정 확인'
    ) +
    '</b><p>시험 원본 #' +
    a.sourceRecord +
    ' · 원본 기록 ' +
    a.time +
    ' s · 마지막 실행 결과 (현재 미리보기와 독립)</p><p>SYNTHETIC INJECTION · ' +
    esc(
      a.mode === 'TRANSMISSION'
        ? '전송 비트 손상 (패리티 재계산 없음)'
        : '송신 측 의미 오류 (홀수 패리티 재계산)'
    ) +
    '</p>' +
    bits +
    '<small>Bit 32 → 1 · Parity / SSM / Data / SDI / Label · 테두리=실제 변경</small><p>주입 위치(정답): ' +
    esc(a.field) +
    ' · 실제 변경 Bit ' +
    esc(a.bits.join(', ') || '없음') +
    '</p><div class="field-table-scroll"><table><thead><tr><th>워드</th><th>Label 원시바이트/8진수</th><th>SDI</th><th>Data raw</th><th>SSM</th><th>Parity</th></tr></thead><tbody>' +
    facts +
    '</tbody></table></div><p>ICD 해석: ' +
    esc(a.original.definition?.name ?? '미등록') +
    ' (' +
    esc(a.original.unit ?? '?') +
    ') → ' +
    esc(a.received.definition?.name ?? '미등록 Label · 의미 미확인') +
    ' (' +
    esc(a.received.unit ?? '?') +
    ')</p><p>숫자 페이로드: ' +
    esc(a.original.value ?? '해석 불가') +
    ' → ' +
    esc(a.received.value ?? '해석 불가') +
    ' · 변화량 Δ ' +
    esc(a.delta === null ? '비교 불가 (파라미터/단위 다름)' : a.delta + ' ' + a.original.unit) +
    '</p><p>실제 관찰 증상: ' +
    esc(a.received.symptoms.join(', ') || '없음 · ACCEPT') +
    ' · 데이터 사용 ' +
    (a.received.usable ? '가능' : '불가') +
    '</p><p>SDI: ' +
    esc(a.received.sdiRole) +
    '</p><p>' +
    esc(a.received.icdLayout) +
    '</p><p>입증된 데이터 영향: ' +
    esc(a.impact) +
    '</p><p>원인 추정의 한계: ' +
    esc(a.diagnosis) +
    '</p><p class="field-critical">' +
    esc(a.risk) +
    '<br>ICD 표현범위와 실제 운용 허용범위는 다릅니다. 권위 있는 운용 범위·독립 센서 참조는 미제공입니다. USER_ASSUMPTION은 실험 가정입니다.</p></div>'
  );
}
export function mountFieldUI(root, getSource, onRun) {
  const host = root.getElementById('fieldFaultHost');
  host.innerHTML =
    '<div class="section-title"><div><h2>ARINC 필드 오류 시험</h2><p>현재 NASA 워드의 특정 필드를 바꾸고 수신 판정과 영향을 비교합니다.</p></div></div><p id="fieldSource">한 워드 읽기 또는 재생으로 시험 원본을 선택하세요.</p><div class="field-controls"><label>주입 방식<select id="fieldMode"><option value="TRANSMISSION">전송 비트 손상 · 패리티 재계산 없음</option><option value="SEMANTIC">유효한 패리티의 잘못된 데이터</option></select></label><label>필드<select id="fieldSelect"><option value="LABEL">Label · Bit 1–8</option><option value="SDI">SDI · Bit 9–10</option><option value="DATA" selected>Data · Bit 11–29</option><option value="SSM">SSM · Bit 30–31</option><option value="PARITY">Parity · Bit 32</option></select></label><div id="fieldOptions"></div></div><p id="fieldModeHelp" class="field-critical">소프트웨어 주입 시험입니다. 실제 전기적 버스 손상을 계측한 결과가 아닙니다.</p><button id="fieldRun" class="primary" disabled>필드 오류 주입·분석</button><div id="fieldResult" aria-live="polite">주입 전 원본과 수신기에서 관찰한 결과를 구분합니다.</div>';
  const get = id => root.getElementById(id),
    options = get('fieldOptions');
  function controls() {
    const field = get('fieldSelect').value,
      source = getSource(),
      w = source.row ? decode429(source.row.raw_hex) : null;
    const semantic = get('fieldMode').querySelector('option[value="SEMANTIC"]');
    semantic.disabled = field === 'PARITY';
    if (semantic.disabled) get('fieldMode').value = 'TRANSMISSION';
    get('fieldModeHelp').textContent =
      field === 'PARITY'
        ? 'Parity 단독 시험은 패리티 재계산 모드와 양립할 수 없습니다. 실제 통신이 아닌 소프트웨어 시험입니다.'
        : '전송 손상은 패리티를 재계산하지 않습니다. 의미 오류는 재계산합니다. 검출 결과는 주입 정답을 받지 않는 수신기가 판정합니다.';
    options.innerHTML =
      field === 'LABEL'
        ? '<label>변경 Label (8진수)<input id="fieldValue" value="' +
          (w ? ((parseInt(w.label, 8) + 1) % 256).toString(8).padStart(3, '0') : '377') +
          '" maxlength="3"></label>'
        : field === 'SDI'
          ? '<label>SDI 값<select id="fieldValue">' +
            [0, 1, 2, 3].map(v => '<option>' + v + '</option>').join('') +
            '</select></label>'
          : field === 'SSM'
            ? '<label>BNR 상태<select id="fieldValue"><option value="0">00 · Failure warning (고장 경고)</option><option value="1">01 · No computed data (계산값 없음)</option><option value="2">10 · Functional test (기능 시험)</option><option value="3">11 · Normal operation (정상)</option></select></label>'
            : field === 'PARITY'
              ? '<label>홀수 패리티<select id="fieldValue"><option value="invalid">의도적으로 불일치</option><option value="valid">일치 상태 확인 (변경 없을 수 있음)</option></select></label>'
              : '<label>ICD Data 비트<select id="fieldChoice"><option value="low">최하위 유효 비트</option><option value="high">상위 크기 비트</option><option value="sign">부호 비트</option><option value="individual">개별 비트</option></select></label><label>개별 Bit (ICD 범위만 허용)<input id="fieldBit" type="number" min="11" max="29" value="11"></label><small id="fieldDataRange">원본 ICD를 읽으면 변경 가능한 비트를 표시합니다.</small>';
  }
  const demos = document.createElement('div');
  demos.className = 'field-controls';
  demos.innerHTML =
    '<label>정의된 실험<select id="fieldDemo">' +
    PACK.demos.map(([id, label]) => '<option value="' + id + '">' + label + '</option>').join('') +
    '</select></label><button type="button" id="runDemo">예제 실행</button><p>USER_ASSUMPTION: 예제 범위·주기는 실험 가정이며 항공기 한계가 아닙니다.</p>';
  get('fieldRun').before(demos);
  get('runDemo').onclick = () => {
    try {
      const { row, icd } = getSource();
      if (!row) throw Error('먼저 +1로 워드를 수신하세요.');
      const a = onRun(demoRequest(row, get('fieldDemo').value, icd));
      get('fieldResult').innerHTML = a.timingEvidence ?? fieldEvidence(a);
    } catch (e) {
      get('fieldResult').textContent = e.message;
    }
  };
  get('fieldSelect').onchange = controls;
  controls();
  get('fieldRun').onclick = () => {
    try {
      const q = {
        field: get('fieldSelect').value,
        mode: get('fieldMode').value,
        value: get('fieldValue')?.value,
        choice: get('fieldChoice')?.value,
        bit: Number(get('fieldBit')?.value)
      };
      const a = onRun(q);
      get('fieldResult').innerHTML = fieldEvidence(a);
    } catch (e) {
      get('fieldResult').textContent =
        '시험 설정 오류: ' + e.message + ' · 선택 필드와 현재 ICD 할당을 확인하세요.';
    }
  };
  return {
    update() {
      const { row, icd } = getSource();
      const bit = get('fieldBit');
      if (row && icd && bit) {
        const w = decode429(row.raw_hex),
          spec = getIcd(icd, Number(row.bus_index_0based), w.label, w.sdi);
        if (spec) {
          const low = Math.max(11, spec.msb - spec.length + 2),
            high = Math.min(29, spec.msb + 1);
          bit.min = String(low);
          bit.max = String(high);
          if (root.activeElement !== bit && (Number(bit.value) < low || Number(bit.value) > high))
            bit.value = String(low);
          get('fieldDataRange').textContent =
            '현재 ICD: 변경 가능 Bit ' +
            low +
            '~' +
            high +
            ' · 부호 Bit ' +
            high +
            ' · 배율 ' +
            spec.coefficient1 +
            ' ' +
            spec.unit;
        }
      }
      get('fieldRun').disabled = !row || !icd;
      get('fieldSource').textContent = row
        ? '원본 #' +
          row.record_index +
          ' · ' +
          row.equipment_name +
          ' · Label ' +
          row.label_octal +
          ' · ' +
          row.raw_hex
        : '한 워드 읽기 또는 재생으로 시험 원본을 선택하세요.';
    }
  };
}
