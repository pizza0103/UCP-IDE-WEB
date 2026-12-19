# 통신 프로토콜 감사 (2026-12-19)

앱 코드와 따로 쓴 참조 구현(`tests/protocol-reference.test.mjs`)으로 표준 규칙을 다시 계산해 앱 결과와 대량 비교했다. `npm test`에 포함되어 매번 실행된다.

## 결과 요약

| 프로토콜 | 확인 항목 | 결과 | 비교 규모 |
|---|---|---|---|
| RS-232 / UART | Start 1 · Data 5–8 (LSB 먼저) · Parity N/E/O · Stop 1/2, 프레이밍(FE)·패리티(PE) 판정, 송수신 설정이 다를 때 수신 결과 | **오류 3건 발견 → 수정** | 약 500 조합 (보율 2400–115200) |
| CAN 2.0A (ISO 11898-1) | CRC-15 (다항식 0x4599), 비트 스터핑 (CRC 구분자 전까지), ACK 슬롯·구분자, EOF 7, IFS 3, 단일 비트 오류 검출, TEC/REC (+8/−1, 128 Error Passive, 256 Bus-off, ACK 오류 예외, 128×11 복구) | PASS | 무작위 프레임 3,000개 |
| ARINC 429 | 필드 위치 (Label 1–8, SDI 9–10, DATA 11–29, SSM 30–31, Parity 32), 홀수 패리티, BNR 부호(bit 29), BCD 자리, SSM 의미, **Label bit 1 = MSB** | **표기 불일치 1건 → 수정** | Label 256개 전부 |
| MIL-STD-1553B | Command/Status 비트 위치, WC 0 = 32, 홀수 패리티, Mode Code 0–8과 브로드캐스트 허용, 메시지 형식별 응답, 오류 주입 → 판정 | **Mode Code 2종 누락 → 추가** | 5개 모델 × 주입 종류 |

## 찾아서 고친 것

1. **UART 채움(Pad) 비트** — 5–7 데이터 비트 프레임을 8칸으로 맞추려고 0을 채워 보냈다. 7N1이 10비트가 아니라 11비트로 나갔다. 표준 UART에는 채움 비트가 없다. 제거했다. (`modules/rs232/uart-lab.js`)
2. **UART 정지 비트 강제값** — 송수신 보율이 같으면 정지 비트를 선에서 읽지 않고 1로 두었다. 이제 항상 선에서 샘플링한다. 데이터 비트 수가 어긋난 설정에서 FE가 표준대로 잡힌다.
3. **UART 수신 시작점** — 보율이 다를 때 수신기가 시작 비트의 하강 에지가 아니라 다른 기준에서 세기 시작했다. 하강 에지에 맞췄다.
4. **ARINC Label 비트 순서** — 직접 실습은 Label MSB를 bit 8로, NASA 재생은 bit 1로 다뤘다. 같은 32비트 워드가 화면마다 다른 Label로 읽혔다. 표준(bit 1 = Label MSB, bit 1부터 전송)으로 통일했다. 예시 워드 Label 312 · 245.5 kt는 `0x603D60CA` → `0x603D6053`. 전송 순서 설명도 고쳤다. (`modules/arinc429/src/training-engine.mjs` 외 5개)
5. **MIL Mode Code 6·7 누락** — Inhibit / Override Inhibit Terminal Flag Bit를 추가했다. 6은 Status의 Terminal Flag 보고를 막고 7·8은 해제한다. 브로드캐스트 허용 목록은 1, 3, 4, 5, 6, 7, 8.

## 함께 고친 사용성 문제

- CAN 직접 송신 뒤 상태 줄이 "실제 CAN 버스 시험 처리 중..."에 멈춰 있던 것.
- CAN 파형 설명, AIS·Flight UART 관측 패널의 영어 설명문을 한국어로.
- MIL 상태 진단의 "(미구현)" 문구 4곳을 표준 조치(Mode Code 16·0·19 등)로.
- RS-232 재생 속도 표기 `x` → `×`.

## 시험 기준 변경

- `tests/reference/rs232-ais-golden.json` 다시 생성: 차이는 위 1–3번의 결과뿐이다 (레지스터 표시, 프레임 길이 배지, 설정이 어긋난 경우의 FE·수신값).
- `tests/final-map-gcs.test.js`: UART 결과를 원본 페이지와 비교하던 부분은 원본에 채움 비트가 있어 더 쓸 수 없다. 진단 훅이 결과를 바꾸지 않는지만 본다. 표준 일치는 참조 시험이 맡는다.
- ARINC 시험의 예시 워드 값을 표준 값으로.

## 모델 범위 (오류 아님)

- CAN은 2.0A 11비트 ID만 지원한다 (화면 표기와 같음).
- MIL-STD-1553B는 논리 워드 모델이다. 응답 시간·Manchester 전기 파형 타이밍은 판정하지 않는다.
- ARINC 429 전기 신호(±10 V RZ)는 화면 표시용이다.
