# 빈 폴더에서 이 앱을 다시 쌓아 보기

이 문서는 개발을 처음 하는 사람이 **빈 폴더에서 시작해 이 앱과 똑같은 것을 한 층씩 쌓아 보는** 길잡이입니다.
각 단계마다 ① 무엇을 만드는지 ② 어떤 파일을 가져오는지 ③ 먼저 읽을 코드 ④ 직접 해 보는 작은 실험 ⑤ 확인 명령과 기대 결과가 있습니다.
확인 명령의 결과가 적힌 숫자와 같으면 그 단계는 원본과 똑같이 만들어진 것입니다.

> 2026-12-18에 GitHub 사본과 같은 깨끗한 사본을 원본으로 삼아, 빈 폴더에서 이 문서의 명령을 순서 그대로 실행해 보았습니다. 단계 1~5의 시험이 모두 통과했고,
> 다 쌓은 폴더를 브라우저로 열어 전체 흐름 21단계도 통과했습니다(보고서 11장).
> 가져온 파일 395개는 원본과 바이트 단위로 같았습니다.

## 준비물

- **Node.js 20 이상**: `node --version`으로 확인합니다. 따로 설치할 라이브러리는 없습니다(`npm install` 불필요).
- **이 저장소 사본**: GitHub에서 받은 폴더를 아래에서 `원본`이라고 부릅니다.
- **PowerShell**: 아래 명령은 Windows PowerShell 기준입니다.

새 폴더를 만들고, 파일을 원본에서 같은 경로로 가져오는 작은 함수를 하나 정의합니다.

```powershell
$원본 = "C:\내가\받은\UCP-IDE-WEB"      # 원본 폴더 경로로 바꾸세요
New-Item -ItemType Directory -Force my-ucp | Out-Null; Set-Location my-ucp
function Copy-Part([string[]]$paths) {
  foreach ($p in $paths) {
    $from = Join-Path $원본 $p
    $to = Join-Path (Get-Location) $p
    if (Test-Path $from -PathType Container) {
      # 폴더: 이미 있는 폴더 안에 한 겹 더 생기지 않도록 "내용물"을 복사합니다
      New-Item -ItemType Directory -Force $to | Out-Null
      Copy-Item -Recurse -Force (Join-Path $from '*') $to
    } else {
      New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
      Copy-Item -Force $from $to
    }
  }
}
```

`Copy-Part`는 파일 이름도 폴더 이름도 받습니다. 폴더를 주면 그 안을 통째로 가져옵니다.
앞 단계에서 이미 만든 폴더(예: 3단계의 `modules/arinc429/src`)가 있어도 그대로 합쳐집니다.

## 앱의 층 (아래층부터 쌓습니다)

```
5. 화면과 시각화   index.html · ui/ · Data Hub · 4개 실습 화면 · Flight GCS · AIS Radar · Mission Console
4. 나머지 통신     modules/arinc429 · modules/mil1553
3. CSV 자동 인식   flight-gateway/data (어떤 CSV든 열 이름을 보고 프로토콜을 알아냄)
2. 통신 하나       flight-gateway/can (가상 CAN 버스)
1. 공통 부품       modules/common (비트 칸 0→1→P, 조용한 오류)
0. 준비            package.json
```

아래층 파일은 위층을 모릅니다. 그래서 위층 없이 아래층만으로도 시험을 돌릴 수 있습니다.

---

## 0단계: package.json

```powershell
Copy-Part package.json, .gitignore, .prettierrc.json
```

- `package.json`의 `"type": "module"` 한 줄 때문에 `.js` 파일이 `import`/`export`를 씁니다.
- `scripts`에 적힌 명령(`npm test`, `npm start`, `npm run format`)이 이 문서의 확인 명령입니다.
- 의존성(`dependencies`)이 하나도 없습니다. Node.js에 들어 있는 기능만 씁니다.

## 1단계: 공통 부품 (비트 칸과 조용한 오류)

