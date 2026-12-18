# 기능 검증 · CSV 인식 개선 · 코드 정리 보고서

> **공개 저장소에 대해**: GitHub에는 앱·시험·정리된 문서만 올렸습니다. 이 문서가 가리키는 중간 작업 기록(`docs/history/`, `docs/verification-20261218/`, `integration/baseline-ucp/` 등 옛 증빙·복사본, `qa-artifacts/`)은 올리지 않았고 원래 작업 사본에만 있습니다. 최종 검증 결과와 화면은 [docs/evidence-20261219](evidence-20261219/README.md)에 있습니다.

- 날짜: 2026-12-18
- 폴더: `UCP-IDE-WEB` (git, `main`)
- 작업 전 상태 태그: `pre-verify-refactor-20261218`. 모든 변경은 로컬 커밋만 했고 GitHub push와 배포는 하지 않았습니다.
- 확인 방법: 로컬 서버 `node server.mjs 8791`과 Chrome(Playwright)에서 실제 화면을 클릭했습니다. 함수를 직접 부르는 방식은 쓰지 않았습니다.

## 1. 요약

| 질문 | 결과 |
|---|---|
| 각 실습에서 데이터를 바꿔도 동작하는가? 55AA만 되는가? | 4개 실습 모두 다른 값으로 동작합니다. 55AA는 MIL 실습의 "가상 장치 규칙" 데모 조건일 뿐이고, 다른 RT·SA·데이터도 송수신과 판정이 정상입니다. 다만 RS-232에서 버그 2건(8비트+패리티 오판, 1바이트만 입력 가능)을 찾아 고쳤습니다. |
| 다른 CSV도 통신별로 인식되는가? | 작업 전에는 프로젝트 CSV와 열 이름이 정확히 같아야 했습니다. 이제는 열 이름 동의어, 값 형태, 사용자 열 지정 순서로 인식합니다. 처음 보는 형식 8종으로 4개 통신 모두 업로드→재생→오류 검출까지 확인했습니다. |
| 코드를 10배 줄일 수 있는가? | 아니요, 현실적이지 않습니다. 브라우저가 실제로 쓰는 코드는 116개 파일, 약 1.2 MB입니다. 저장소가 커 보이는 이유는 시험·증빙·옛 복사본(`integration/` 약 52 MB, `verification/` 약 22 MB) 때문입니다. 이번에는 안전하게 줄일 수 있는 부분만 줄였습니다(아래 5장). |

## 2. 직접 실습: 입력값을 바꿔 확인한 결과

| 실습 | 넣은 값 | 결과 |
|---|---|---|
| RS-232 | 0x43, 255 (8N1), 0x1F (5N1), 0x41 (7E1) | 정상 수신 |
| RS-232 | 0xC3 (8E1), 0xFF (8O1) | 작업 전: 0x43, 0x7F로 수신했는데 ACCEPTED로 표시함. 1차에서 버그로 고쳤고, 2차에서 소유자 의도(조용한 오류)에 맞게 **선택식으로 되살렸습니다** (8.1 참조) |
| RS-232 | `Hello`, `0x55 0xAA 0x00 0xFF` | **작업 전: 입력 거부(한 바이트만 가능).** 지금은 바이트마다 프레임 1개씩 전송(5개, 4개) |
| RS-232 | `0x1FF`, `1,300` | 범위 밖이라 `FAIL: INPUT`으로 거부. 작업 중 한때 문자열로 보내던 문제도 고쳤습니다 |
| CAN (2진 편집기) | ID 0x7FF + 8바이트, ID 0x000 + DLC 0, 0x1A5 + 3바이트, 0x321 + 1바이트 | 모두 송신, ACK, 수신 승인 |
| ARINC 429 | Label 312 (지상 속도) | 245.5 kt로 해석 |
| ARINC 429 | Label 001, 377 (ICD에 없음) | 작업 전에는 "UNMAPPED"만 표시. 지금은 SDI, SSM, 원시값, BNR·BCD 해석을 보여 주고 의미는 추측하지 않습니다 |
| ARINC 429 | Label 203 + SSM 10 | FUNCTIONAL_TEST로 거부 (정상 동작) |
| MIL-STD-1553B | RT5/SA1/0x55AA | 수신 승인, 가상 장치 동작 |
| MIL-STD-1553B | RT12/SA7 4워드, RT30/SA30 RT→BC, RT0 32워드 | 수신 승인 (장치 규칙 대상은 아님) |
| MIL-STD-1553B | 데이터 비트 반전 | 수신 거부 (패리티) |
| MIL-STD-1553B | RT31 | 브로드캐스트 주소로 표시 (정상 동작) |

MIL 화면의 "가상 장치" 이름을 "가상 장치 규칙 · RT5/SA1이 0x55AA를 받으면 동작"으로 바꿨습니다. 55AA가 유일한 입력처럼 보이지 않도록 하기 위해서입니다.

## 3. CSV 인식 방식 검토와 변경

### 작업 전
- RS-232와 CAN은 진단기가 `sentence`, `can_id`, `data_hex` 같은 정확한 열 이름을 읽었습니다. 다르면 `CSV_PROFILE_MISMATCH`가 났습니다.
- ARINC는 NASA 데이터셋만 재생할 수 있었고 로컬 CSV를 넣을 경로가 없었습니다.
- MIL은 ISOT 열 16개(`msgId`, `connType`, `dw0`…)가 모두 있어야 했습니다.
- 자동차 ECU 로그 같은 CSV는 열 이름을 바꾸지 않으면 쓸 수 없었습니다.

### 작업 후: `flight-gateway/data/csv-adapter.js` 한 곳에서 처리
1. **표준 열이 이미 있으면** 원문 그대로 통과합니다. 기존 프로젝트 CSV의 결과는 한 글자도 바뀌지 않습니다(검출 수 40 / 62 / 30 그대로).
2. **열 이름 동의어**: 통신별로 필드마다 흔한 이름을 등록했습니다. 대소문자, 공백, `_`는 무시합니다. 예: CAN ID는 `ID`, `Arbitration ID`, `MsgID`, `COB-ID`. 이름이 맞아도 값의 80% 이상이 형태 검사(16진 ID, 0~64 DLC 등)를 통과해야 채택합니다.
3. **값 형태**: 머리글이 없는 파일은 값만 보고 정합니다. 예: 2자리 16진 열이 이어지면 데이터 바이트, 점점 커지는 소수 열이면 시간.
4. **바이트 열 합치기**: `D0..D7`, `DATA[0]..`, `B1..B8` 같은 열은 하나의 데이터로 합칩니다. MIL의 `dw0..`, `word1..` 열도 마찬가지입니다.
5. **시간 단위**: 사용자가 고른 단위가 먼저이고, 없으면 열 이름(ms, us)을 봅니다. 그래도 없으면 1~100 ms 간격의 정수를 µs로 읽습니다. 어느 쪽이든 화면에 "µs로 읽어 초로 바꿨습니다" 같은 메모를 남깁니다.
6. **candump 텍스트 로그**(`(1700000000.123) vcan0 123#11223344`)도 읽습니다.
7. **사용자 열 매핑**(Data Hub → "데이터 구조·검증 및 매핑"): 통신 종류, 필드별 열, CAN ID 진법(16진·10진), 시간 단위를 직접 고르고 "이 매핑으로 적용"을 누릅니다. 필수 열이 없으면 `CSV_MAPPING_REQUIRED`와 빠진 필드 이름을 보여 줍니다.
8. ARINC는 필드 열(label·sdi·data·ssm·parity)에서 32비트 워드를 조립합니다. 패리티 열이 없으면 홀수 패리티로 채웁니다. 결과는 NASA와 같은 열 구조로 ARINC 실습에 넘어가 재생됩니다(`reference_source=LOCAL_CSV`). NASA ICD 기준값이 없으니 구조 검사(패리티·SSM·필드)만 하고, "ICD에 Label 없음"은 오류로 세지 않습니다.
9. MIL은 command word를 해석하거나 RT·T/R·SA·WC 열을 받아 ISOT 열로 바꿉니다. 그래서 MIL 실습과 Mission Console 모두 재생할 수 있습니다.

