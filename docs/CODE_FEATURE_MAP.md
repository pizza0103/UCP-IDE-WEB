# 기능별 코드 지도 (CODE_FEATURE_MAP)

기준: 2026-12-19 6차 작업(RS-232·AIS Radar까지 풀어 씀) 후, 폴더 `UCP-IDE-WEB`. 줄 번호는 이 시점 기준이며 코드가 바뀌면 달라질 수 있습니다.
기능을 나눈 원칙과 다시 만드는 순서는 [ARCHITECTURE.md](ARCHITECTURE.md)에 있습니다.
브라우저가 실제로 불러오는 파일(런타임)은 2차 기준 116개, 약 1.2 MB였고(외부 라이브러리 MapLibre 제외), 3차에서 `index.html` 안에 있던 코드가 5개 파일(`ui/app.css`, `ui/shell.js`, `ui/main.mjs`, `modules/rs232/uart-lab.js`, `modules/ais/radar.js`)로 나왔습니다.
`integration/`, `verification/` 폴더의 시험 도구·자료는 화면에서 쓰지 않습니다(예외: ARINC 화면의 "검출 범위" 링크가 여는 `integration/receiver-v3/coverage.*`). 공개 저장소에는 시험에 필요한 것만 올렸고, 옛 증빙 폴더는 원래 작업 사본에만 있습니다.

## 0. 공통 뼈대

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| 상단 탭 전환 (Data Hub·4개 실습·3개 응용) | `ui/shell.js:13` | `switchMainTab` |
| **버튼·입력칸 → 함수 연결표 (탭, RS-232 설정·전송, AIS 지도 조작 등 38개)** | `ui/shell.js:54` | `SCREEN_CONTROLS`, `connectScreenControls` |
| 하네스(케이블) 연결 상태, 통신별 연결 | `flight-gateway/ui/shared-harness.js:4` | `initSharedHarness`, `initWorkspaceRouting` |
| 하네스 미연결 시 통신 동작 막기 | `flight-gateway/ui/harness-gate.mjs`, `harness-gate-core.mjs` | 이전 이름 `app-integration-hotfix-v1`, `app-integration-core-v1` |
| **2진수 비트 칸 (클릭 0→1→P, P=미사용·0 전송)** — 4개 실습 공용 | `modules/common/bit-cells.mjs` | `mountBitCells`, `bitsValue`, `valueBits`, `cleanBits` |
| **조용한 오류 규칙** (수신기 검사는 통과하지만 값이 틀림) — 4개 실습 공용 | `modules/common/silent-fault.mjs` | `rs232Silent`, `canSilent`, `arincSilent`, `silentVerdict`, `canSilentNote` |
| 앱 시작·각 화면 연결 | `flight-gateway/index.js` | 모듈 import, 탭별 mount |
| 로컬 서버 (개발용, Pages에서는 미사용) | `server.mjs` | 정적 파일 + ARINC API |

## 1. RS-232 통신 실습

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| 직접 입력 해석 (1바이트·바이트 목록·ASCII 문자열), 조용한 오류 연결 | `modules/rs232/uart-lab.js:366` | `executeTransmission` |
| 숫자 해석 (0b01000011, 0x43, 67, 'C'; P는 0) | `modules/rs232/uart-lab.js:344` | `parseInputDataStrict` |
| UART 프레임 생성(Start·Data·Parity·Stop), 송수신 설정 불일치 검사, 파형 (동작 고정 시험 대상, 단계 ①~⑤ 설명 주석) | `modules/rs232/uart-lab.js:409` | `executeTransmissionInternal` |
| 패리티 계산 (짝수·홀수) | `modules/rs232/uart-lab.js:357` | `computeParity` |
| **DATA 비트 칸 (D7→D0, Data Bits보다 위 자리는 P 고정)** | `modules/rs232/direct-input.mjs` | `initRs232DirectInput` |
| **조용한 오류 선택 (MSB 손실 0xC3→0x43 / 2비트 반전) 과 SILENT ERROR 기록** | `modules/rs232/direct-input.mjs`, `modules/common/silent-fault.mjs:5` | `reportSilent`, `rs232Silent` |
| CSV 재생 화면(목록·진행·속도) | `flight-gateway/ui/csv-workspace.js:104` | `paintCsvWorkspace`, `historyWindow`, `inspectPast` |
| CSV 행 검사 (NMEA 체크섬·형식·순번·rx_status) | `flight-gateway/ui/csv-diagnostics.js:53` | `scanUARTRow` |
| 재생 세션 (순차 검사·검출 누적) | `flight-gateway/ui/csv-diagnostics.js:408` | `createCsvReplaySession` |
| 비트 단위 근거·NAK 재요청 복구 표시 | `flight-gateway/ui/record-inspector.js:260,266,283` | `rs232RecoveryFor`, `recoveryPanel`, `uartInspector` |
| UART 재요청 복구 모의 | `flight-gateway/core/uart-recovery.js` | 재요청·재수신 |

