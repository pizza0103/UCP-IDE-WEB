# 구조와 다시 만드는 순서 (ARCHITECTURE)

이 문서는 두 가지를 위해 씁니다.

1. 한 기능을 고칠 때 다른 기능이 망가지지 않게, 기능마다 어느 파일이 책임지는지 정합니다.
2. 다른 사람이 이 코드를 보고 같은 시스템을 처음부터 만들 수 있게, 만드는 순서와 각 단계의 확인 방법을 적습니다.

함수와 줄 번호까지 찾으려면 [CODE_FEATURE_MAP.md](CODE_FEATURE_MAP.md)를 보세요.

## 1. 층(layer)과 의존 방향

```
① 공용 규칙          modules/common/            비트 칸(0→1→P), 조용한 오류 규칙
                     flight-gateway/data/       CSV 읽기(parseCSV), 열 자동 인식(csv-adapter)
        ↑ (아래 층만 위 층을 가져다 씀)
② 통신 실습 4개      modules/rs232/                    RS-232 (UART 엔진은 동작 고정 시험 대상)
                     flight-gateway/can, ui/can-*      CAN 가상 버스
                     modules/arinc429/                 ARINC 429 (shadow DOM 앱)
                     modules/mil1553/                  MIL-STD-1553B (shadow DOM 앱)
        ↑
③ Data Hub·진단      flight-gateway/ui/data-hub.js, csv-diagnostics.js, diagnostic-center.js
        ↑
④ 응용 시뮬레이터    Flight GCS (flight-gateway/ui/flight-gcs.js), AIS Radar (modules/ais/radar.js),
                     Mission Console (mission-console/, iframe)
```

규칙은 하나입니다. **화살표 반대 방향으로 가져다 쓰지 않습니다.**
예를 들어 `modules/common/`은 어떤 실습 화면도 import 하지 않고, CAN 실습은 MIL 실습을 import 하지 않습니다.
그래서 공용 규칙을 바꾸면 공용 시험만 다시 확인하면 되고, 한 실습을 바꿔도 다른 실습 파일은 그대로입니다.

## 2. 기능별 책임 파일

| 기능 | 책임 파일 | 이 파일만 바꿔도 되는 일 |
|---|---|---|
| 비트 칸 입력 (4개 실습 공용) | `modules/common/bit-cells.mjs` | 칸 모양, 0→1→P 순환, P 처리 |
| 조용한 오류 규칙 (4개 실습 공용) | `modules/common/silent-fault.mjs` | 어떤 비트를 바꿀지, 결과 문구 |
| RS-232 직접 입력 화면 | `modules/rs232/direct-input.mjs` | 비트 칸 배치, 조용한 오류 선택지 |
| RS-232 UART 프레임 엔진 | `modules/rs232/uart-lab.js` `executeTransmissionInternal` | 동작을 바꾸지 않음 (`tests/rs232-ais-behaviour.test.mjs`·`tests/final-map-gcs.test.js`가 지킴) |
| CAN 2진 편집기 | `flight-gateway/ui/can-binary-editor.js` | ID·DATA 비트 입력 |
| CAN 가상 버스 | `flight-gateway/can/bus.js`, `frame.js` | 중재, 스터핑, CRC, ACK, 오류 카운터 |
| ARINC 429 직접 실습 | `modules/arinc429/src/training.mjs`, `word-input.mjs` | 필드 입력, 오류 주입 |
| ARINC 429 수신 규칙 | `modules/arinc429/src/receiver-pipeline.mjs` | 패리티·SSM·범위 검사 |
| MIL-STD-1553B 직접 실습 | `modules/mil1553/ui.mjs`, `core.mjs` | 워드 인코드, 오류 주입, 화면 |
| CSV 열 자동 인식 | `flight-gateway/data/csv-adapter.js` | 동의어, 값 규칙, 표준 열 변환 |
| CSV 오류 검출 (RS-232·CAN·MIL) | `flight-gateway/ui/csv-diagnostics.js` | 행 검사 규칙 |
| Data Hub 화면 | `flight-gateway/ui/data-hub.js` | 업로드, 미리보기, 실습으로 보내기 |
| 하네스 연결 막기 | `flight-gateway/ui/harness-gate.mjs` | 연결 전 동작 차단 |

