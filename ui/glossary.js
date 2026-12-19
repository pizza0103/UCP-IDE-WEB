// Glossary pop-ups for protocol terms used across the app.
export const terms = [
  [
    '시뮬레이션 범위와 한계',
    'UCP-IDE는 브라우저에서 동작하는 소프트웨어 에뮬레이터입니다. TIA-232 UART 프레임, ISO 11898-1 Classical CAN 프레임·중재·오류 카운터, ARINC 429 32비트 워드, MIL-STD-1553B 명령·상태·데이터 워드를 비트 수준에서 모델링합니다. 전압·임피던스·전송선 특성 같은 물리 계층과 실제 장비의 타이밍은 모델링하지 않으며, 파형은 이상화한 신호 레벨입니다. 재생 데이터는 AIS 선박 기록, ArduPilot 비행 기록, NASA 공개 비행 데이터, ISOT MIL-STD-1553 데이터셋을 다시 읽은 것이며 실제 항공기·선박·장비와 연결되지 않습니다.'
  ],
  [
    'CSV',
    'Comma-Separated Values. 쉼표 등 구분자로 저장하는 표 파일입니다. 파일을 읽었다고 물리 통신이 수행된 것은 아닙니다.'
  ],
  [
    'Data Hub / 데이터 소스',
    '데이터를 미리 보고 전달 경로를 선택하는 공간입니다. 미리보기, 등록 원본, 실행 중 세션은 서로 다릅니다.'
  ],
  [
    '원본 기록 / 재생',
    '원본 행과 바이트를 보존하고 저장된 기록을 시간 순서대로 다시 읽습니다. 재생 시각은 실제 장비 수신 시각과 다릅니다.'
  ],
  [
    'AIS',
    'Automatic Identification System. 선박 식별·위치 등의 메시지 체계입니다. 이 프로젝트의 AIS CSV는 선박 관측 기록이며 CAN 프레임이 아닙니다.'
  ],
  [
    'MMSI',
    'Maritime Mobile Service Identity. 선박 등을 구분하는 9자리 해상이동업무 식별번호입니다. 크기나 순서에 물리적 의미가 있는 연속량이 아닙니다.'
  ],
  [
    'SOG / kn',
    'Speed Over Ground. 지면 기준 선박 속력입니다. knot(kn)는 시간당 1해리의 속력 단위입니다.'
  ],
  [
    'COG',
    'Course Over Ground. 지면 기준 실제 진행 방향이며 도(°) 단위입니다. 선수 방향 heading과 다를 수 있습니다.'
  ],
  [
    '위도·경도 / UTC',
    '위도는 남북 ±90°, 경도는 동서 ±180° 위치입니다. UTC는 협정세계시이며 현지 시각과 구분합니다. AIS 그래프는 파일의 UTC를 엄격히 읽습니다.'
  ],
  [
    'RS-232 / UART',
    'RS-232는 전기 인터페이스 규격이고 UART는 비동기 직렬 송수신 형식입니다. MCU의 TTL UART 핀은 RS-232 전압 신호가 아닙니다.'
  ],
  [
    'TX / RX / Loopback',
    'TX는 송신, RX는 수신입니다. Loopback(루프백)은 출력 신호를 입력으로 되돌리는 시험입니다. 소프트웨어 루프백과 실제 배선 계측은 구분합니다.'
  ],
  [
    'CAN',
    'Controller Area Network. 중재와 오류 검사를 사용하는 별도 버스입니다. 이 앱의 프레임/전압 파형은 소프트웨어 시뮬레이션이며 실제 트랜시버 측정이 아닙니다.'
  ],
  [
    'DBC',
    'CAN Database. CAN 식별자·비트 위치·부호·배율·단위를 정의하는 신호 사전입니다. 그래프는 실제 검증된 수신 프레임과 현재 사전이 있을 때만 표시합니다.'
  ],
  [
    'ARINC 429',
    '항공 전자 장비에 사용하는 32비트 워드 통신 규격입니다. NASA 파라미터를 Data Bus Tools가 변환한 워드 재생과 실제 항공기 버스 캡처를 구분합니다.'
  ],
  [
    'ICD',
    'Interface Control Document. 장비별 Label·데이터 비트·배율·단위를 정의하는 인터페이스 문서입니다. 이번 NASA 사전은 BNR이며 BCD 기록이라고 주장하지 않습니다.'
  ],
  [
    'Label (8진수)',
    'ARINC 워드의 Bit 1–8 신호 식별 필드입니다. 원시 바이트와 Label의 비트 순서를 뒤집어 올바른 8진수로 표시합니다. 같은 Label도 장비에 따라 의미가 다를 수 있습니다.'
  ],
  [
    'SDI',
    'Source/Destination Identifier. Bit 9–10 필드입니다. 실제 송수신 역할은 네트워크·ICD 할당이 필요하며 미제공이면 역할 미확인입니다.'
  ],
  [
    'SSM',
    'Sign/Status Matrix. Bit 30–31 상태 필드입니다. BNR의 정상/고장경고/계산값없음/기능시험과 BCD의 상태 해석은 다릅니다. 숫자 페이로드와 사용 가능성을 구분합니다.'
  ],
  [
    'BNR / BCD',
    'BNR(Binary Number Representation)는 부호와 배율을 가진 이진 수치 표현, BCD(Binary Coded Decimal)는 십진 숫자별 비트 표현입니다. 실습 BCD는 NASA 기록과 별도입니다.'
  ],
  [
    'Parity / 홀수 패리티',
    '32비트의 1 개수를 홀수로 만드는 Bit 32 검사입니다. 단일 비트 오류는 검출하지만 일부 짝수 비트 손상은 놓칠 수 있습니다. 패리티 일치가 의미의 진실성을 증명하지 않습니다.'
  ],
  [
    'CH10',
    'IRIG 106 Chapter 10 기록 컨테이너 형식입니다. 기록 구조 오류와 ARINC 워드 오류는 별도입니다. 실제 항공기 버스나 센서 교정의 인증을 뜻하지 않습니다.'
  ],
  [
    'SHA-256',
    '파일 바이트로 계산하는 해시 값입니다. 기록된 원본 해시와 일치하면 파일 동일성을 확인합니다. 내용의 물리적 진실성이나 센서 정확도까지 증명하지 않습니다.'
  ],
  [
    '합성 오류 / SYNTHETIC INJECTION',
    '원본을 보존하고 시험용 워드만 변경하는 소프트웨어 주입입니다. 실제 전기적 교란을 측정한 결과가 아닙니다.'
  ],
  [
    '오류 검출 / 원인 추정',
    '검출은 수신 워드에서 관찰된 검사 위반입니다. 주입 위치는 시험의 정답이며 검출기에 전달하지 않습니다. 패리티 위반만으로 고장 부품·발생 위치를 확정할 수 없습니다.'
  ],
  [
    'NOT_DETECTED / ACCEPT',
    '검출 안 됨과 수신 형식 수용입니다. 독립 참조·허용 범위가 없으면 유효한 패리티의 잘못된 데이터가 수용될 수 있습니다. 데이터가 옳다는 인증이 아닙니다.'
  ],
  [
    '오프라인 재생 / 실제 통신',
    'CSV REPLAY는 저장 파일, SOFTWARE SIMULATION은 계산된 모의 버스, LOOPBACK은 되돌림 경로, MEASURED PHYSICAL은 장비·배선·계측 증거가 있는 실제 통신입니다. 현재 물리 통신은 미검증입니다.'
  ],
  [
    'ACK / CRC / DLC',
    'ACK는 수신 확인 비트, CRC는 전송 비트열의 순환중복검사, DLC는 CAN 데이터 길이 코드입니다. 값이 맞더라도 시스템 의미·안전성까지 보증하지 않습니다.'
  ],
  [
    'TEC / REC / Bus-off',
    'CAN 송신/수신 오류 카운터와 오류 누적으로 송신을 차단하는 상태입니다. 현재는 시뮬레이터의 계산 상태입니다.'
  ],
  [
    'GCS / Heading / MSL / AGL',
    'GCS는 지상 관제 화면입니다. Heading은 방향, MSL은 평균해수면 기준 높이, AGL은 지면 기준 높이입니다. 원본 상대고도를 AGL로 자동 해석하지 않습니다.'
  ],
  [
    'ID / HEX / Payload / Raw',
    'ID는 식별자, HEX는 16진수, Payload는 데이터 내용, Raw는 해석 전 원시 표현입니다. 원본 워드를 참조 공학값으로 다시 인코딩하지 않습니다.'
  ],
  [
    '표본 / 감산 / 시간축',
    '그래프는 제한된 원본 행을 균등 표본으로 표시합니다. 제외·필터·표시 수를 구분하며 원본 파일은 바꾸지 않습니다. 서로 다른 시간기반·단위는 자동 비교하지 않습니다.'
  ],
  [
    'MIL-STD-1553B',
    '이 프로그램에서 BC·RT·BM 명령/응답을 소프트웨어로 재현합니다. 실제 MIL-STD-1553B 전기 신호와 버스 송수신은 검증되지 않았습니다.'
  ]
];
export function initGlossary() {
  if (document.getElementById('app-glossary')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'app-glossary';
  dialog.className = 'app-glossary';
  dialog.setAttribute('aria-labelledby', 'app-glossary-title');
  dialog.innerHTML =
    '<div style="display:flex;justify-content:space-between;gap:10px"><h2 id="app-glossary-title">용어 설명 · 현재 프로젝트에서의 뜻</h2><button id="app-help-close">닫기 (Esc)</button></div><p>현재 화면의 데이터 출처·단위·검출 한계를 확인하세요. 물리 통신은 검증하지 않았습니다.</p><input id="app-help-search" type="search" aria-label="용어 검색" placeholder="MMSI, SSM, 패리티 등 검색"><dl id="app-help-list"></dl>';
  document.body.append(dialog);
  const list = dialog.querySelector('dl'),
    search = dialog.querySelector('input');
  function draw() {
    const q = search.value.toLowerCase();
    list.replaceChildren();
    for (const [term, meaning] of terms.filter(t => t.join(' ').toLowerCase().includes(q))) {
      const dt = document.createElement('dt'),
        dd = document.createElement('dd');
      dt.textContent = term;
      dd.textContent = meaning;
      list.append(dt, dd);
    }
    if (!list.children.length) list.textContent = '일치하는 용어가 없습니다.';
  }
  function open(term = '') {
    search.value = term;
    draw();
    if (!dialog.open) dialog.showModal();
    search.focus();
  }
  const button = document.createElement('button');
  button.className = 'app-help-button';
  button.textContent = 'ⓘ';
  button.title = '용어 설명';
  button.setAttribute('aria-label', '용어 설명');
  button.setAttribute('aria-haspopup', 'dialog');
  button.onclick = () => open();
  const sim = document.createElement('button');
  sim.className = 'app-sim-badge';
  sim.textContent = 'SIMULATION';
  sim.title = '시뮬레이션 범위와 한계';
  sim.dataset.appHelp = '시뮬레이션 범위';
  document.querySelector('.bus-tabs').append(sim, button);
  dialog.querySelector('button').onclick = () => dialog.close();
  search.oninput = draw;
  dialog.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dialog.close();
    }
  });
  document.addEventListener('click', e => {
    const b = e.composedPath().find(n => n?.dataset?.appHelp);
    if (b) open(b.dataset.appHelp);
  });
}