## 2. CAN 통신 실습

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| 2진수 프레임 편집기 (ID·DLC·데이터, 클릭 0→1→P, 모두 P인 끝 바이트는 DLC에서 제외) | `flight-gateway/ui/can-binary-editor.js:12,31` | `parseBinaryCanDraft`, `mountCanBinaryEditor` |
| **조용한 오류 (CRC 계산 전 DATA 손상 → CRC·ACK 정상)** | `flight-gateway/index.js:233`, `modules/common/silent-fault.mjs` | `manualSend` → `canSilent`, `canSilentNote` |
| 직접 입력 검증 | `flight-gateway/ui/can-lab.js:73` | `validateManualInput` |
| 가상 CAN 버스 (중재·비트 스터핑·CRC·ACK·오류 카운터) | `flight-gateway/can/bus.js`, `frame.js` | 버스·프레임 모델 |
| 수신측 관측 | `flight-gateway/can/observed-rx.js` | 수신 결과 |
| 수동 송신·학습 시나리오 | `flight-gateway/index.js:212,233,332` | `manualBus`, `manualSend`, `runCanLesson` |
| CAN 화면(파형·노드 상태) | `flight-gateway/ui/can-workspace.js:163` | `renderCanWorkspace`, `waveSvg` |
| 직접 실습 배치 (1. 프레임 만들기 · 오른쪽 아래 오류 주입·시나리오) | `flight-gateway/ui/can-lab.js:94,98`, `diagnostic-center.css` | `txMarkup`, `faultMarkup` |
| 검증용 패널 (Trace·Golden·Flight 세션 오류 설정)은 주소 끝 `?dev=1`일 때만 표시 | `ui/shell.js:4`, `diagnostic-center.css` (`.dev-only`) | `dev-mode` 클래스 |
| CSV 행 검사 (ID 범위·11/29비트·DLC·카운터·체크섬·주기) | `flight-gateway/ui/csv-diagnostics.js:103` | `scanCANRow` |
| 비행 DBC 해석 | `flight-gateway/gateway/dbc-codec.js` | DBC 인코드/디코드 |
| 비행 CAN CSV → 수신 프레임 | `flight-gateway/core/can-csv-receiver.js:10,19` | `canCsvRows`, `checkCanFrame` |