CAN 진단에는 두 가지를 추가했습니다.
- 29비트 확장 ID: ID를 4자리 이상 16진으로 쓰고 비행 DBC 프로파일이 아닐 때 확장 ID로 받습니다.
- 주기가 정해지지 않은 일반 로그: ID마다 관측 주기의 중앙값을 구하고, 그 2.5배를 넘는 공백을 `TIMING_GAP`으로 검출합니다.

### 외부 형식 시험 파일 (`diagnostic-fixtures/external/`, 생성기 `make-external.mjs`)

| 파일 | 형식 | 넣은 오류 | 브라우저 결과 |
|---|---|---|---|
| `CAN_SAVVYCAN_ECU_LOG.csv` | SavvyCAN 형식 자동차 ECU 로그 (`Time Stamp, ID, Extended, Bus, LEN, D1..D8`, µs) | DLC 불일치, 잘못된 ID 'ZZZ', 0x0C9 16주기 끊김 | 396/396 재생, 검출 3: DLC_MISMATCH, CAN_ID_INVALID, TIMING_GAP |
| `CAN_CANDUMP_vcan.log` | candump 텍스트 | 없음 | 120/120 재생, 검출 0 |
| `CAN_HEADERLESS_ECU.csv` | 머리글 없는 바이트 열 로그 | 없음 | 150/150 재생, 검출 0 |
| `RS232_NMEA_GPS_LOG.csv` | GPS NMEA ($GPGGA·$GPRMC) | 체크섬 오류, 체크섬 누락 | 200/200 재생, 검출 2 |
| `ARINC429_FIELD_MONITOR_LOG.csv` | 필드 열 (time, channel, label, sdi, data 19비트, ssm, parity) | SSM 00, SSM 01, 패리티 반전 | 300워드 재생: SSM_FAILURE_WARNING, SSM_NO_COMPUTED_DATA, PARITY_ERROR (그 밖의 검출 없음) |
| `ARINC429_RAW_WORD_LOG.csv` | `;` 구분 32비트 워드 | 비트 1개 반전 | 200워드 재생: PARITY_ERROR 1건 |
| `MIL1553_BUS_MONITOR_LOG.csv` | 버스 모니터 (time_us, bus, cmd, rt, tr, sa, wc, data, status) | 데이터 워드 누락, Message Error 비트, Busy 비트 | 160/160 재생: MESSAGE_LENGTH_MISMATCH, RT_MESSAGE_ERROR, RT_BUSY. Mission Console에서도 재생 |
| `NON_PROTOCOL_WEATHER.csv` | 기상 데이터 (통신과 무관) | — | 일반 표와 차트로만 표시, 4개 실습 경로는 비활성 (정상) |

응용 화면 안내도 확인했습니다.
- Flight GCS: ECU 로그는 비행 데이터가 아니므로 "CAN 실습 CSV …에는 비행 DBC 프레임이 없어 비행 계기로 표시하지 않습니다"라고 이유를 보여 줍니다.
- AIS Radar: GPS 로그는 선박 문장이 아니라는 이유를 같은 방식으로 보여 줍니다.

## 4. 클릭 검증 중 발견하고 고친 문제

| # | 증상 | 원인 | 수정 위치 |
|---|---|---|---|
| 1 | RS-232 8비트 + 패리티에서 0xC3이 0x43으로 수신되는데 ACCEPTED로 표시 | 패리티가 있으면 데이터 칸을 7칸으로 계산함 | `index.html` `executeTransmissionInternal` |
| 2 | RS-232 직접 입력이 한 바이트만 됨 | 입력 해석이 단일 값만 처리 | `index.html` `executeTransmission` |
| 3 | `0x1FF`을 문자열로 보내 버림 (2번 수정 직후) | 숫자처럼 생긴 입력도 문자열로 처리 | `index.html` `executeTransmission` |
| 4 | Flight GCS에서 ECU CSV일 때 "Data Hub에서 CAN CSV를 고르라"는 잘못된 안내 | 안내 문구가 CSV가 없는 경우만 가정함 | `flight-gateway/index.js` `noFlightCsvReason` |
| 5 | 매핑 적용 후 결과 문구가 보이지 않음 | 다시 그린 화면 대신 이전 요소에 결과를 씀, 패널이 닫힘 | `flight-gateway/ui/data-hub.js` `renderMappingForm` |
| 6 | ARINC 로컬 CSV를 처음 열면 상태가 NASA로 덮임 | 처음 시작한 NASA 초기화가 늦게 끝나며 덮어씀 | `modules/arinc429/src/app.mjs` `init` (나중 초기화가 우선) |
| 7 | ARINC 로컬 CSV 재생 중 화면 오류(`equipment` of null) | ICD 정의가 없는 행을 가정하지 않음 | `app.mjs` `renderBitInspector` |
| 8 | ARINC 로컬 CSV의 모든 워드가 "Label 없음"으로 검출됨 | NASA ICD 기준 규칙을 그대로 적용 | `app.mjs` `localPolicies` (로컬 CSV에서만 ICD 규칙 끔) |
| 9 | 다른 CSV로 바꿔도 이전 CSV의 진단 기록이 남음 | 데이터 교체 시 기록을 비우지 않음 | `app.mjs` `clearSessionLog` (보관 후 비움) |
| 10 | 로컬 ARINC 뒤에 NASA를 다시 고르면 무결성 확인이 끝나지 않음 | 로컬 데이터를 해제하지 않고 NASA 상태를 조회함 | `data-hub.js` `nasaReady` |

## 5. 코드 정리와 크기

| 항목 | 작업 전 (`pre-verify-refactor-20261218`) | 작업 후 (`HEAD`) |
|---|---|---|
| 브라우저가 불러오는 자체 코드 (MapLibre 제외) | 115개 파일, 12,570줄, 1,177,642바이트 | 116개 파일, 12,858줄, 1,195,471바이트 |

- **줄인 부분**
  - 런타임 JS/HTML 어디에서도 쓰지 않는 CSS 규칙 108개(약 11 KB)를 지웠습니다(`workspace.css`, `app.css` 등). 동적으로 만드는 클래스 이름은 남겼습니다. 지운 뒤 화면 스크린샷을 작업 전과 픽셀 단위로 비교했고, 레이아웃 차이는 없었습니다. 차이가 난 곳은 재생 중 바뀌는 값과 의도한 문구 변경뿐이었습니다.
  - MIL CSV 파서가 Data Hub 파서와 같은 일을 하는 복사본이어서 공용 `parseCSV`를 쓰게 했습니다(15줄 → 6줄).
  - 호출하는 곳이 없는 `ingestAutomatic`을 지웠습니다(`diagnostic-center.js`).
- **늘어난 부분**: CSV 인식기 `csv-adapter.js`(212줄, 약 18 KB)와 ARINC 로컬 CSV 경로입니다. 이번에 요청한 기능이라 전체 크기는 약 1.5% 늘었습니다.
- **10배 단축에 대한 판단**: "10배"는 저장소 전체를 보면 그렇게 보입니다. 저장소에는 화면 코드의 옛 복사본(`integration/baseline-ucp/`), 시험 결과, 스크린샷 증빙이 함께 들어 있습니다. 실제 앱 코드를 1/10로 줄이려면 4개 실습과 3개 응용을 다시 써야 합니다. 그렇게 하면 이미 통과한 시험 458개와 화면 검증을 처음부터 다시 맞춰야 해서, 배포 전 단계에서 권하지 않습니다.
- **더 줄일 수 있는 후보** (기능 삭제 없이, 별도 작업으로 권장)
  1. 배포는 런타임 116개 파일과 데이터만 올리고, `integration/`, `verification/`, `qa-artifacts/`, `handoff/`, 루트의 보고서 `.md`와 `.log`는 빼기. 저장소 크기와 "코드가 많아 보이는 문제"가 크게 줄어듭니다. 파일은 지우지 않고 배포 대상에서만 빼는 방식입니다.
  2. 이름에 `-v1`, `-v2`, `hotfix`가 붙은 패치 층(`ucp-integration-hotfix-v1.mjs/.css`, `ucp-integration-core-v1.mjs`, `can-workspace-v2.js`, `flight-gcs-v2.js`)을 원래 파일에 합치기.
  3. `index.html`(126 KB)에 남은 옛 RS-232·AIS 코드를 모듈 파일로 옮기기.
  4. `workspace.css`(118 KB)는 셀렉터 앞부분 이름만 같아도 남겨 둔 규칙이 약 150개 더 있습니다. 화면별로 확인하면서 정리하기.