## 3. 같은 시스템을 처음부터 만드는 순서

> 빈 폴더에서 실제로 따라 하는 명령과 기대 결과는 [TUTORIAL.md](TUTORIAL.md)에 있습니다. 아래는 각 층이 하는 일의 요약입니다.

각 단계는 앞 단계만 있으면 만들 수 있고, 끝에 적은 시험이 통과하면 다음 단계로 갑니다.

1. **CSV 읽기.** `flight-gateway/data/data-hub.js`의 `parseCSV`: 인코딩(UTF-8/CP949)과 구분자(`,` `;` 탭)를 자동으로 정하고 따옴표를 처리합니다.
   확인: `flight-gateway/tests/` 의 data-hub 관련 시험.
2. **공용 규칙.** `modules/common/bit-cells.mjs`(비트 칸)와 `silent-fault.mjs`(조용한 오류). DOM이 없는 순수 함수가 대부분이라 Node에서 바로 시험됩니다.
   확인: `node --test tests/bit-cells-silent.test.mjs`.
3. **RS-232 실습.** UART 프레임(Start·Data·Parity·Stop)을 만들고 송신·수신 설정이 다르면 FE/PE를 냅니다. 직접 입력은 `modules/rs232/direct-input.mjs`.
   확인: `npm test` 안의 `tests/final-map-gcs.test.js`, 브라우저 흐름 `RS-232 bit cells + silent error`.
4. **CAN 실습.** `flight-gateway/can/frame.js`(프레임·CRC·스터핑) → `bus.js`(중재·ACK·오류 카운터) → `ui/can-binary-editor.js`(2진 입력).
   확인: `flight-gateway/tests/` 의 CAN 시험, 브라우저 흐름 `CAN bit cells with P + silent error`.
5. **ARINC 429 실습.** 32비트 워드(Label 비트 역순, SDI, DATA 19비트, SSM, 홀수 패리티) → 수신 규칙 → 화면.
   확인: `npm run test:arinc`, 브라우저 흐름 `ARINC 429 field bit cells + silent 2-bit DATA error`.
6. **MIL-STD-1553B 실습.** Command/Status/Data 워드와 홀수 패리티, BC↔RT 전송 방식 5종, Mode Code.
   확인: `node --test modules/mil1553/tests/*.test.mjs`, 브라우저 흐름 `MIL-STD-1553B RT/SA/DATA bit cells + silent error`.
7. **CSV 자동 인식과 재생 진단.** `csv-adapter.js`가 어떤 CSV든 통신별 표준 열로 바꾸고, `csv-diagnostics.js`가 행마다 검사합니다.
   인식 순서: 정확한 열 이름 → 바이트·워드 열 묶음(D0..D7) → 단위·번호가 붙은 이름(`ID (hex)`, `Command Word 1`) → 값 형태.
   이름이 전혀 안 맞는 파일(예: 한글 머리글 자동차 ECU 로그)은 값 형태로 찾되, 날씨 같은 일반 표를 통신 로그로 잘못 읽지 않도록 더 엄격한 값 규칙(`STRICT`)을 씁니다.
   확인: `flight-gateway/tests/csv-adapter.test.js`, `node tests/browser/flow-external.mjs`.
8. **시각화와 응용.** Data Hub 차트 → Flight GCS(CAN 비행 CSV) → AIS Radar(RS-232 AIS 문장) → Mission Console(MIL 기록).
   확인: `node tests/browser/flow-full.mjs` (3개 해상도).

## 4. 무엇을 바꾸면 어떤 시험을 돌리나

| 바꾼 곳 | 꼭 돌릴 시험 |
|---|---|
| `modules/common/*` | `npm test` (공용 시험 포함), `flow-full` 비트 칸 4단계 |
| RS-232 (`modules/rs232/`) | `npm test`, `flow-full` |
| CAN (`flight-gateway/can`, `ui/can-*`) | `npm test`, `flow-full` |
| ARINC (`modules/arinc429/`) | `npm run test:arinc`, `flow-full` |
| MIL (`modules/mil1553/`) | `node --test modules/mil1553/tests/*.test.mjs`, `flow-full` |
| CSV 인식 (`csv-adapter.js`, `csv-diagnostics.js`) | `npm test`, `flow-external` |
| Mission Console | `node --test mission-console/tests/*.mjs` |