네 프로토콜 실습이 함께 쓰는 두 파일입니다.

```powershell
Copy-Part modules/common/bit-cells.mjs, modules/common/silent-fault.mjs, flight-gateway/ui/can-binary-editor.js, tests/bit-cells-silent.test.mjs
```

**먼저 읽을 코드**

- `modules/common/bit-cells.mjs`: 비트 하나가 버튼 하나입니다. 누를 때마다 `0 → 1 → P → 0`으로 바뀝니다.
  `P`는 "이 자리는 안 씀" 표시이며 보낼 때는 0으로 계산합니다(`bitsValue`).
- `modules/common/silent-fault.mjs`: **조용한 오류**는 수신기의 검사(패리티, CRC, 프레이밍)는 모두 통과하는데 값만 틀린 오류입니다.
  예를 들어 `rs232Silent`의 `MSB_LOSS`는 보낸 쪽이 데이터 비트를 하나 덜 쓰는 경우입니다. 0xC3이 0x43으로 도착하고 패리티는 맞습니다.
- `can-binary-editor.js`는 시험이 CAN 입력 해석(`parseBinaryCanDraft`)을 함께 확인하기 때문에 가져옵니다.

**직접 해 보기**

```powershell
node --input-type=module -e "import {rs232Silent} from './modules/common/silent-fault.mjs'; console.log(rs232Silent(0xC3,'MSB_LOSS',8))"
```

기대 결과: `sent: 67`(= 0x43)과 함께 "최상위 비트(D7) 손실" 설명이 나옵니다.

**확인**

```powershell
node --test tests/bit-cells-silent.test.mjs
```

기대 결과: `pass 5`, `fail 0`.

## 2단계: 통신 하나 (가상 CAN 버스)

```powershell
Copy-Part flight-gateway/can/frame.js, flight-gateway/can/bus.js, flight-gateway/can/protocol-lessons.js, flight-gateway/tests/final-detector-node.test.js, flight-gateway/tests/protocol-lessons.test.js
```

**먼저 읽을 코드**

- `flight-gateway/can/frame.js`: CAN 프레임 한 개를 비트로 만듭니다(`createFrame`). CRC-15(`crc15`)와
  비트 스터핑(`bitStuff`: 같은 비트가 5개 이어지면 반대 비트 하나를 끼움)이 여기 있습니다.
- `flight-gateway/can/bus.js`: 여러 노드가 붙은 버스입니다. `registerNode`로 노드를 붙이고 `transmit`으로 보냅니다.
  중재(ID가 작은 쪽이 이김), ACK, 오류 카운터가 이 파일 안에서 실제로 계산됩니다.
- `protocol-lessons.js`: CAN 실습 화면의 단계별 과제(중재, ACK, CRC 등)입니다.

**직접 해 보기**: 정상 전송 1번, CRC 오류를 넣은 전송 1번

```powershell
node --input-type=module -e "import {CanBusEmulator} from './flight-gateway/can/bus.js'; import {createFrame} from './flight-gateway/can/frame.js'; const bus=new CanBusEmulator(); bus.registerNode('TX'); bus.registerNode('RX'); const ok=bus.transmit({nodeId:'TX',frame:createFrame(0x123,[0x11,0x22])}); const bad=bus.transmit({nodeId:'TX',frame:createFrame(0x123,[0x11,0x22])},{fault:'CRC_ERROR'}); console.log(ok.ok, bad.ok, bad.errors[0].type, bad.errors[0].field)"
```

기대 결과: `true false CRC_ERROR CRC`. 수신 노드가 CRC를 직접 다시 계산해서 다르다는 것을 찾아냅니다.

**확인**

```powershell
node --test flight-gateway/tests/final-detector-node.test.js flight-gateway/tests/protocol-lessons.test.js
```

기대 결과: `pass 8`, `fail 0`.

## 3단계: CSV 자동 인식

사용자가 어떤 CSV를 넣어도 열 이름과 값 모양을 보고 프로토콜(RS-232, CAN, ARINC 429, MIL-STD-1553B)과 열 대응을 알아냅니다.