## 6. 시험 결과 (최종)

| 시험 | 결과 |
|---|---|
| `npm test` | 458 / 458 통과 (작업 전 451 + 새 시험 7) |
| `npm run test:arinc` | 107 / 107 |
| MIL (`modules/mil1553/tests`) | 175 / 175 |
| Mission Console (`mission-console/tests`) | 17 / 17 |
| 브라우저 흐름, 프로젝트 CSV (`baseline/flow-full.mjs`) | 1280×720, 1366×768, 1920×1080 각각 17 / 17. 화면 오류와 콘솔 오류 0 |
| 브라우저 흐름, 외부 CSV (`baseline/flow-external.mjs`) | 1366×768에서 13 / 13. 오류 0 |

프로젝트 CSV의 검출 수는 작업 전과 같습니다: RS-232 43,192행 중 40건, CAN 69,252행 중 62건, MIL 210건 중 30건, ARINC 패리티 주입 검출.
스크린샷과 결과 JSON은 `docs/verification-20261218/`에 있습니다.

## 7. 남은 문제와 한계

- 열 이름 동의어 목록에 없는 이름이고 값 형태로도 정할 수 없으면 자동 인식이 안 됩니다. 이때는 매핑 화면에서 직접 지정해야 합니다. 머리글이 있는 파일은 값만 보고 정하지 않습니다(날씨 CSV가 CAN으로 잘못 인식되는 일을 막기 위해서).
- 외부 ARINC CSV는 ICD(Label 의미, 단위, 범위)가 없어서 범위·변화율 검사를 할 수 없습니다. SSM 의미(BNR/BCD)도 Label 형식을 모르면 일반 해석으로 보여 줍니다.
- 외부 CAN 로그는 DBC가 없어서 신호 해석(속도, 회전수 등) 없이 프레임 수준 검사만 합니다. 비행 계기(Flight GCS)는 비행 DBC 프레임일 때만 움직입니다.
- 외부 시험 파일은 제가 실제 도구 형식을 본떠 만든 파일입니다. 실제 장비에서 받은 로그로는 아직 확인하지 못했습니다.
- ARINC 로컬 CSV에서 패리티 오류는 "기록/참조"와 "수신 검출" 두 곳에 함께 나타납니다. 원본 행 검사와 수신기 검사가 모두 잡기 때문이며, 개수가 1건이 아닌 2건으로 보입니다.
- GitHub push, Pages 배포, 파일 삭제는 하지 않았습니다. 사용하지 않는 합성 CSV 삭제와 배포 범위 결정은 소유자 확인이 필요합니다.

## 8. 2차 작업 (2026-12-18 오후): 2진 비트 칸 · 조용한 오류 · CSV 완전 자동 인식 · 기능 분리

### 8.1 0xC3 → 0x43 ACCEPTED 에 대해

1차 작업에서 이 동작을 버그로 보고 고쳤습니다. 소유자가 의도한 "조용한 오류"였기 때문에 되살렸습니다.
다만 기본 송수신이 항상 틀리게 나오면 정상 학습이 안 되므로 **선택식**으로 넣었습니다.

- 기본(조용한 오류 "없음"): 0xC3을 보내면 0xC3을 받습니다.
- "MSB 손실 (0xC3→0x43)": 송신기가 최상위 비트를 잃은 값으로 패리티까지 계산해 보냅니다. 수신기는 FE·PE 없이 **RX ACCEPTED**, 받은 값은 0x43입니다.
  터미널에 `SILENT ERROR` 카드가 남고, 보내려던 값과 받은 값을 2진수로 나란히 보여 줍니다.
- "2비트 반전 (패리티 통과)": D1·D2를 동시에 뒤집습니다(0xC3→0xC5). 1의 개수 홀짝이 그대로라 패리티가 통과합니다.
- UART 엔진(`executeTransmissionInternal`)은 손대지 않았습니다. 조용한 오류는 엔진에 들어가기 전 값만 바꾸는 별도 파일(`modules/rs232/direct-input.mjs`, `modules/common/silent-fault.mjs`)에 있습니다.

### 8.2 다른 통신의 조용한 오류

| 통신 | 조용한 오류 | 수신기 판정 | 보여 주는 것 |
|---|---|---|---|
| CAN | CRC 계산 **전에** DATA 바이트 1의 비트 3·4 반전 | CRC 정상, ACK, 수신 승인 | 보내려던 DATA와 받은 DATA를 2진수로 비교 |
| ARINC 429 | DATA 비트 11·12 동시 반전 (`⑥ 조용한 오류` 버튼) | 홀수 패리티 통과, 수신 승인 | 245.5 kt → 245.6875 kt 처럼 값이 바뀐 것과 DATA 2진 비교 |
| MIL-STD-1553B | DATA 1비트 변경 + 패리티 재계산 (오류 주입 "조용한 오류 · 잘못된 데이터 · 패리티 정상") | 수신 승인 | "DATA 0: 보내려던 … → 받은 …" 2진 비교 |

### 8.3 2진 비트 칸 (클릭할 때마다 0 → 1 → P)

P는 "쓰지 않는 자리"이며 0으로 전송됩니다. 모든 칸은 기존 입력칸과 서로 연동되어, 칸을 누르면 입력칸이 바뀌고 입력칸에 쓰면 칸이 바뀝니다.
공용 부품 하나(`modules/common/bit-cells.mjs`)를 4개 실습이 같이 씁니다.

| 통신 | 칸 | 특징 |
|---|---|---|
| RS-232 | DATA D7→D0 (송신기 패널) | Data Bits보다 위 자리는 P로 잠김 (7비트면 D7=P) |
| CAN | ID 11비트, DATA 바이트별 8비트 | 모두 P인 마지막 바이트는 보내지 않아 DLC가 줄어듦 |
| ARINC 429 | Parity·SSM·DATA·SDI·Label (bit32→1) | Parity 칸을 누르면 자동 패리티가 꺼져 직접 시험 가능 |
| MIL-STD-1553B | 수신 RT 5비트, Subaddress 5비트, DATA 워드마다 16비트 | 데이터 입력은 이제 2진수(`0b0101…`)가 기본, HEX도 받음 |

화면 표시도 2진수를 먼저 보여 주고 HEX는 보조로 적었습니다.

### 8.4 CSV 열 자동 인식 (사용자가 열을 고르지 않음)

1차 작업 뒤에는 머리글 이름이 동의어 목록에 없으면 "열 매핑" 창이 열렸습니다. 이제는 아래 순서로 자동으로 찾고, 매핑 창은 그래도 못 찾을 때만 엽니다.

1. 정확한 열 이름 (`can_id`, `label`, `rt` …)
2. 바이트·워드가 열마다 나뉜 형식 (`D0..D7`, `DATA[0]..`, `dw0..`)
3. 단위나 번호가 붙은 이름 (`ID (hex)`, `Time Offset (ms)`, `Label (Octal)`, `Command Word 1`, `Time Tag (us)`)
4. 값 형태: 이름이 전혀 맞지 않아도 값으로 찾습니다. 머리글이 있는 파일에는 더 엄격한 규칙을 써서 날씨 표를 통신 로그로 읽지 않습니다.
   - RS-232 문장: `$`·`!`로 시작하거나 `*체크섬`이 있거나 쉼표 필드가 있는 문장
   - CAN 데이터: 16진 바이트 문자열이면서 A–F 문자나 공백 구분이 있는 값. ID는 데이터 왼쪽의 16진 열(시간·길이 열 제외)
   - ARINC: 8자리 16진수 또는 32자리 2진수 워드
   - MIL: 정확히 4자리 16진수 명령 워드

