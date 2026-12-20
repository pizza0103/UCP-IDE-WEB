# UCP-IDE · 항공 통신 프로토콜 에뮬레이터 (웹)

**바로 열기: https://pizza0103.github.io/UCP-IDE-WEB/** (설치·서버 없이 브라우저에서 동작)

RS-232, CAN, ARINC 429, MIL-STD-1553B 네 가지 통신을 **브라우저 안에서** 흉내 내는 실습 웹입니다.
실제 장비나 케이블 없이 다음을 해 볼 수 있습니다.

- **직접 실습**: 비트를 하나씩 눌러(0 → 1 → P) 프레임·워드를 만들고 보내 보기, 오류와 "조용한 오류"(수신기 검사는 통과하지만 값이 틀린 오류) 넣어 보기
- **CSV 재생·진단**: 통신 기록 CSV를 올리면 어떤 통신인지 자동으로 알아보고, 순서대로 재생하며 오류를 찾아 근거를 보여 줌
- **응용 화면**: CAN 기록 → Flight GCS(비행 계기), RS-232 기록 → AIS Radar(선박 지도), MIL 기록 → Mission Console(장비 상태)

화면 오른쪽 위 **SIMULATION** 표시를 누르면 무엇을 모델링했고 무엇은 하지 않았는지(시뮬레이션 범위와 한계)를 볼 수 있습니다. 개발·검증용 도구(CAN Trace·Golden 비교 등)는 주소 끝에 `?dev=1`을 붙였을 때만 나타납니다.

빌드 도구나 프레임워크 없이 HTML·CSS·JavaScript(ES 모듈)만 씁니다. 설치할 패키지가 없습니다.

## 1. 실행