```powershell
Copy-Part flight-gateway/data, flight-gateway/core/uart-recovery.js, flight-gateway/ui/csv-diagnostics.js, modules/arinc429/src/nasa429.mjs, modules/mil1553/core.mjs, modules/mil1553/dataset-core.mjs, diagnostic-fixtures, flight-gateway/tests/csv-adapter.test.js
```

**먼저 읽을 코드**: `flight-gateway/data/csv-adapter.js`

- `SCHEMAS`: 프로토콜마다 앱이 쓰는 표준 열 이름(예: CAN은 `timestamp, can_id, dlc, data_hex`)입니다.
- `detectCsvProtocol(text)`: 열 이름(한국어 포함)과 값 모양으로 점수를 매겨 가장 그럴듯한 프로토콜을 고릅니다.
- `adaptCsv(text, protocol)`: 찾은 대응대로 열을 표준 이름으로 바꾼 새 CSV를 만듭니다. 원본 CSV는 바꾸지 않습니다.
- `diagnostic-fixtures/external/`: 다른 도구(candump, Kvaser, PCAN, SavvyCAN 등) 형식의 예제 CSV입니다. 시험이 이 파일들로 인식을 확인합니다.

**직접 해 보기**: 내가 만든 CSV를 인식시키기

```powershell
"time,id,dlc,data`n0.000,0x123,2,11 22`n0.010,0x124,1,FF" | Set-Content -Encoding utf8 my-can.csv
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {detectCsvProtocol,adaptCsv} from './flight-gateway/data/csv-adapter.js'; const t=readFileSync('my-can.csv','utf8'); const d=detectCsvProtocol(t); console.log(d.protocol, d.confidence, d.mapping); console.log(adaptCsv(t,d.protocol).text)"
```

기대 결과: `CAN high { can_id: 'id', data_hex: 'data', dlc: 'dlc', timestamp: 'time' }`가 나오고,
이어서 `timestamp,can_id,dlc,data_hex,...`로 시작하는 표준 CSV가 출력됩니다(`11 22`는 `1122`로 바뀜).

**확인**

```powershell
node --test flight-gateway/tests/csv-adapter.test.js
```

기대 결과: `pass 7`, `fail 0`.

## 4단계: 나머지 통신 (ARINC 429, MIL-STD-1553B)

두 프로토콜은 각자 폴더 하나에 모여 있어서 폴더째 가져옵니다.

```powershell
Copy-Part modules/arinc429, modules/mil1553, charts/series.js, tests/code-text.mjs
```

**먼저 읽을 코드**

- `modules/arinc429/README.md`: 폴더 안 파일 지도입니다. 32비트 워드 해석은 `src/nasa429.mjs`, 수신 규칙은 `src/receiver-pipeline.mjs`입니다.
- `modules/mil1553/core.mjs`: BC 명령 → RT 응답 → BM 기록의 한 번 주고받기입니다. 화면은 `ui.mjs`와 `view.mjs`가 그립니다.
- ARINC NASA 기록은 `modules/arinc429/data/web/`의 gzip 조각 65개에 들어 있습니다. 브라우저가 서버 없이 바로 풀어 씁니다.
- `tests/code-text.mjs`: 시험 일부는 "이 코드가 이 함수를 부르는가"를 소스 글자로 확인합니다. 줄바꿈·띄어쓰기는 비교하지 않으려고 쓰는 도우미입니다.

**확인**

```powershell
node --test modules/arinc429/tests/*.test.mjs modules/mil1553/tests/*.test.mjs
```

기대 결과: `pass 276`, `fail 0`, `skipped 3`. 건너뛴 3개는 5단계 끝에 설명한 ARINC 원본 CSV가 있어야 하는 시험입니다.

## 5단계: 화면과 시각화

여기서 실제 웹 화면이 생깁니다. 나머지 파일을 가져옵니다.