실제 도구의 머리글 이름을 본뜬 시험 파일 6개를 추가했습니다. 값은 합성이고 머리글 이름이 실제 형식과 같습니다.

| 파일 | 본뜬 형식 | 인식 | 넣은 오류 → 검출 |
|---|---|---|---|
| `CAN_PCAN_VIEW_TRACE.csv` | PCAN-View 추적 (세미콜론, ms) | CAN (이름) | DLC 불일치 1건 → DLC_MISMATCH |
| `CAN_KVASER_EXPORT.csv` | Kvaser CSV (Identifier, D0..D7) | CAN (이름) | 없음 → 0건 |
| `CAN_ECU_KOREAN_HEADER.csv` | 자동차 ECU 로그, 한글 머리글 `시간,식별자,길이,데이터` | CAN (값) | 없음 → 0건 |
| `ARINC429_ANALYZER_EXPORT.csv` | 버스 분석기 (`Label (Octal)`, `Word (Hex)`) | ARINC 429 (이름) | 패리티 1건 → PARITY_ERROR |
| `MIL1553_MONITOR_EXPORT.csv` | 1553 모니터 (`Command Word 1`, `Status Word 1`) | MIL (이름) | 길이 1건, Busy 1건 → 둘 다 검출 |
| `RS232_TERMINAL_LOG.csv` | 터미널 프로그램 (`Received Data`) | RS-232 (값) | 체크섬 1건 → CHECKSUM_ERROR |
| `NON_PROTOCOL_WEATHER.csv` | 날씨 표 (대조군) | 인식 안 함 (정상) | 통신 경로 모두 막힘 |

### 8.5 v1 · v2 · hotfix 파일

같은 내용의 짝 파일이 있는지 바이트 단위로 비교했습니다. **내용이 같은 사본은 없었습니다.** 그래서 지우지 않고 기능 이름으로 바꿨습니다.

| 이전 이름 | 새 이름 |
|---|---|
| `flight-gateway/ui/can-workspace-v2.js` | `can-workspace.js` |
| `flight-gateway/ui/flight-gcs-v2.js` | `flight-gcs.js` |
| `flight-gateway/ui/ucp-integration-core-v1.mjs` | `harness-gate-core.mjs` |
| `flight-gateway/ui/ucp-integration-hotfix-v1.mjs` / `.css` | `harness-gate.mjs` / `.css` |

시험 증빙 폴더(`verification/`)에서는 바이트가 같고 어디서도 경로로 참조하지 않는 사본 56개(약 2.5 MB)만 뺐습니다. 목록과 남긴 원본은 `docs/EVIDENCE_DEDUP_20261218.md`에 있습니다.
경로로 참조되는 사본 50개는 남겼습니다. 시험 증빙은 과정 기록이므로 저장소에 그대로 둡니다.

### 8.6 기능별 분리

`docs/ARCHITECTURE.md`에 층과 의존 방향, 기능별 책임 파일, 처음부터 다시 만드는 8단계, 바꾼 곳별로 돌릴 시험을 적었습니다.
새 기능은 모두 새 파일에 두고 기존 파일에는 연결 몇 줄만 넣었습니다.

| 새 파일 | 줄 수 | 역할 |
|---|---|---|
| `modules/common/bit-cells.mjs` | 약 65 | 4개 실습 공용 비트 칸 |
| `modules/common/silent-fault.mjs` | 약 30 | 4개 실습 공용 조용한 오류 규칙 |
| `modules/rs232/direct-input.mjs` | 약 50 | RS-232 비트 칸·조용한 오류 화면 |
| `tests/bit-cells-silent.test.mjs` | 약 50 | 위 규칙의 단위 시험 5개 |

### 8.7 2차 시험 결과

| 시험 | 결과 |
|---|---|
| `npm test` | 464/464 통과 (새 단위 시험 6개 포함) |
| `npm run test:arinc` | 107/107 |
| MIL `node --test modules/mil1553/tests/*.test.mjs` | 175/175 |
| Mission `node --test mission-console/tests/*.mjs` | 17/17 |
| 브라우저 전체 흐름 `flow-full` (기존 17단계 + 비트 칸·조용한 오류 4단계) | 1280×720, 1366×768, 1920×1080 각각 21/21 통과, 콘솔 오류 0 |
| 브라우저 외부 CSV 흐름 `flow-external` (기존 13단계 + 자동 인식 6단계) | 1366×768에서 19/19 통과, 콘솔 오류 0, 자동 인식 6개 파일 모두 열 매핑 창이 열리지 않음 |

스크린샷과 결과는 `docs/verification-20261218/round2/`에 있습니다.

### 8.8 남은 한계

- 실제 장비에서 받은 로그로는 아직 확인하지 못했습니다. 시험 파일은 머리글 이름만 실제 형식을 따르고 값은 합성입니다.
- 값만으로 찾는 인식은 열이 아주 적거나(1~2행) 값이 애매하면 시간 열을 못 찾을 수 있습니다. 이때는 기록 순서대로 재생합니다.
- MIL 데이터 입력칸에 HEX로 쓰면 입력칸은 HEX로 남고 비트 칸만 2진수로 바뀝니다.
- ARINC 직접 실습은 비트 칸이 늘어 왼쪽 입력 영역이 세로로 스크롤됩니다(1280×720에서 확인).

## 9. 3차: 초보 개발자에게 넘겨도 되는가 (2026-12-18)

질문: "프로토타입으로 다른 초보 개발자들에게 던져줘도 문제없을 만큼 깔끔하게 정리했어?"
되돌림 지점: 태그 `pre-beginner-cleanup-20261218` (3차 시작 직전).

### 9.1 index.html 분리

| | 전 | 후 |
|---|---|---|
| `index.html` | 2,829줄 (HTML + CSS 537줄 + 스크립트 약 1,980줄) | 314줄 (화면 뼈대만) |

옮긴 곳(코드 내용은 한 글자도 바꾸지 않고 그대로 이동):

| 새 파일 | 줄 수 | 내용 |
|---|---|---|
| `ui/app.css` | 537 | 공통 스타일 |
| `modules/rs232/uart-lab.js` | 867 | RS-232 UART 엔진·파형·송수신 패널 |
| `modules/ais/radar.js` | 1,047 | AIS Radar |
| `ui/shell.js` | 71 | 탭 전환, 첫 화면 준비 |
| `ui/main.mjs` | 신규 작성 | ES 모듈 시작점 (기존 인라인 모듈 2개를 합침) |

**원본 보존 시험 처리.** `tests/final-map-gcs.test.js`는 RS-232 엔진(`executeTransmissionInternal`)을 원본(`tests/reference/original-app.html`, 옛 `baseline_original_Untitled-2.html`)과 글자 단위로 비교합니다. 코드를 옮기면 `index.html`에서 찾지 못해 시험이 깨지므로, `tests/app-source.mjs`를 만들어 **`index.html` + 그것이 불러오는 스크립트·CSS를 불러오는 순서대로 이어 붙인 텍스트**를 시험이 읽게 했습니다. 엔진 본문은 들여쓰기까지 그대로 옮겼기 때문에 비교 결과는 전과 같습니다. 같은 이유로 `index.html`을 직접 읽던 시험 10개를 이 도우미로 바꿨습니다. 시험의 검사 내용(정규식·비교 대상)은 바꾸지 않았습니다.

### 9.2 초보자 관점에서 고친 것