## 3. ARINC 429 통신 실습 (FMS 화면 제외)

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| 32비트 워드 직접 입력·필드 조립·해석 | `modules/arinc429/src/word-input.mjs:17,33,46` | `parseBinaryWord`, `composeFieldWord`, `decodeTeachingWord` |
| **필드별 비트 칸 (Parity·SSM·DATA·SDI·Label, bit32→1 순서)** | `modules/arinc429/src/training.mjs:948` | `BIT_FIELDS`, `syncBitCells` |
| **조용한 오류 버튼 (DATA 비트 11·12 반전, 홀수 패리티 통과)** | `modules/arinc429/src/training.mjs:408`, `workspace.html` `#arincSilentFault` | `runTargetFault([11,12])` |
| 워드 해석 (Label 비트 역순·SDI·SSM·패리티) | `modules/arinc429/src/nasa429.mjs:14` | `decode429` |
| 원본 행 검증 | `modules/arinc429/src/nasa429.mjs:97` | `verifyNasaRow` |
| 수신기 규칙 (패리티·Label·SSM·범위·변화율·주기) | `modules/arinc429/src/receiver-pipeline.mjs:85` | `receive`, `RULES` |
| 재생·검출·진단 목록 | `modules/arinc429/src/app.mjs:247,589,934` | `processRow`, `renderDiagnostics`, `init` |
| 데이터 소스 (NASA 정적 청크 / 로컬 CSV) | `modules/arinc429/src/static-dataset.mjs:86,116` | `useLocalDataset`, `arincGet` |
| 로컬 CSV 바꿀 때 진단 기록 보관 후 비우기 | `modules/arinc429/src/app.mjs:976,985` | `clearSessionLog`, `reloadDataset` |
| 진단 이벤트·CSV 내보내기 | `modules/arinc429/src/diagnostics.mjs` | `toDiagnosticEvent`, `diagnosticCsv` |
| 가상 오류 주입 시나리오 | `modules/arinc429/src/field-faults.mjs`, `scenario-pack.mjs` | 오류 주입 |

## 4. MIL-STD-1553B 통신 실습

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| Command/Status 워드 인코드·디코드, 홀수 패리티 | `modules/mil1553/core.mjs:22,28,38,66,72` | `encodeCommand`, `decodeCommand`, `encodeStatus`, `decodeStatus`, `oddParityBit` |
| 직접 실습 화면 (RT·SA·WC·데이터 입력, 파형) | `modules/mil1553/ui.mjs:217` | `initMil1553UI`, `parseWords`(2진수 0b…·16자리 0/1/P·HEX), `addWaveform` |
| **RT·SA·DATA 워드별 비트 칸** | `modules/mil1553/ui.mjs:693` | `mountBitCells` 연결 |
| **조용한 오류 (DATA 1비트 변경 + 패리티 재계산 → 수신 승인, 보내려던 값과 받은 값 2진 비교)** | `modules/mil1553/core.mjs:309`, `ui.mjs:590` | `injectFault('DATA_VALID_PARITY')`, `silentDiff` |
| 모드 코드 실습 | `modules/mil1553/mode-lab.mjs` | 모드 코드 |
| 가상 장치 규칙(RT5/SA1이 0x55AA를 받으면 동작) | `modules/mil1553/view.html`, `ui.mjs` | 데모 규칙. 다른 값·다른 RT도 송수신은 정상 동작 |
| CSV 읽기 (ISOT 열) | `modules/mil1553/dataset-core.mjs:18` | `parseCsv` (Data Hub의 `parseCSV` 재사용) |
| 메시지 해석·명령 워드 재구성 | `modules/mil1553/dataset-core.mjs:75` | `analyzeRecord` |
| Status 워드 플래그 진단 | `modules/mil1553/status-diagnostics.mjs:81` | `analyzeStatusWord` |
| CSV 행 검사 (길이·Message Error·Busy 등) | `flight-gateway/ui/csv-diagnostics.js:184` | `scanMILRow` |
| CSV 재생 화면·근거 표시 | `modules/mil1553/dataset-ui.mjs:8`, `replay-view.mjs:87` | `mount1553DatasetViewer`, `paintReplayEvidence` |
| 재시도 복구 모의 | `modules/mil1553/recovery.mjs` | 재시도 |