```powershell
Copy-Part index.html, server.mjs, START.cmd, START.ps1, README.md, .gitattributes, ui, charts, vendor, tests, mission-console, modules/rs232, modules/ais
Copy-Part flight-gateway/index.js, flight-gateway/core, flight-gateway/gateway, flight-gateway/uart, flight-gateway/ui, flight-gateway/tests, flight-gateway/can/observed-rx.js
Copy-Part integration/run-tests.mjs, integration/api.test.mjs, verification/browser-runtime.mjs, verification/fixtures
```

**먼저 읽을 코드**

- `index.html`: 화면 틀만 있습니다. 위쪽 탭 8개와 각 화면의 빈 자리입니다.
- `ui/shell.js`: 화면 제목과 탭 전환, 그리고 **`SCREEN_CONTROLS` 표**입니다.
  표의 한 줄 `['btnTransmit', 'click', () => executeTransmission()]`은 "id가 btnTransmit인 버튼을 누르면 executeTransmission을 실행"이라는 뜻입니다.
  버튼을 하나 더 만들려면 `index.html`에 `id`를 가진 버튼을 넣고 이 표에 한 줄을 더하면 됩니다.
- `ui/main.mjs`: 각 실습 화면과 Data Hub를 붙이는 시작점입니다.
- 시각화: `charts/`(Data Hub 그래프), `flight-gateway/ui/flight-gcs-v2.js`(Flight GCS), `modules/ais/radar.js`(AIS Radar), `mission-console/`(Mission Console).
- 어디를 고치려면 어느 파일을 열어야 하는지는 `docs/CODE_FEATURE_MAP.md`에 기능별로 정리되어 있습니다.

**확인 1: 전체 시험**

```powershell
npm test
```

기대 결과: `tests 477`, `pass 469`, `fail 0`, `skipped 8`.
건너뛴 8개는 294 MB짜리 ARINC 원본 CSV가 있어야 하는 서버 시험입니다. 원본 CSV는 GitHub에 올라가지 않으므로 처음에는 건너뛰는 것이 정상입니다.
`node modules/arinc429/scripts/rebuild-full-csv.mjs`로 조각에서 원본 CSV를 다시 만들면 8개도 실행됩니다.

**확인 2: 화면 열기**

```powershell
npm start
```

브라우저가 `http://127.0.0.1:8765/`를 엽니다. 다음을 눌러 보세요.

1. **데이터** 탭: CSV 목록에서 하나 고르기 → 가상 하네스 연결 → 실습 열기
2. **RS-232** 탭: 보낼 글자 입력 → 전송, 아래에 비트 파형과 수신 결과가 나옴
3. **CAN / ARINC 429 / MIL-STD-1553B** 탭: 비트 칸을 눌러 0→1→P를 바꾸고 전송
4. **Flight GCS / AIS Radar / Mission Console** 탭: CSV 재생 ▶을 누르면 지도와 계기가 움직임
5. **데이터** 탭에 3단계에서 만든 `my-can.csv`를 넣으면 CAN으로 인식됩니다

같은 클릭을 자동으로 하는 시험도 있습니다. 서버를 켜 둔 채 다른 창에서 `npm run test:browser`를 실행합니다.
이 시험은 Playwright와 Chrome이 필요합니다. 기대 결과는 21단계 PASS입니다.

---

## 여기까지 오면

- 0~4단계의 파일은 화면 없이 Node.js만으로 돌아가는 계산 부분입니다. 통신 규칙을 바꾸고 싶다면 그쪽을 고치고, 해당 단계의 확인 명령을 다시 돌립니다.
- 화면을 바꾸면 `npm test`와 `npm run test:browser`를 함께 돌립니다.
- 코드 모양(줄바꿈, 따옴표)은 `npm run format`이 맞춥니다. 사람이 손으로 맞추지 않아도 됩니다.
- GitHub Pages에 올리면 서버 없이 브라우저만으로 같은 화면이 열립니다(README 6장).