필요한 것: [Node.js](https://nodejs.org/) 20 이상 (로컬 서버용).

```powershell
npm start
```

브라우저가 `http://127.0.0.1:8765/` 로 열립니다. Windows라면 `START.cmd`를 더블클릭해도 같습니다.

> `index.html`을 파일로 직접 열면(file://) 대부분의 화면이 비어 보입니다. 브라우저가 파일 주소에서는 ES 모듈을 막기 때문입니다. 꼭 서버로 여세요.

처음 해 볼 것:
1. **Data Hub** 탭 → 가상 하네스(케이블)에서 RS-232를 연결합니다.
2. **RS-232** 탭 → 송신기 패널의 DATA 비트 칸을 눌러 값을 바꾸고 `Transmit`을 누릅니다.
3. "조용한 오류"에서 `MSB 손실`을 고르고 `0b11000011`(0xC3)을 보내 보세요. 0x43으로 받았는데도 ACCEPTED가 뜹니다.

## 2. 폴더 구조

```
index.html            화면 뼈대(탭, 패널). 기능 코드는 아래 파일들에 있음
ui/                   앱 전체: 탭 전환(shell.js), 모듈 시작(main.mjs), 공통 스타일(app.css), 용어 설명
modules/
  common/             4개 실습이 같이 쓰는 부품: 비트 칸(bit-cells), 조용한 오류 규칙(silent-fault)
  rs232/              RS-232 실습: UART 프레임 엔진·파형(uart-lab.js), 비트 칸 입력(direct-input.mjs)
  arinc429/           ARINC 429 실습 (src/ 에 기능별 파일)
  mil1553/            MIL-STD-1553B 실습
  ais/                AIS Radar 응용 화면
flight-gateway/       CAN 실습과 Data Hub, Flight GCS
  can/                가상 CAN 버스: 프레임·CRC·스터핑·중재·ACK
  data/               CSV 읽기(data-hub.js)와 열 자동 인식(csv-adapter.js) ← 모든 통신이 같이 씀
  ui/                 화면: Data Hub, CAN 실습, CSV 재생, 진단 센터, Flight GCS
  core/ uart/ gateway/  비행 데이터 → UART → CAN 변환, DBC 해석
charts/               Data Hub 차트
mission-console/      Mission Console 응용 화면 (iframe)
diagnostic-fixtures/  시험·실습용 CSV (external/ = 다른 도구 형식 CSV 13개)
tests/                단위 시험, browser/ = 실제 브라우저로 클릭하는 시험
docs/                 설계·보고서. 처음이면 TUTORIAL.md → ARCHITECTURE.md → CODE_FEATURE_MAP.md 순서로
vendor/               지도 라이브러리(MapLibre)
integration/          npm test 실행기(run-tests.mjs), ARINC "검출 범위" 자료(receiver-v3/coverage.*)
verification/         브라우저 시험 도구(browser-runtime.mjs)와 시험 자료(fixtures/)
```

## 3. 기능 → 파일 빠른 지도

| 하고 싶은 일 | 볼 파일 |
|---|---|
| 비트 칸 모양·동작 바꾸기 | `modules/common/bit-cells.mjs` |
| 조용한 오류 종류 바꾸기 | `modules/common/silent-fault.mjs` |
| RS-232 프레임(Start·Data·Parity·Stop) | `modules/rs232/uart-lab.js` `executeTransmissionInternal` (동작 고정 시험 대상, 아래 5장) |
| CAN 프레임·버스 | `flight-gateway/can/frame.js`, `bus.js` |
| ARINC 429 수신 규칙 | `modules/arinc429/src/receiver-pipeline.mjs` |
| MIL-STD-1553B 워드·오류 주입 | `modules/mil1553/core.mjs` |
| CSV가 어떤 통신인지 알아보는 규칙 | `flight-gateway/data/csv-adapter.js` |
| CSV 행마다 오류 찾는 규칙 | `flight-gateway/ui/csv-diagnostics.js` |
| 탭 제목·탭 전환 | `ui/shell.js` |

함수와 줄 번호까지는 [docs/CODE_FEATURE_MAP.md](docs/CODE_FEATURE_MAP.md), 층 구조와 처음부터 다시 만드는 순서는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)에 있습니다.

## 4. 시험

최종 검증 결과(실제 브라우저 화면 40장 포함): [docs/evidence-20261219](docs/evidence-20261219/README.md)

```powershell
npm test
```

단위 시험 477개가 돕니다(30초 안팎). 통신별로 따로 돌리려면 `npm run test:arinc`, `npm run test:mil`, `npm run test:mission`.

> `npm test`는 실행 기록을 `integration/evidence/all-tests.log`에 씁니다. 이 파일은 `.gitignore`에 있어 커밋되지 않습니다.

**브라우저 시험**(실제 화면을 클릭): Playwright와 Chrome이 필요합니다.

```powershell
npm install --no-save playwright
```

서버를 켠 상태(`npm start`)에서 다른 창에서:

```powershell
npm run test:browser
```

```powershell
npm run test:browser-csv
```

첫째는 4개 실습·재생·진단·응용 화면 21단계, 둘째는 다른 도구 형식 CSV 19단계입니다. 화면 크기를 바꾸려면 `node tests/browser/flow-full.mjs http://127.0.0.1:8765/ 출력폴더 1280 720`.

## 5. 고칠 때 지킬 것

> 처음이라면 [docs/TUTORIAL.md](docs/TUTORIAL.md)부터 읽으세요. 빈 폴더에서 이 앱을 6단계로 다시 쌓으며 단계마다 시험으로 확인합니다.

- **한 기능은 한 곳에서.** 새 기능은 새 파일로 만들고 기존 파일에는 연결 몇 줄만 넣습니다. `v2`, `hotfix` 같은 덧씌우기 파일을 만들지 않습니다.
- **의존 방향**: `modules/common`·`flight-gateway/data` → 각 통신 실습 → Data Hub·진단 → 응용 화면. 반대로 가져다 쓰지 않습니다.
- **RS-232 실습과 AIS Radar는 "동작이 같은가"로 지킵니다.** `tests/rs232-ais-behaviour.test.mjs`가 `uart-lab.js`·`radar.js`를 가짜 화면에서 정해진 9가지 상황으로 돌려, 화면에 한 일을 정리 전 기록(`tests/reference/rs232-ais-golden.json`)과 비교합니다. UART 엔진은 원본 페이지(`tests/reference/original-app.html`)의 함수와도 같은 입력 50가지로 비교합니다(`tests/final-map-gcs.test.js`). 코드 모양이나 지역 변수 이름은 자유롭게 고쳐도 되고, 동작을 일부러 바꿨을 때만 `node tests/rs232-ais-behaviour.mjs --write`로 기록을 새로 만들고 이유를 커밋에 적습니다.
- **버튼은 `ui/shell.js`의 `SCREEN_CONTROLS` 표 한곳에서 연결합니다.** `index.html`에는 `onclick="..."`을 쓰지 않습니다. 버튼을 더하려면 `index.html`에 `id`가 있는 버튼을 넣고 표에 `['버튼id', 'click', () => 함수()]` 한 줄을 더합니다(`tests/screen-controls.test.mjs`가 확인).
- **코드 모양은 `npm run format`이 맞춥니다**(Prettier 3.10.3, 설치 없이 `npx`로 실행). 한 줄에 한 문장씩 풀어 쓰고 따옴표·들여쓰기를 통일합니다.
- 소스 글자를 직접 검사하는 시험은 `tests/code-text.mjs`로 띄어쓰기·줄바꿈을 지운 뒤 비교합니다. 그래서 코드를 다시 정리해도 시험 뜻은 그대로입니다.
- 고친 뒤에는 `npm test`와, 화면을 바꿨다면 `npm run test:browser`까지 돌립니다.

## 6. 배포 (GitHub Pages) — 서버 없이 누구나 보기

이 앱은 **정적 파일(HTML·CSS·JS·데이터 파일)만으로 동작**합니다. GitHub Pages에 올리면 내 PC에서 서버를 켜지 않아도 링크만 있으면 누구나 볼 수 있습니다. `server.mjs`는 내 PC에서 개발할 때 쓰는 편의 서버일 뿐입니다.

| 기능 | Pages(서버 없음)에서 |
|---|---|
| 4개 실습, CSV 재생·진단, Data Hub, Flight GCS, AIS Radar, Mission Console | 그대로 동작 |
| 진단 연습 문제(CAN) | 브라우저 안에서 문제를 만들고 채점 |
| ARINC 429 NASA 기록 재생 | git에 있는 압축 조각(아래)으로 동작 |
| 실시간 항공기(OpenSky LIVE) | 동작 안 함(OpenSky가 브라우저 직접 호출을 막음). "녹화 데모"를 누르면 저장된 실제 기록을 재생 |

서버 없이 직접 확인하는 방법(파이썬 기본 웹서버, GitHub Pages와 같은 방식):

```powershell
python -m http.server 8800
```

이 명령을 `UCP-IDE-WEB` 폴더의 **바깥(상위) 폴더**에서 실행하고 `http://127.0.0.1:8800/UCP-IDE-WEB/` 을 엽니다. Pages 주소처럼 하위 경로에서 열리는지까지 확인됩니다.

필요한 브라우저: Chrome·Edge 80 이상, Firefox 113 이상, Safari 16.4 이상 (ARINC 압축 조각을 푸는 `DecompressionStream` 때문).

### ARINC 429 큰 데이터 (GitHub 100 MB 제한)

NASA ARINC 429 원본 CSV는 294 MB라서 GitHub에 그대로 올릴 수 없습니다. 그래서
- `modules/arinc429/scripts/build-web-chunks.mjs`가 원본을 **65개 gzip 조각**(하나 최대 0.7 MB, 합계 37 MB)으로 나눠 `modules/arinc429/data/web/`에 저장하고, 조각마다 SHA-256을 `chunks.json`에 적습니다. 이 조각들은 git에 있습니다.
- 브라우저는 필요한 조각만 받아 풀고, SHA-256이 맞을 때만 씁니다. 첫 512행까지 로컬 0.2초, 10 Mbps 회선 약 1.2초.
- 원본 CSV가 필요하면(원본과 비교하는 시험 등) 조각에서 다시 만듭니다. 결과가 원본 SHA-256과 다르면 저장하지 않습니다.

```powershell
node modules/arinc429/scripts/rebuild-full-csv.mjs
```

## 7. 이름 규칙

화면 요소의 id·class와 전역 이름은 **앞말(접두어)로 어느 화면 것인지** 알 수 있게 했습니다. 예전의 약어와 버전 번호(`fg-`, `dh-`, `ucp`, `v2`, `b10`…)는 모두 바꿨고, 바꾼 목록은 `docs/RENAME_MAP_20261218.json`에 있습니다.

| 접두어 | 뜻 | 예 |
|---|---|---|
| `app` / `app-` | 앱 전체에서 같이 쓰는 것, 화면끼리 부르는 전역 함수 | `window.appDiagnosis`, `app-glossary` |
| `ui-` | CAN 실습·Data Hub·Flight GCS가 같이 쓰는 화면 부품 | `ui-panel`, `ui-play` |
| `datahub-` | Data Hub 화면 | `datahub-file`, `datahub-chart-x-label` |
| `can-` | CAN 실습 화면 | `can-frames`, `can-monitor` |
| `gcs-` | Flight GCS 화면 | `gcs-pfd-svg-wrap` |
| `mil1553` | MIL-STD-1553B 실습 화면 | `mil1553Send`, `mil1553-panel` |
| `practice-` | CAN 진단 연습 문제 | `practice-new` |
| `layout-` / `modal-` | 공통 배치 / 팝업 창 | `layout-shell`, `modal-dialog` |

예외 하나: 브라우저 저장소 이름 `ucp-arinc429-evidence`는 그대로 둡니다. 바꾸면 이미 저장된 ARINC 진단 기록을 못 찾기 때문입니다.

## 8. 데이터 출처

실습 CSV는 공개 기록과 과목 실습 자료에서 만들었고, 원본·변환 결과·넣은 오류 목록이 이 저장소에 함께 있습니다. 파일마다 행 수와 확인값은 `diagnostic-fixtures/FIXTURE_MANIFEST.json`에 있습니다.

| 통신 | 원본 | 저장소의 원본 | 실습 CSV | 넣은 오류 목록 |
|---|---|---|---|---|
| RS-232 | 덴마크 해사청 AIS 공개 데이터, 2026-10-16 하루치에서 30척 24시간 추출 ([aisdata.ais.dk](http://aisdata.ais.dk/)) | `verification/fixtures/Denmark_AIS_Routes_2026_10_16_24H.csv` | `diagnostic-fixtures/RS232_AIS_ERROR_MIX.csv` | `diagnostic-fixtures/RS232_AIS_CHANGES.json` (40건) |
| CAN | ArduPilot 비행 기록(과목 실습 자료 mission3)을 DBC로 CAN 프레임으로 변환 | `verification/fixtures/flight_can.log`, `flight_can.dbc` | `diagnostic-fixtures/CAN_FLIGHT_ERROR_MIX.csv` | `diagnostic-fixtures/CAN_FLIGHT_CHANGES.json` (40건) |
| MIL-STD-1553B | ISOT MIL-STD-1553 Dataset, University of Victoria ([공개 페이지](https://onlineacademiccommunity.uvic.ca/isot/2022/11/27/isot-mil-std-1553-dataset/)) | `modules/mil1553/datasets/benign.csv` | `diagnostic-fixtures/MIL1553B_ISOT_STYLE_SYNTHETIC_ERRORS.csv` (앞 210행) | `diagnostic-fixtures/MIL_SOURCE_ROW_DIFF.json` (30건) |
| ARINC 429 | NASA DASHlink Flight Data For Tail 687 ([data.nasa.gov](https://data.nasa.gov/dataset/flight-data-for-tail-687))의 비행값을 Data Bus Tools가 ARINC 429 워드로 만든 샘플 ([databustools.de](https://www.databustools.de/ch10_samples.html)) | `modules/arinc429/data/web/` (압축 조각 65개, 위 6장 명령으로 원본 CSV 복원) | 원본 그대로 재생 | `modules/arinc429/data/SYNTHETIC_FAULT_SCENARIOS.csv` (재생 중 겹쳐 적용) |

- 다시 만들기: `node diagnostic-fixtures/build-rs232-fixture.mjs`, `node diagnostic-fixtures/build-can-fixture.mjs`
- `diagnostic-fixtures/external/`: 다른 도구(PCAN-View, Kvaser, 1553 모니터 등)의 머리글 형식만 본뜬 합성 CSV
- ARINC 429 워드는 NASA 비행값에서 만든 것이며 실제 항공기 버스를 캡처한 것이 아닙니다.

모두 소프트웨어 모델입니다. 물리 전압·타이밍을 측정한 결과가 아닙니다.