## 5. CSV 삽입·인식 (자동)

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| 파일 읽기 (인코딩·구분자 자동, SHA-256) | `flight-gateway/data/data-hub.js:45,134,154` | `parseCSV`, `fileSha256`, `inspectCSVFile` |
| 통신별 표준 열과 동의어 정의 | `flight-gateway/data/csv-adapter.js:75` | `SCHEMAS` |
| 이름이 맞지 않을 때 값만으로 판단하는 엄격 규칙 (날씨 같은 일반 표 배제) | `flight-gateway/data/csv-adapter.js:62` | `STRICT`, `nameFits` |
| 4개 통신 중 어떤 형식인지 판정 | `flight-gateway/data/csv-adapter.js:451` | `detectCsvProtocol` |
| 열 자동 짝짓기: ① 정확한 이름 → ② 바이트·워드 열 묶음 → ③ 단위·번호 붙은 이름 ("ID (hex)", "Command Word 1") → ④ 값 형태 | `flight-gateway/data/csv-adapter.js:321` | `guessMapping` |
| 표준 열 CSV로 변환 (시간 단위·바이트 열 합치기·ARINC 워드 조립·1553 명령 워드 해석) | `flight-gateway/data/csv-adapter.js:692` (`canRow:511`, `arincRow:545`, `milRow:597`) | `adaptCsv` |
| candump 텍스트 로그 변환 | `flight-gateway/data/csv-adapter.js:278` | `candumpToCsv` |
| 열 매핑 화면 (자동 인식이 실패할 때만 열림, 평소엔 접힌 고급 메뉴) | `flight-gateway/ui/data-hub.js:489` | `renderMappingForm` |
| 인식 결과를 각 실습으로 보내기 | `flight-gateway/ui/data-hub.js:104-107,469` | `datahub-route-*` 버튼, `stageProtocol` |
| 진단기 입구에서 표준 CSV로 변환 | `flight-gateway/ui/csv-diagnostics.js:259` | `canonicalText` |

## 6. 인식 후 정보 시각화

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| 미리보기 표·숫자 열 차트 | `flight-gateway/ui/data-hub-chart.js:10,16` | `numericColumns`, `buildNumericChart` |
| 통신별 차트 | `charts/datahub-charts.js:14`, `charts/chart-renderer.js` | `initProtocolCharts` |
| 진단 센터 (검출 목록·탭·내보내기) | `flight-gateway/ui/diagnostic-center.js:72` | `initDiagnosticCenter` |
| 오류 근거 (비트 비교) | `flight-gateway/ui/record-inspector.js:101,239` | `faultProof`, `faultEvidence` |

## 7. 응용 시뮬레이터

| 기능 | 파일:위치 | 함수·내용 |
|---|---|---|
| Flight GCS: CAN 실습 CSV를 비행 계기로 | `flight-gateway/index.js:149,163,167,173` | `startCanCsvGcs`, `labCanCsv`, `adoptLabCanCsv`, `noFlightCsvReason` |
| Flight GCS: PFD·계기 | `flight-gateway/ui/flight-gcs.js:112,219` | `pfd`, `flightGcsFrame` |
| Flight GCS: 지도·항적 | `flight-gateway/ui/flight-map.js:114` | `projectReceivedTrack` |
| AIS Radar: RS-232 실습 CSV의 $AIS 문장 | `flight-gateway/index.js:181`, `modules/ais/radar.js:896` | `aisFromRs232Lab`, `renderAisState` |
| Mission Console: MIL 실습 CSV 재생 | `mission-console/console.mjs`, `core.mjs:143` | `parseIsot`, `scanEducationalAt` |
| Mission Console: 고장 감시 정책 | `mission-console/fdir-policy.mjs:11` | `createSafetyTracker` |

## 8. 시험

| 대상 | 파일 |
|---|---|
| 전체 단위 시험 (`npm test`) | `integration/run-tests.mjs` → `flight-gateway/tests/`, `tests/`, `modules/arinc429/tests/` |
| CSV 인식 (실제 장비 형식 머리글 포함) | `flight-gateway/tests/csv-adapter.test.js` |
| 비트 칸·조용한 오류 규칙 | `tests/bit-cells-silent.test.mjs` |
| MIL / Mission | `modules/mil1553/tests/*.test.mjs`, `mission-console/tests/*.mjs` |
| 브라우저 흐름 (프로젝트 CSV + 4개 실습 비트 칸·조용한 오류 클릭) | `tests/browser/flow-full.mjs` |
| 브라우저 흐름 (외부 형식 CSV) | `tests/browser/flow-external.mjs` |
| 외부 형식 시험 CSV와 생성기 | `diagnostic-fixtures/external/` (`make-external.mjs`) |