| 문제 | 고친 내용 |
|---|---|
| 루트에 README가 옛 경로(`C:\Projects\...`)와 포트 8766을 안내 | 새 루트 `README.md`: 실행, 폴더 구조, 기능→파일 표, 시험 방법, 고칠 때 규칙, 데이터 출처 |
| 루트에 지난 보고서·로그·인수인계 파일 24개가 섞여 있음 | `docs/history/`로 이동(git mv, 삭제 없음). 루트에는 `README.md`, `START.cmd`, `START.ps1`, `index.html`, `server.mjs`, `package.json`과 폴더만 남음 |
| 원본 보존용 HTML이 루트에 있음 | `tests/reference/original-app.html` |
| 브라우저 시험이 `baseline/`(옛 스크린샷 더미 안)에 있음 | `tests/browser/` |
| npm 스크립트 14개, 대부분 옛 시험 기록용 | `start`, `test`, `test:arinc`, `test:mil`, `test:mission`, `test:browser`, `test:browser-csv` 7개 |
| 파일이 무엇을 하는지 첫 줄에 설명이 없는 실행 파일 44개 | 전부 한 줄 설명 주석 추가 |
| 아무도 쓰지 않는 export 4개 (`CAN_BIT_TIME_US`, `ERROR_TYPES`, `SOURCE_LABEL`, `EXAMPLE_ICD`) | 삭제 |
| **새로 받은 복사본(git clone)에서 `npm start`가 바로 죽음** — 100 MB가 넘어 git에 없는 ARINC 원본 CSV를 서버가 시작할 때 찾음 | 그 CSV가 없으면 로컬 ARINC API만 끄고 서버는 뜸. 화면은 원래부터 git에 있는 gzip 조각을 읽으므로 ARINC 실습은 그대로 동작(아래 9.3에서 확인) |
| 같은 이유로 새 복사본에서 시험 9개 실패 | 원본 CSV와 비교하는 시험만 이유를 적고 건너뜀(npm 8개, ARINC 3개). `field-pack-v3` 시험은 같은 행을 gzip 조각에서 읽게 바꿔 계속 돌아감. 이 PC처럼 CSV가 있으면 하나도 건너뛰지 않음 |

### 9.3 시험 (모두 실제 실행)

이 폴더:

| 시험 | 결과 |
|---|---|
| `npm test` | 464/464 |
| `npm run test:arinc` | 107/107 |
| `npm run test:mil` | 175/175 |
| `npm run test:mission` | 17/17 |
| 브라우저 `flow-full` 1280×720 · 1366×768 · 1920×1080 | 각 21/21, 콘솔 오류 0 |
| 브라우저 `flow-external` 1366×768 | 19/19, 콘솔 오류 0 |

README만 보고 따라 하기 (새로 clone한 복사본, 다른 폴더, 포트 8765):

| 단계 | 결과 |
|---|---|
| `npm start` (= `node server.mjs 8765`) | 처음엔 실패(위 9.2), 고친 뒤 HTTP 200 |
| `npm test` | 456 통과 · 8 건너뜀(원본 CSV 필요) · 실패 0 |
| `npm run test:arinc` / `test:mil` / `test:mission` | 104 통과 · 3 건너뜀 / 175 / 17 |
| `npm run test:browser` | 21/21, ARINC 재생 포함, 콘솔 오류 0 |
| `npm run test:browser-csv` | 19/19, 콘솔 오류 0 |

### 9.4 남은 결합 (지금 동작에 필요해서 이번에 끊지 않은 것)

- `index.html`의 버튼 39곳이 `onclick="함수이름()"`으로 RS-232·AIS 전역 함수를 부릅니다. 그래서 `uart-lab.js`, `radar.js`, `shell.js`는 ES 모듈이 아닌 일반 스크립트이고, 순서를 바꾸면 안 됩니다(README 5장에 적음).
- 일반 스크립트와 ES 모듈이 서로 부를 때 `window.ucp…` 이름 47개를 씁니다.
- `flight-gateway/index.js`(397줄)가 CAN·Data Hub·Flight GCS 연결을 한곳에서 합니다.
- CSV 공통 층이 `flight-gateway/data/` 아래에 있어 MIL 모듈이 그 폴더를 가져다 씁니다(방향은 맞지만 폴더 이름이 오해를 줌).

자세한 내용은 `docs/ARCHITECTURE.md` 5장. 브라우저 시험 결과 JSON은 `docs/verification-20261218/round3/`.

### 9.5 솔직한 판단: 초보자에게 넘겨도 되나

**"실행하고, 시험을 돌리고, 한 기능을 찾아 고쳐 보는" 프로토타입으로는 넘겨도 됩니다.**
- clone → `npm start` → `npm test`가 설치 없이 바로 됩니다(이번에 직접 확인했고, 그 과정에서 막히던 문제 하나를 고쳤습니다).
- README의 기능→파일 표와 각 파일 첫 줄 설명으로 고칠 곳을 찾을 수 있습니다.
- 무엇을 망가뜨렸는지는 `npm test`(약 460개)와 브라우저 시험이 알려 줍니다.

**아직 초보자에게 어려운 곳 (넘길 때 같이 알려 줄 것):**
- RS-232 엔진과 AIS Radar(`modules/rs232/uart-lab.js`, `modules/ais/radar.js`)는 옛 방식(전역 함수, 긴 함수)입니다. 원본 보존 대상이라 내용을 고치지 않았습니다. 읽기는 되지만 본보기로 따라 할 코드는 `modules/common/`, `modules/mil1553/`, `flight-gateway/can/` 쪽입니다.
- 줄을 줄여 쓴 코드(한 줄에 여러 문장)가 `flight-gateway/`와 `modules/arinc429/src/`에 많습니다. 동작에는 문제없지만 읽기 어렵습니다. 이걸 다 풀어 쓰는 건 수천 줄을 건드리는 일이라 이번에는 하지 않았습니다.
- `integration/`, `verification/`, `qa-artifacts/`는 지난 시험 증빙이라 양이 많습니다. README에 "앱은 쓰지 않음"이라고 적어 두었습니다.

## 10. 4차: 서버 없이 어디서나, 누구나 읽을 수 있는 이름 (2026-12-18)

질문: "배포하면 내가 서버를 켜지 않아도 다른 사람이 볼 수 있나? 업로드 안 되는 ARINC는 어떻게 하나? 우리만 아는 이름은 피하고, 로컬이 아닌 곳에서도 계속 돌아가게."
되돌림 지점: 태그 `pre-rename-20261218` (이름 바꾸기 직전).

### 10.1 서버 없이 동작하는가 — 예

GitHub Pages와 같은 조건을 만들었습니다: 새로 clone한 복사본을 Node 서버가 아닌 **파이썬 기본 정적 서버**(`python -m http.server`)로, **하위 경로**(`/UCP-IDE-WEB/`)에서 열었습니다. `/api`가 하나도 없는 환경입니다.

| 시험 | 결과 |
|---|---|
| 전체 흐름 21단계 (4개 실습 재생·진단·비트 칸·조용한 오류·3개 응용 화면) | 21/21, 콘솔 오류 0 |
| 외부 형식 CSV 19단계 | 19/19, 콘솔 오류 0 |
| ARINC 정적 재생 (조각 해시 확인, 5,000초로 이동 후 재생) | 오류 0 |
| ARINC 진단 기록 저장 (브라우저 IndexedDB) | PASS |
| 진단 연습 문제(CAN) | 브라우저 안에서 생성·채점 |
| 실시간 항공기 LIVE | "로컬 서버 전용 · 녹화 데모를 사용하세요" 안내 → 녹화 데모 8대 재생 |

코드 안에 `/`로 시작하는 절대 경로나 `localhost` 고정 주소는 앱 화면 코드에 없습니다(모두 `./` 상대 경로). 예외는 `modules/arinc429/index.html`과 `modules/arinc429/server.mjs`인데, 이 둘은 예전 단독 실행용 ARINC 화면이라 지금 앱은 쓰지 않습니다. 지우지는 않았습니다(삭제는 승인 후).

### 10.2 ARINC 큰 파일 — 이미 해결되어 있고, 복원 방법을 추가