terms.push(
  ...[
    [
      'Telemetry / Primary Flight Display / Flight Deck',
      '텔레메트리는 수신한 상태 수치, Primary Flight Display는 주요 비행 상태 표시, Flight Deck은 이 프로젝트의 비행 관측 화면입니다. VERIFIED는 해당 소프트웨어 수신 검사 범위이며 실제 항공기 상태 인증이 아닙니다.'
    ],
    [
      'VALID / INVALID / STALE / NO DATA',
      '표시 기준에서 유효, 무효, 오래되어 갱신이 필요한 값, 아직 수신한 값 없음입니다. 오래된 값이나 수신 없음 상태를 새 측정값으로 채워 넣지 않습니다.'
    ],
    [
      'Baud / 8N1 / Start·Stop bit / Framing',
      'Baud는 심볼 속도입니다. 8N1은 데이터 8비트·패리티 없음·정지 1비트 설정입니다. 시작/정지 비트는 프레임 경계이며 Framing 오류는 정지 비트 등 형식 불일치입니다. FE CLEAR는 형식 오류 플래그 없음이라는 뜻입니다.'
    ],
    [
      'Arbitration / Stuff / Retry / Listen-only / Filter',
      'CAN 중재는 동시 송신 시 버스 규칙으로 승자를 결정합니다. Stuff는 긴 같은 비트열 사이에 추가하는 비트, Retry는 재시도, Listen-only는 관측 전용, Filter는 수신 조건입니다. 이 화면의 동작은 소프트웨어 모의 결과입니다.'
    ],
    [
      'Scope / Waveform / Sample / Cursor',
      'Scope는 파형 관측 영역, Waveform은 시간에 따른 신호 표현, Sample은 표본, Cursor는 관측 위치입니다. 시뮬레이션 파형을 실제 오실로스코프 계측이라고 해석하지 않습니다.'
    ],
    [
      'Engineering value / Scale / Sign / MSB / LSB',
      '공학값은 비트열에 ICD의 부호와 배율·오프셋을 적용한 수치입니다. MSB/LSB는 상위/하위 비트입니다. 숫자로 표현 가능하다는 사실과 실제 운용 허용 범위는 별개입니다.'
    ],
    [
      'Profile / Mapping / Registration / Session',
      '프로파일은 파일 구조 분류, 매핑은 필드·단위 해석 규칙, 등록은 데이터 원본 보관, 세션은 명시적으로 시작한 독립 실행 상태입니다. 미리보기 소스 변경은 기존 세션 재시작이 아닙니다.'
    ],
    [
      'READY / LOADED / BLOCKED / PASS / FAIL / NOT_VERIFIED',
      '준비됨, 읽기 완료, 조건 미충족으로 경로 차단, 실제 실행한 검사 통과, 실패, 아직 검증하지 않음입니다. PASS를 물리 통신·항공기 안전 전체의 보증으로 확대하지 않습니다.'
    ],
    [
      'MapLibre / WebGL / Basemap / Projection / DEM',
      '지도 렌더링 라이브러리, GPU 그래픽 인터페이스, 배경 지도, 투영 방식, 지형 고도 데이터입니다. 지도 타일이 잠시 로딩 중인 상황은 수신 좌표 자체의 오류가 아닙니다. 3D 표시가 측량·물리 계측 증거인 것은 아닙니다.'
    ],
    [
      'Timebase / Latency / Gap / FIFO / Overrun',
      '시간기준, 지연, 신호 간격, 선입선출 버퍼, 처리 전에 덮이거나 넘친 상태입니다. 서로 다른 시간기반을 동기화하지 않은 수치는 통신 지연 비교에 바로 쓰지 않습니다.'
    ],
    [
      'FCC / PWR / IRS / ADS / EICAS',
      'FCC/PWR는 이 프로젝트 CAN 사전의 송신 노드 라벨입니다. IRS와 ADS 등은 NASA/출판사 ICD의 장비 분류 이름입니다. 같은 라벨이나 검출 증상만으로 실제 탑재 장비·부품 고장을 확정하지 않습니다.'
    ]
  ]
);
