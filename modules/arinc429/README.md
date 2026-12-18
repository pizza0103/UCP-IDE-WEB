# ARINC 429 실습 (modules/arinc429)

앱의 "ARINC 429" 탭입니다. 화면은 `workspace.html`이고 `ui-integration.mjs`가 앱 안(Shadow DOM)에 붙입니다.

| 폴더·파일 | 하는 일 |
|---|---|
| `src/` | 화면과 수신기: 32비트 워드 해석(`nasa429.mjs`), 수신 규칙(`receiver-pipeline.mjs`), 직접 실습(`training.mjs`), 오류 주입(`field-faults.mjs`) |
| `src/static-dataset.mjs` | NASA 기록을 `data/web/`의 gzip 조각에서 읽음(서버 없이, GitHub Pages에서도 동작) |
| `data/` | ICD(라벨 정의), 행 색인, 오류 시나리오, `web/` gzip 조각 65개 |
| `scripts/build-web-chunks.mjs` | 원본 CSV(294 MB) → gzip 조각 |
| `scripts/rebuild-full-csv.mjs` | gzip 조각 → 원본 CSV (SHA-256 확인 후 저장) |
| `api.mjs`, `dataset.mjs`, `evidence-*.mjs` | 로컬 서버(`node server.mjs`)에서만 쓰는 API. 원본 CSV가 없으면 꺼짐 |
| `tests/` | 시험: 루트에서 `npm run test:arinc` |

데이터: NASA 비행값을 Data Bus Tools로 만든 합성 ARINC 429 워드입니다. 실제 항공기 버스를 캡처한 것이 아닙니다.