- 원본 CSV 294 MB(308,599,762 바이트)는 GitHub 한 파일 제한(100 MB)을 넘어 git에 없습니다.
- 대신 `modules/arinc429/data/web/`에 gzip 조각 65개(하나 최대 0.68 MB, 합계 37.4 MB)가 git에 있고, `chunks.json`에 조각별 SHA-256이 적혀 있습니다.
- 브라우저는 `DecompressionStream`으로 조각을 풀고 SHA-256이 맞을 때만 씁니다. 지원: Chrome·Edge 80+, Firefox 113+, Safari 16.4+.
- 첫 로딩(메타 + 첫 512행): 로컬 0.18초, 10 Mbps 회선 흉내 1.19초. 전체 1,775,232행을 한 번에 받지 않고 재생 위치의 조각만 받습니다.
- 새로 추가: `modules/arinc429/scripts/rebuild-full-csv.mjs` — 조각을 이어 원본 CSV를 다시 만들고, 원본 SHA-256과 같을 때만 저장. 새 clone에서 실행해 보니 308,599,762 바이트, 해시 일치, 그 뒤 ARINC 시험 107/107(건너뜀 0).

### 10.3 이름 바꾸기

| 예전 | 지금 | 뜻 |
|---|---|---|
| `ucp…`, `ucp-…` | `app…`, `app-…` | 앱 전체 공용 |
| `fg-…` | `ui-…` | CAN·Data Hub·GCS 공용 화면 부품 |
| `fg-v2-…`, `fg-v8-…` | `can-…` | CAN 실습 화면 |
| `fg-b10-…` / `fg-b11-…` | `layout-…` / `modal-…` | 공통 배치 / 팝업 |
| `dh-…` | `datahub-…` | Data Hub |
| `dp-…` | `practice-…` | 진단 연습 |
| `g4-…` | `gcs-…` | Flight GCS |
| `m1553…` | `mil1553…` | MIL-STD-1553B |
| `ucp-v7-…`, `…hotfix…` | `app-…`, `…override…` | 버전·패치 이력 제거 |
| ARINC `v3-…` class | `policy-…` | 수신 정책 조절 |
| CSS 변수 `--v7-mono`, `--v7-stroke` | `--mono-font`, `--panel-stroke` | 쓰지 않던 `--lab-v74-*`, `--lab-v8-*` 등 9개는 삭제 |
| 시험 파일 `v10-…`, `b-…`, `…-v3` 30개 | 버전 없는 이름 | 예: `v12-csv-history-scope` → `csv-history-scope` |
| 주석 `V11:`, `v7.3 —`, `Developer A/B`, `B-owned` 등 약 30곳 | 무엇을 하는지 쓰는 문장 | |

- 총 625개 이름, 66개 파일. 전체 목록: `docs/RENAME_MAP_20261218.json`.
- 바꾸기 전에 충돌 검사(두 이름이 하나가 되거나 이미 있는 이름과 겹치는지)를 했고 충돌 0이었습니다.
- 바꾸지 않은 것: 브라우저 저장소 이름 `ucp-arinc429-evidence`(바꾸면 이미 저장된 ARINC 기록을 못 찾음), 원본 보존 파일 `tests/reference/original-app.html`, 지난 증빙 폴더(`integration/`, `verification/`, `docs/history/`), 외부 지도 서비스 주소(`satellite-v2` 등 업체 이름).
- 작업 중 실수 하나: 처음 실행한 스크립트가 `toLocaleString` 같은 자바스크립트 기본 이름까지 바꿔 시험 77개 파일이 깨졌습니다. 바로 되돌리고(커밋 전) 원인을 고친 뒤 다시 실행했습니다. 최종 결과에는 영향이 없습니다.

### 10.4 시험 (모두 실제 실행)

| 시험 | 결과 |
|---|---|
| `npm test` | 464/464 |
| ARINC / MIL / Mission | 107/107 · 175/175 · 17/17 |
| 브라우저 21단계, 로컬 서버 1280×720 · 1366×768 · 1920×1080 | 각 21/21, 콘솔 오류 0 |
| 정적 서버(서버 없음) 21단계 / 외부 CSV 19단계 / ARINC·LIVE 흐름 | 21/21 · 19/19 · ARINC 이동 후 97/97 수신 통과·오류 0 · LIVE 안내 + 녹화 데모, 콘솔 오류 0 |

### 10.5 남은 것 (솔직하게)

- **한 줄에 여러 문장을 몰아 쓴 코드**: `flight-gateway/`와 `modules/arinc429/src/`에 여러 문장이 붙은 줄 약 1,000줄, 200자 넘는 줄 542줄. 초보자가 "읽고 끄덕이기" 가장 어려운 부분입니다. 자동 정리 도구(Prettier)로 풀 수 있지만 (1) 외부 패키지를 내려받아야 하고 (2) 소스 글자를 직접 검사하는 시험 다수를 같이 고쳐야 해서, 승인을 받고 하겠습니다.
- **버튼 39곳의 `onclick="함수()"`**: RS-232·AIS 코드가 전역 함수라 파일 불러오는 순서에 의존합니다. README에 순서를 적어 두었습니다.
- **처음부터 똑같이 만드는 튜토리얼**: `docs/ARCHITECTURE.md` 3장에 만드는 순서가 있지만, 빈 폴더에서 한 단계씩 따라 하는 실습서(`docs/TUTORIAL.md`)는 아직 없습니다.
- 실제 GitHub Pages에 올려 본 것은 아닙니다(같은 조건을 로컬 정적 서버로 흉내). 배포는 승인 후.

## 11. 5차: 초보자가 읽고 똑같이 따라 만들 수 있게 (2026-12-18 ~ 19)

4차 보고서 10.5에 남겨 둔 네 가지를 승인("계속 해")을 받아 처리했습니다. 커밋 6개, 태그 `pre-format-20261218`(정리 직전 상태).

### 11.1 안 쓰는 예전 ARINC 단독 화면 삭제

- 삭제: `modules/arinc429/index.html`, `modules/arinc429/server.mjs`(예전 단독 실행용 화면·서버), 그리고 그 서버를 띄우던 `START.cmd`, `START.ps1`.
- 삭제 전 참조 확인: 앱(`index.html`, `ui/`, `server.mjs`)은 `workspace.html`만 씁니다. 두 파일을 읽던 시험 4개는 같은 내용을 `workspace.html`·`dataset.mjs`에서 확인하도록 바꿨습니다(중복이던 3개 항목만 빠져 ARINC 시험 107 → 104).
- `modules/arinc429/README.md`는 지금 폴더 구조를 설명하는 짧은 지도로 새로 썼습니다.

### 11.2 한 줄에 몰아 쓴 코드 풀어 쓰기 (Prettier)

- 도구: Prettier 3.10.3(`npx`로 그때만 내려받아 실행, `node_modules`에 남기지 않음). 설정은 `.prettierrc.json`(한 줄 100자, 작은따옴표).
- 대상 109개 파일: `flight-gateway/`, `modules/{arinc429,mil1553,common}/`, `modules/rs232/direct-input.mjs`, `charts/`, `mission-console/`, `ui/main.mjs`, `ui/glossary.js`. 결과 8,145줄 → 24,657줄(한 줄에 한 문장).
- 뺀 것: 원본 보존 대상 `modules/rs232/uart-lab.js`, `modules/ais/radar.js`(원본과 글자 비교하는 시험이 있음), 시험 파일, 스크립트.
- 다시 돌리기: `npm run format`.
- **시험을 맞춘 방법과 이유**: 시험 약 50곳이 "이 코드가 이 함수를 부르는가"를 소스 글자로 확인합니다. 정리 뒤 띄어쓰기·줄바꿈이 바뀌어 npm 43개, ARINC 8개, MIL 2개가 실패했습니다. 정규식 50개를 하나하나 고치는 대신 `tests/code-text.mjs`를 만들었습니다. 이 도우미는 문자열·템플릿·주석·정규식 안의 글자는 그대로 두고, 그 밖의 띄어쓰기·줄바꿈만 지운 뒤 비교합니다. 그래서 **시험이 확인하는 내용(무엇을 부르는가)은 그대로**이고 코드 모양만 무시합니다. 도우미 자체도 시험(`tests/code-text.test.mjs`, 5개)이 있습니다.
- 검색 글자를 직접 고친 곳은 5곳입니다. 4곳은 Prettier가 뜻이 같은 괄호를 지운 곳(`gcs-heading-observation` 2곳, `unified-datahub`, `ux-redesign`)이고, 1곳은 함수 앞 줄바꿈까지 찾던 곳(`field-fault-ui`)입니다. 도우미는 `import … from './x.js'`의 `from` 뒤 한 칸을 원래 코드처럼 남깁니다(`word-input-ui` 시험이 그 모양을 찾음).
- 정리 뒤에도 200자가 넘는 줄이 147줄 남았습니다. 대부분 화면 문구 문자열·HTML 템플릿이라 Prettier가 자르지 않습니다(자르면 화면 글자가 바뀜).