브라우저 흐름은 `npm start`로 서버를 켠 뒤 `npm run test:browser`(4개 실습·재생·응용 화면)와 `npm run test:browser-csv`(외부 형식 CSV)로 돌립니다. 화면 크기를 바꾸려면 `node tests/browser/flow-full.mjs http://127.0.0.1:8765/ <출력폴더> 1280 720`.

## 5. 아직 남은 결합 (솔직한 현황)

3차(2026-12-18)에서 `index.html`을 2,829줄 → 314줄로 줄였습니다. 지금 `index.html`에는 화면 뼈대(탭·패널 HTML)만 있고, 코드는 다음 파일로 그대로 옮겼습니다(내용 변경 없음).

| 파일 | 내용 | 종류 |
|---|---|---|
| `ui/app.css` | 앱 공통 스타일 | CSS |
| `modules/rs232/uart-lab.js` | RS-232 UART 엔진·파형·송수신 패널 | 일반 스크립트 |
| `modules/ais/radar.js` | AIS Radar 지도·선박 표시 | 일반 스크립트 |
| `ui/shell.js` | 탭 전환, 첫 화면 준비 | 일반 스크립트 |
| `ui/main.mjs` | ES 모듈 시작점(각 기능의 init 호출) | ES 모듈 |

남은 결합은 다음과 같습니다. 모두 지금 동작에 필요한 것이라 이번에 끊지 않았습니다.

- **RS-232·AIS 함수는 아직 전역입니다.** 5차(2026-12-19)에서 `index.html`의 `onclick` 39곳을 없애고 `ui/shell.js`의 `SCREEN_CONTROLS` 표(38개, 하네스 패널 1곳은 `shared-harness.js`가 직접 연결)로 옮겼습니다. 표는 페이지를 다 읽은 뒤(DOMContentLoaded) 연결하므로 스크립트 태그 순서에 기대지 않습니다. 다만 `uart-lab.js`·`radar.js`의 함수 자체는 여전히 전역입니다. 6차(2026-12-19)에서 두 파일을 풀어 쓰고 설명을 달았지만, ES 모듈로 바꾸면 이름으로 부르는 다른 화면 코드(이 두 파일이 쓰거나 부르는 `window.app…` 이름 31개)까지 바꿔야 해서 이번 범위에서 뺐습니다.
- **`window.app…` 이름 47개** (예전 `window.ucp…`). 일반 스크립트(RS-232·AIS)와 ES 모듈(CAN·Data Hub·Flight GCS·MIL)이 서로를 부를 때 씁니다. 예: `window.appRs232SilentFault`(조용한 오류 규칙을 RS-232 엔진에 넘김), `window.appLoadHubAIS`(Data Hub CSV를 AIS Radar로). 새로 만들 때는 이 방식 대신 `import`를 쓰세요.
- **`flight-gateway/index.js`(397줄)** 는 CAN 실습·Data Hub·Flight GCS를 연결하는 파일입니다. 기능 코드는 `can/`, `core/`, `ui/`에 있고 이 파일은 연결만 하지만, 연결 지점이 많아 처음 읽기엔 가장 어렵습니다.
- **의존 방향의 예외 2곳**: `modules/mil1553/dataset-core.mjs`가 CSV 읽기를 위해 `flight-gateway/data/`를 씁니다(공통 CSV 층이 `flight-gateway` 아래 있어서). `modules/arinc429/src/dataset-core.mjs`가 `charts/series.js`의 `domainsOf` 하나를 씁니다. 둘 다 아래 층을 쓰는 방향이라 순환은 없습니다.
- **소스 시험은 화면 전체 텍스트를 읽습니다.** `tests/app-source.mjs`가 `index.html`과 그것이 불러오는 스크립트·CSS를 순서대로 이어 붙여 줍니다. 그래서 코드를 다른 파일로 옮겨도 시험이 같은 코드를 계속 검사합니다.