### 11.3 버튼 39곳의 `onclick` → 한곳에서 연결

- `index.html`의 `onclick="…"`·`onchange="…"`·`oninput="…"` 39개를 모두 없앴습니다.
- 대신 `ui/shell.js`의 `SCREEN_CONTROLS` 표 38줄이 `[요소 id, 이벤트, 실행할 함수]`로 연결합니다. 페이지를 다 읽은 뒤(DOMContentLoaded) 연결하므로 스크립트 태그 순서에 기대지 않습니다.
- id가 없던 버튼 5개에 id를 붙였습니다(`btnClearResults`, `btnTransmit`, `btnStreamReset`, `btnFitAisBounds`, `rs232OpenDataHub`).
- 하네스 패널(케이블 그림)은 원래도 `shared-harness.js`가 `onclick`을 지우고 자기 클릭 처리를 붙였으므로 표에 넣지 않았습니다(중복 동작 방지).
- 요청 메모에는 "RS-232 보존 시험을 동작 동등 시험으로 바꾸라"는 항목이 있었습니다. 하지만 RS-232 엔진(`executeTransmissionInternal`) 본문은 바꿀 필요가 없었습니다. 그래서 **보존 시험은 그대로 두었습니다**. 원본과 글자 단위로 같다는 더 강한 보장이 유지됩니다.
- 새 시험 `tests/screen-controls.test.mjs`: `index.html`에 인라인 이벤트가 0개인지, 표의 id 38개가 화면에 하나씩 있는지 확인합니다.
- 브라우저에서 표의 버튼을 실제로 눌러 확인했습니다. 탭 8개 전환, RS-232 수신 패리티 변경 시 프레임 배지 10비트→11비트, 입력 방식 전환, AIS 지도 투영·재생·검색 모두 동작했고 콘솔 오류는 0개였습니다.

### 11.4 `docs/TUTORIAL.md`: 빈 폴더에서 다시 쌓기

- 6단계: 0 package.json → 1 공통 부품(비트 칸·조용한 오류) → 2 가상 CAN 버스 → 3 CSV 자동 인식 → 4 ARINC 429·MIL-STD-1553B → 5 화면과 시각화.
- 단계마다 가져올 파일, 먼저 읽을 코드, 직접 해 보는 명령 한 줄, 확인 명령과 기대 숫자가 있습니다.
- **실제로 따라 했습니다.** 저장소를 새로 clone한 깨끗한 사본(GitHub에서 받은 것과 같은 상태)을 원본으로 삼았습니다. 그리고 문서의 PowerShell 블록만 순서대로 뽑아 빈 폴더에서 실행했습니다.

| 단계 | 결과 |
|---|---|
| 1 공통 부품 | 실험 `sent: 67`(0xC3→0x43), 시험 5/5 |
| 2 CAN 버스 | 실험 `true false CRC_ERROR CRC`, 시험 8/8 |
| 3 CSV 인식 | 내가 만든 CSV → `CAN high`, 표준 열로 변환, 시험 7/7 |
| 4 ARINC·MIL | 276 통과, 3 건너뜀(원본 294 MB CSV 필요), 실패 0 |
| 5 전체 | `npm test` 459 통과, 8 건너뜀, 실패 0 / 다 쌓은 폴더를 서버로 열어 브라우저 21단계 21/21, 콘솔 오류 0 |

- 따라 하다 찾은 문제 2개는 고쳤습니다.
  1. PowerShell `Copy-Item -Recurse`는 대상 폴더가 이미 있으면 그 안에 폴더를 한 겹 더 만듭니다(`modules/arinc429/arinc429`). 문서의 `Copy-Part`가 폴더면 내용물을 복사하도록 고쳤습니다.
  2. `npm test`가 `integration/evidence` 폴더가 없으면 기록 파일을 못 써서 멈췄습니다. `integration/run-tests.mjs`가 폴더를 만들도록 한 줄 고쳤습니다.
- 처음에는 작업 폴더(294 MB ARINC CSV가 있는)를 원본으로 써서 건너뜀이 0으로 나왔습니다. 독자가 실제로 보게 될 숫자를 적으려고 깨끗한 사본으로 다시 했습니다.

### 11.5 문서

- `README.md` 5장: 버튼 연결표, `npm run format`, `tests/code-text.mjs` 설명, TUTORIAL 안내. 시험 수 467.
- `docs/ARCHITECTURE.md`: 3장에 TUTORIAL 연결, 5장 "남은 결합"을 지금 상태로 고침.
- `docs/CODE_FEATURE_MAP.md`: 정리로 바뀐 줄 번호 54곳 다시 계산, 버튼 연결표 줄 추가.

### 11.6 시험 (모두 실제 실행, 2026-12-19)

| 시험 | 결과 |
|---|---|
| `npm test` | 467/467 (새 시험: `code-text` 5, `screen-controls` 2) |
| ARINC / MIL / Mission | 104/104 · 175/175 · 17/17 |
| 브라우저 21단계, 로컬 서버 1280×720 · 1366×768 · 1920×1080 | 각 21/21, 콘솔 오류 0 |
| 외부 형식 CSV 19단계, 로컬 서버 | 19/19, 콘솔 오류 0 |
| 정적 서버(서버 없음, GitHub Pages 조건) 21단계 / 외부 CSV 19단계 | 21/21 · 19/19, 콘솔 오류 0 |
| 정적 서버 ARINC 흐름 / 기록 보관 / LIVE | 이동 후 97/97 수신 통과·오류 0 · 보관·중복·충돌 처리 PASS · LIVE 안내 + 녹화 데모, 콘솔 오류 0 |
| TUTORIAL 따라 하기(깨끗한 사본) | 11.4 표 |

### 11.7 남은 것

- RS-232·AIS 코드(`uart-lab.js`, `radar.js`)는 원본 보존 대상이라 정리하지 않았고 함수도 전역입니다. 이 두 파일을 정리하려면 원본 보존 시험을 "동작이 같은가" 시험으로 바꾸는 결정이 먼저 필요합니다.
- 실제 GitHub Pages 배포는 아직입니다(로컬 정적 서버로 같은 조건 확인). 배포는 승인 후 합니다.

## 12. 6차: RS-232 실습과 AIS Radar 정리 (2026-12-19)

5차에서 원본 보존 대상이라 남겨 둔 `modules/rs232/uart-lab.js`와 `modules/ais/radar.js`를 정리했습니다(승인: "좋아 그것도 진행해"). 되돌리기용 태그: `pre-legacy-format-20261219`.

### 12.1 무엇이 바뀌고 무엇이 그대로인가

- **화면에서 보이는 동작과 문구는 그대로**입니다. RS-232 전송 결과, 파형, 터미널 기록, AIS 재생·지도 표시 모두 같습니다.
- **바뀐 것은 이 두 파일을 지키는 시험의 방식**입니다. 예전에는 "코드 글자가 원본 페이지와 같은가"를 봤고, 이제는 "정리 전과 똑같이 동작하는가"를 봅니다.
  - 참고: 이 시험은 CSV 자동 인식과는 관계가 없습니다. CSV 인식(`flight-gateway/data/csv-adapter.js`)은 5차까지와 같은 시험이 그대로 지킵니다. 이 시험이 지키는 것은 RS-232 UART 엔진, AIS Radar 재생·지도 코드, 그리고 AIS CSV 읽기 함수(`parseUniversalCsv`)입니다.

### 12.2 "동작이 같은가" 시험을 먼저 만들었습니다

1. `tests/rs232-ais-behaviour.mjs` (동작 기록기)
   - 두 파일과 `ui/shell.js`를 브라우저와 같은 순서로 Node에 불러 가짜 화면 위에서 돌립니다.
   - 코드가 화면에 한 모든 일(함수 호출, 값 쓰기)과 돌려준 값을 순서대로 기록합니다.
   - 시간과 난수는 고정했습니다. 두 번 돌려 지문(SHA-256)이 같은지 확인했습니다.
2. 상황 9가지
   - RS-232: 바이트 6개 × 설정 11가지, 파형 애니메이션, 직접 입력 12종 × 조용한 오류 3종 × 패리티 2종, 버튼·도우미 함수
   - AIS: CSV 읽기 5종, 데모·덴마크 CSV 재생과 조작(재생·속도·이동·선택·검색·숨기기·항적·이름), 경계값 행(MMSI 자리수, 위도 84.9/85/85.1, 경도 180/180.1, 0/0, 적도·본초 자오선, 시간 오류), 지도 조작(투영 3종, 위성, 지형, 대체 지도)
3. 정리 전 코드로 기록을 만들어 `tests/reference/rs232-ais-golden.json`(8 KB)에 저장하고 먼저 커밋했습니다(e199356). 기록이 정리 전 코드에서 나왔다는 것을 커밋 순서로 확인할 수 있습니다.
4. **시험이 실제로 잡아내는지 확인**: 코드를 일부러 한 줄씩 바꿔 봤습니다.

| 일부러 바꾼 것 | 결과 |
|---|---|
| 파형 애니메이션 600 ms → 601 ms | 3개 실패 |
| AIS 위도 한계 85 → 84 | 처음엔 통과(그 사이 값이 시험 데이터에 없었음) → 경계값 행을 더한 뒤 1개 실패 |
| AIS (0,0) 검사 → 위도 0만 검사 | 적도 행을 더한 뒤 1개 실패 |
| 홀수 패리티 계산 오류 | 2개 실패 |

   - 처음 빠졌던 두 경우처럼 시험 데이터에 없는 값은 잡지 못합니다. 그래서 경계값 행을 더했습니다.

### 12.3 예전 글자 비교 시험을 바꾼 내용

- `tests/final-map-gcs.test.js`의 글자 비교 시험("원본과 같은 글자, 허용된 추가 몇 줄 제외")을 지우고 세 가지로 바꿨습니다.
  1. UART 엔진: 원본 페이지의 함수와 지금 함수를 같은 입력 50가지(바이트 5 × 설정 10)로 돌려 결과·파형·진단을 비교합니다. 이 시험은 원래 있었고, 지금 함수를 꺼내는 방법만 바꿨습니다.
  2. `parseUniversalCsv`: 원본 페이지의 함수와 CSV 6종에서 같은 결과를 내는지 비교합니다(새 시험).
  3. 나머지 전체: 12.2의 동작 기록 시험이 맡습니다.
- 원본 → 정리 전 → 정리 후로 이어서 보장됩니다. 정리 전 코드는 글자 비교 시험을 통과한 상태였고, 정리 후 코드는 정리 전 기록과 같기 때문입니다.
- 들여쓰기(공백 4칸)로 함수를 찾아 꺼내던 시험 파일 4개(`final-map-gcs`, `final-ais-loading`, `ship-3d-mode`, `map-loading-display`)도 고쳤습니다. 바뀐 변수 이름을 글자로 찾던 곳 2곳(`csv-history-scope`), 작은따옴표로 바뀐 곳 1곳(`ui-regression`)도 맞췄습니다. 이제 `functionSource(이름)`(`tests/app-source.mjs`)로 불러온 스크립트에서 함수를 그대로 꺼내므로, 코드 모양과 상관없습니다.

### 12.4 정리한 내용

- Prettier로 풀어 쓰기: 1,914줄 → 2,336줄. 이 두 파일은 원래도 한 줄에 한 문장인 곳이 많아 늘어난 양이 적습니다. `npm run format` 대상에 넣었습니다.
- 지역 변수 이름: `T_tx`→`txBitSeconds`, `T_rx`→`rxBitSeconds`, `expectedP`→`expectedParityBit`, `hasHwFault`→`hasReceiverError`, `c`→`canvas`, `W/H`→`width/height`, `dpr`→`pixelRatio`, `term`→`terminal`, `val`→`text`, `frac`→`progress`, `notRx`→`notAccepted`, `q`→`query` 등.
  - 전역 함수 이름은 그대로입니다. 버튼 연결표와 다른 화면 코드가 이름으로 부르기 때문입니다.
- 한국어 설명
  - 파일 머리말: 무엇을 하는지, 왜 전역인지, 어떤 시험이 지키는지
  - 구역 제목: RS-232 3개, AIS 4개
  - UART 엔진 단계 ①~⑤: 송신 비트열 → 선로 파형 → 수신기가 비트 한가운데에서 읽기 → FE/PE 검사(통과하면 값이 틀려도 받아들여 "조용한 오류"가 생김) → 기록·파형
- 군더더기 1곳: 스톱 비트를 읽는 `if/else`(두 갈래가 같은 값을 넣던 곳)를 한 줄로 줄였습니다.
- 함수 나누기는 하지 않았습니다. 엔진 함수(약 300줄)는 원본 페이지와 비교하는 시험이 이 함수와 `computeParity`만 떼어 돌리기 때문에, 나누면 그 비교가 약해집니다. 대신 단계 주석 ①~⑤로 읽는 순서를 잡았습니다.
- 작업 중 실수 1번: 처음 쓴 이름 바꾸기 스크립트가 템플릿 문자열을 잘못 처리해 코드를 깨뜨렸습니다. 동작 기록 시험이 바로 9개 실패로 잡았고, 커밋 전에 되돌린 뒤 방법을 바꿔 다시 했습니다.

### 12.5 시험 (모두 실제 실행, 2026-12-19)

| 시험 | 결과 |
|---|---|
| `npm test` | 477/477 (새 시험: 동작 기록 10개 = 상황 9 + 기록 누락 검사 1, CSV 읽기 원본 비교 1) |
| ARINC / MIL / Mission | 104/104 · 175/175 · 17/17 |
| 깨끗한 사본(GitHub과 같은 상태)에서 `npm test` | 469 통과, 8 건너뜀(ARINC 원본 CSV 필요), 실패 0 — TUTORIAL 5단계 숫자 갱신 |
| 브라우저 21단계, 로컬 서버 1280×720 · 1366×768 · 1920×1080 | 각 21/21, 콘솔 오류 0 |
| 외부 형식 CSV 19단계, 로컬 서버 | 19/19, 콘솔 오류 0 |
| 정적 서버(서버 없음, GitHub Pages 조건) 21단계 / 외부 CSV 19단계 | 21/21 · 19/19, 콘솔 오류 0 |
| 정적 서버 ARINC 흐름 / 기록 보관 / LIVE | 이동 후 97/97 수신 통과·오류 0 · PASS · 녹화 데모, 콘솔 오류 0 |

### 12.6 남은 것

- `uart-lab.js`·`radar.js`의 함수는 여전히 전역입니다(ES 모듈로 바꾸려면 이름으로 부르는 `window.app…` 31개를 함께 바꿔야 함).
- 배포(GitHub에 올리기, Pages 켜기)는 아직입니다. 승인 후 합니다.
