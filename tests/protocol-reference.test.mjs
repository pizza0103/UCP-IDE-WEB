// 4개 프로토콜 계산을 표준 문서대로 새로 짠 작은 참조 구현과 대량 비교한다.
// 참조 구현은 앱 코드를 하나도 가져다 쓰지 않는다 (같은 실수를 공유하지 않도록).
// 근거: TIA-232 / 일반 UART 프레임, ISO 11898-1 (Classical CAN), ARINC 429 Part 1, MIL-STD-1553B.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './rs232-ais-behaviour.mjs';
import { crc15, bitStuff, deStuff, createFrame, receiveFrame } from '../flight-gateway/can/frame.js';
import { CanNode, NODE_STATE } from '../flight-gateway/can/bus.js';
import {
  buildWord,
  decodeWord,
  encodeBnr,
  decodeBnr,
  encodeBcd,
  SSM
} from '../modules/arinc429/src/training-engine.mjs';
import { decode429 } from '../modules/arinc429/src/nasa429.mjs';
import * as mil from '../modules/mil1553/core.mjs';

// 재현 가능한 의사 난수
let seed = 20261219;
const rand = n => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
const ones = (v, width) => [...Array(width)].reduce((n, _, i) => n + ((v / 2 ** i) % 2 >= 1 ? 1 : 0), 0);

// ---------- RS-232 / UART ----------
// 참조: 선로는 idle(1) → Start(0) → 데이터 LSB부터 → 채움(Pad, 0) → 패리티 → Stop(1) → idle.
// 채움 비트로 데이터 칸을 맞춘다: 패리티 없으면 8칸, 있으면 7칸(5~7비트) 또는 8칸(8비트). 수신기도 같은 칸 수를 건너뛴다.
const padSlots = c => (c.parity !== "None" ? Math.max(0, 7 - c.dataBits) : 8 - c.dataBits);
// 수신기는 Start 하강 에지부터 자기 보드레이트로 각 비트 한가운데를 읽는다. Start≠0 또는 첫 Stop≠1 → Framing Error.
function uartReference(byte, tx, rx) {
  const bits = [0];
  for (let i = 0; i < tx.dataBits; i++) bits.push((byte >> i) & 1);
  for (let i = 0; i < padSlots(tx); i++) bits.push(0);
  const txData = byte & ((1 << tx.dataBits) - 1);
  if (tx.parity !== 'None') bits.push(tx.parity === 'Even' ? ones(txData, 8) % 2 : 1 - (ones(txData, 8) % 2));
  const lineAt = t => {
    const k = Math.floor(t * tx.baud); // 에지 이후 몇 번째 TX 비트인가
    return k < bits.length ? bits[k] : 1; // 그 뒤는 Stop·idle = 1
  };
  const sample = slot => lineAt((slot + 0.5) / rx.baud);
  const start = sample(0);
  let data = 0;
  for (let i = 0; i < rx.dataBits; i++) data |= sample(1 + i) << i;
  let slot = 1 + rx.dataBits + padSlots(rx),
    parityError = false;
  if (rx.parity !== 'None') {
    const p = sample(slot++);
    const expected = rx.parity === 'Even' ? ones(data, 8) % 2 : 1 - (ones(data, 8) % 2);
    parityError = p !== expected;
  }
  const framingError = start !== 0 || sample(slot) !== 1;
  return { data, framingError, parityError, frameBits: 1 + tx.dataBits + padSlots(tx) + (tx.parity !== 'None') + tx.stop };
}

function uartApp(byte, tx, rx) {
  const w = createWorld({});
  w.run('isCableConnected = true');
  let record = null;
  w.context.appDiagnosis = { recordRS232: r => (record = r) };
  const set = (side, c) => {
    w.set(`${side}Baud`, c.baud);
    w.set(`${side}DataBits`, c.dataBits);
    w.set(`${side}Parity`, c.parity);
    w.set(`${side}StopBits`, c.stop);
  };
  set('tx', tx);
  set('rx', rx);
  const accepted = w.context.executeTransmissionInternal(byte, null);
  w.context.updateLiveFrameSpecBadge();
  return {
    accepted,
    data: record.meta.decoded,
    framingError: record.types.includes('FRAMING_ERROR'),
    parityError: record.types.includes('PARITY_ERROR'),
    badge: w.element('#frameSpecBadge').innerText
  };
}

test('UART: 데이터·패리티·스톱 비트 조합과 보드레이트 불일치가 참조 UART와 같다', () => {
  const configs = [];
  for (const dataBits of [5, 6, 7, 8])
    for (const parity of ['None', 'Even', 'Odd'])
      for (const stop of [1, 2]) configs.push({ baud: 9600, dataBits, parity, stop });
  const cases = [];
  for (const c of configs) cases.push([c, c]); // 같은 설정
  for (let i = 0; i < 60; i++) cases.push([configs[rand(configs.length)], configs[rand(configs.length)]]); // 설정 불일치
  for (const baud of [2400, 4800, 19200, 115200])
    cases.push([{ baud: 9600, dataBits: 8, parity: 'None', stop: 1 }, { baud, dataBits: 8, parity: 'None', stop: 1 }]);
  let checked = 0;
  for (const [tx, rx] of cases)
    for (const byte of [0x00, 0x43, 0x55, 0xaa, 0xc3, 0xff, rand(256)]) {
      const ref = uartReference(byte, tx, rx),
        app = uartApp(byte, tx, rx);
      const label = `byte 0x${byte.toString(16)} TX ${JSON.stringify(tx)} RX ${JSON.stringify(rx)}`;
      assert.equal(app.data, ref.data, `${label}: 수신 데이터`);
      assert.equal(app.framingError, ref.framingError, `${label}: Framing Error`);
      assert.equal(app.parityError, ref.parityError, `${label}: Parity Error`);
      assert.equal(app.accepted, !ref.framingError && !ref.parityError, `${label}: 수신 승인`);
      checked++;
    }
  assert.ok(checked > 400);
});

test('UART: 프레임 길이 표시는 Start + 데이터 + 채움 + 패리티 + Stop (7N1 = 10비트, 8E1 = 11비트)', () => {
  const badge = c => uartApp(0x43, c, c).badge;
  assert.match(badge({ baud: 9600, dataBits: 7, parity: 'None', stop: 1 }), /RX Frame: 10 Bits \(Start 1 \+ Data 7 \+ Pad 1 \+ Stop 1\)/);
  assert.match(badge({ baud: 9600, dataBits: 8, parity: 'Even', stop: 1 }), /RX Frame: 11 Bits/);
  assert.match(badge({ baud: 9600, dataBits: 5, parity: 'Odd', stop: 2 }), /RX Frame: 11 Bits/);
  // 모든 조합: 7N1 10 · 7E1 10 · 8N1 10 · 8E1 11 · 8E2 12 ...
  for (const dataBits of [5, 6, 7, 8])
    for (const parity of ['None', 'Even', 'Odd'])
      for (const stop of [1, 2]) {
        const total = 1 + dataBits + padSlots({ dataBits, parity }) + (parity === 'None' ? 0 : 1) + stop;
        assert.match(badge({ baud: 9600, dataBits, parity, stop }), new RegExp(`RX Frame: ${total} Bits`), `${dataBits}${parity[0]}${stop}`);
      }
});

// ---------- CAN (ISO 11898-1, Classical 2.0A) ----------
// 참조 CRC-15: 다항식 x^15+x^14+x^10+x^8+x^7+x^4+x^3+1 (0xC599 = 0x4599 + x^15)로 나눈 나머지 (메시지 뒤 0 15개).
function crcLongDivision(bits) {
  const work = [...bits, ...Array(15).fill(0)];
  const poly = [1, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1];
  for (let i = 0; i < bits.length; i++) if (work[i]) for (let j = 0; j < 16; j++) work[i + j] ^= poly[j];
  return work.slice(-15).reduce((n, b) => n * 2 + b, 0);
}
const field = (n, width) => [...Array(width)].map((_, i) => (n >> (width - 1 - i)) & 1);
function canReferenceFrame(id, data) {
  const head = [0, ...field(id, 11), 0, 0, 0, ...field(data.length, 4), ...data.flatMap(b => field(b, 8))];
  const crc = crcLongDivision(head);
  const unstuffed = [...head, ...field(crc, 15)];
  const wire = []; // SOF부터 CRC 끝까지: 같은 값 5개 뒤에 반대 값 1개
  let run = 0,
    last = -1;
  for (const b of unstuffed) {
    wire.push(b);
    run = b === last ? run + 1 : 1;
    last = b;
    if (run === 5) {
      wire.push(1 - b);
      last = 1 - b;
      run = 1;
    }
  }
  // CRC delimiter, ACK slot(송신기는 recessive), ACK delimiter, EOF 7 — 스터핑 없음
  return { crc, stuffed: wire, total: wire.length + 1 + 1 + 1 + 7 };
}

test('CAN: CRC-15, 비트 스터핑, 프레임 길이가 ISO 11898-1 참조와 같다 (무작위 3,000 프레임)', () => {
  for (let k = 0; k < 3000; k++) {
    const id = k < 4 ? [0, 0x7ff, 0x555, 0x2aa][k] : rand(0x800);
    const data = [...Array(rand(9))].map(() => (k % 7 === 0 ? [0, 0xff][rand(2)] : rand(256)));
    const ref = canReferenceFrame(id, data),
      app = createFrame(id, data);
    const tag = `ID 0x${id.toString(16)} DATA ${data}`;
    assert.equal(app.crc, ref.crc, `${tag}: CRC`);
    assert.deepEqual(app.stuffed.map(x => x.bit), ref.stuffed, `${tag}: 스터핑`);
    // app.bits는 IFS 3비트를 포함한다
    assert.equal(app.bits, ref.total + 3, `${tag}: 프레임 비트 수`);
    const wire = app.wire.map(x => x.field).join(',');
    assert.match(wire, /CRC_DELIM,ACK,ACK_DELIM(,EOF){7}(,IFS){3}$/, `${tag}: 꼬리 필드`);
    assert.equal(receiveFrame(app).ok, true, `${tag}: 정상 프레임 수신`);
  }
});

test('CAN: 수신기는 비트 한 개 반전을 CRC 오류 또는 스터프 오류로 반드시 잡는다', () => {
  for (let k = 0; k < 300; k++) {
    const frame = createFrame(rand(0x800), [...Array(1 + rand(8))].map(() => rand(256)));
    const i = 1 + rand(frame.stuffed.length - 1);
    const stuffed = frame.stuffed.map((x, j) => (j === i ? { ...x, bit: 1 - x.bit } : x));
    let detected;
    try {
      detected = !receiveFrame({ ...frame, stuffed }).ok;
    } catch (e) {
      detected = /STUFF_ERROR/.test(e.message);
    }
    assert.ok(detected, `비트 ${i} 반전이 검출되지 않음`);
  }
  assert.throws(() => deStuff([0, 0, 0, 0, 0, 0].map(bit => ({ bit }))), /STUFF_ERROR/);
  assert.deepEqual(bitStuff([1, 1, 1, 1, 1].map(bit => ({ bit }))).map(x => x.bit), [1, 1, 1, 1, 1, 0]);
  assert.equal(crc15([]), 0);
});

test('CAN: 오류 카운터 규칙 (TEC +8/−1, REC +1/−1, 128 이상 Error Passive, 256 이상 Bus-off)', () => {
  const n = new CanNode('A');
  for (let i = 0; i < 15; i++) n.recordTxError({ type: 'BIT_ERROR' });
  assert.equal(n.tec, 120);
  assert.equal(n.state, NODE_STATE.ERROR_ACTIVE);
  assert.equal(n.errorWarning, true); // 96 이상 경고
  n.recordTxError({ type: 'BIT_ERROR' });
  assert.equal(n.tec, 128);
  assert.equal(n.state, NODE_STATE.ERROR_PASSIVE);
  n.recordTxSuccess();
  assert.equal(n.tec, 127);
  assert.equal(n.state, NODE_STATE.ERROR_ACTIVE);
  // Error Passive 송신기의 ACK 오류는 TEC를 올리지 않는다 (ISO 11898-1 예외 1)
  n.tec = 130;
  n.updateState();
  n.recordTxError({ type: 'ACK_ERROR' });
  assert.equal(n.tec, 130);
  for (let i = 0; i < 16; i++) n.recordTxError({ type: 'BIT_ERROR' });
  assert.equal(n.tec, 258);
  assert.equal(n.state, NODE_STATE.BUS_OFF);
  const r = new CanNode('B');
  r.recordRxError({ type: 'CRC_ERROR' });
  assert.equal(r.rec, 1);
  r.rec = 140;
  r.recordRxSuccess();
  assert.ok(r.rec >= 119 && r.rec <= 127, 'REC>127에서 정상 수신 시 119..127');
  // Bus-off 복구: 11개 연속 recessive 128회 전에는 복구하지 않는다
  const b = new CanNode('C');
  b.tec = 256;
  b.updateState();
  b.recoverySequences = 127;
  assert.equal(b.tryRecover(), false);
  b.recoverySequences = 128;
  assert.equal(b.tryRecover(), true);
  assert.equal(b.state, NODE_STATE.ERROR_ACTIVE);
});

// ---------- ARINC 429 ----------
// 참조: 32비트, bit 1–8 Label, 9–10 SDI, 11–29 DATA, 30–31 SSM, 32 홀수 패리티.
test('ARINC 429: 필드 위치·홀수 패리티·BNR 2의 보수·BCD 자리·SSM 의미가 표준과 같다', () => {
  for (let k = 0; k < 2000; k++) {
    const label = rand(256),
      sdi = rand(4),
      data = rand(0x80000),
      ssm = rand(4);
    const raw = buildWord({ label: label.toString(8).padStart(3, '0'), sdi, data, ssm });
    const w = decodeWord(raw);
    assert.equal(ones(raw >>> 0, 32) % 2, 1, '전체 1의 개수는 홀수');
    assert.equal(w.sdi, sdi);
    assert.equal(w.data, data);
    assert.equal(w.ssm, ssm);
    assert.equal(w.parityValid, true);
    assert.equal(decodeWord((raw ^ (1 << rand(32))) >>> 0).parityValid, false, '비트 하나 반전은 패리티 오류');
  }
  // BNR: bit 29가 부호인 19비트 2의 보수 × 분해능
  for (const v of [0, 1, -1, 245.5, -245.5, 4095.9375, -4096]) {
    const raw = encodeBnr({ label: '312', value: v, resolution: 1 / 16 });
    assert.equal(decodeBnr(raw, 1 / 16), v);
    assert.equal(((raw >>> 28) & 1) === 1, v < 0, `bit 29 부호 (${v})`);
  }
  // BCD: bit 27–29 최상위 자리(0–7), 이후 4비트씩, bit 11–14 최하위 자리. SSM 11 = 음수
  const bcd = encodeBcd({ label: '120', value: 123.4, resolution: 0.1, ssm: 0 });
  const d = decodeWord(bcd).data;
  assert.deepEqual([(d >> 16) & 7, (d >> 12) & 15, (d >> 8) & 15, (d >> 4) & 15, d & 15], [0, 1, 2, 3, 4]);
  assert.deepEqual(SSM.BNR, ['FAILURE_WARNING', 'NO_COMPUTED_DATA', 'FUNCTIONAL_TEST', 'NORMAL_OPERATION']);
  assert.deepEqual(SSM.BCD, ['POSITIVE', 'NO_COMPUTED_DATA', 'FUNCTIONAL_TEST', 'NEGATIVE']);
});

test('ARINC 429: NASA 원본 워드는 bit 1이 Label MSB인 전송 순서 표기로 읽는다', () => {
  // Label 203(8진) = 10 000 011. 전송 순서 표기에서 bit 1(정수의 최하위 비트)이 Label MSB.
  const lsbFirst = '10000011'.split('').reduce((n, b, i) => n | (Number(b) << i), 0);
  const raw = (0x80000000 | lsbFirst) >>> 0; // 패리티만 맞춘 단순 워드
  const hex = raw.toString(16).padStart(8, '0');
  assert.equal(decode429(hex).label, '203');
  // 직접 실습과 NASA 재생이 같은 32비트 워드를 같은 Label로 읽어야 한다
  for (let label = 0; label < 256; label++) {
    const octal = label.toString(8).padStart(3, '0');
    const raw = buildWord({ label: octal, sdi: rand(4), data: rand(0x80000), ssm: rand(4) });
    assert.equal(decode429(raw.toString(16).padStart(8, '0')).label, octal);
    assert.equal(decodeWord(raw).label, octal);
    assert.equal(raw & 1, label >> 7, 'bit 1 = Label MSB');
  }
});

// ---------- MIL-STD-1553B ----------
// 참조: 워드 bit 4–19 (16비트 정보, MSB 먼저). Command: RT 4–8, T/R 9, SA 10–14, WC/MC 15–19.
// Status: RT 4–8, ME 9, Instr 10, SR 11, 예약 12–14, BCR 15, Busy 16, SubSys 17, DBCA 18, TF 19.
const bit = n => 1 << (19 - n); // 1553 bit 번호 → 16비트 값의 자리
test('MIL-STD-1553B: Command·Status 비트 위치, Word Count 0 = 32, 홀수 패리티가 표준과 같다', () => {
  for (let k = 0; k < 2000; k++) {
    const rt = rand(32),
      tr = rand(2),
      sa = 1 + rand(30),
      count = 1 + rand(32);
    const ref = (rt << 11) | (tr << 10) | (sa << 5) | (count % 32);
    assert.equal(mil.encodeCommand({ rt, tr, sa, count }), ref);
    const dec = mil.decodeCommand(ref);
    assert.deepEqual([dec.rt, dec.tr, dec.sa, dec.count, dec.broadcast], [rt, tr, sa, count, rt === 31]);
    const v = rand(0x10000);
    assert.equal((ones(v, 16) + mil.oddParityBit(v)) % 2, 1);
  }
  const flags = {
    messageError: 9,
    instrumentation: 10,
    serviceRequest: 11,
    broadcastReceived: 15,
    busy: 16,
    subsystemFlag: 17,
    dynamicBusControl: 18,
    terminalFlag: 19
  };
  for (const [name, n] of Object.entries(flags))
    assert.equal(mil.encodeStatus(0, { [name]: true }), bit(n), `${name} = bit ${n}`);
  assert.equal(mil.encodeStatus(21, {}) >> 11, 21);
  // SA 0과 31은 Mode Code, 그때 하위 5비트는 Mode Code 번호
  assert.equal(mil.decodeCommand(mil.encodeCommand({ rt: 3, tr: 1, sa: 31, count: 2 })).modeCode, 2);
  assert.equal(mil.decodeCommand(mil.encodeCommand({ rt: 3, tr: 1, sa: 0, count: 2 })).mode, true);
});

test('MIL-STD-1553B: Mode Code 이름·T/R·브로드캐스트 허용이 표준 표와 같다', () => {
  const standard = {
    0: ['Dynamic Bus Control', false],
    1: ['Synchronize', true],
    2: ['Transmit Status Word', false],
    3: ['Initiate Self Test', true],
    4: ['Transmitter Shutdown', true],
    5: ['Override Transmitter Shutdown', true],
    6: ['Inhibit Terminal Flag Bit', true],
    7: ['Override Inhibit Terminal Flag Bit', true],
    8: ['Reset Remote Terminal', true]
  };
  for (const [code, name] of Object.entries(mil.NO_DATA_MODE_CODES)) {
    assert.equal(name, standard[code][0], `Mode Code ${code}`);
    assert.equal(mil.BROADCAST_MODE_CODES.includes(Number(code)), standard[code][1], `Mode Code ${code} 브로드캐스트`);
  }
});

test('MIL-STD-1553B: 메시지 형식별 오류 주입 → 판정 매트릭스 (오탐·미탐 없음)', () => {
  const I = mil.INJECTIONS;
  // [모델, 옵션, 주입, 기대 판정]. 조용한 오류(패리티까지 맞춘 값 변경)는 수신기가 못 잡는 것이 정답이다.
  const cases = [];
  const models = [
    [mil.MODELS.BC_TO_RT, {}],
    [mil.MODELS.RT_TO_BC, {}],
    [mil.MODELS.RT_TO_RT, { sourceRt: 7 }],
    [mil.MODELS.BROADCAST, {}],
    [mil.MODELS.RT_TO_ALL, { sourceRt: 7 }]
  ];
  for (const [model, options] of models) {
    const words = mil.makeMessage(model, { ...options, data: [0x1234, 0x55aa] }).words;
    const has = kind => words.some(w => w.kind === kind);
    cases.push([model, options, I.NONE, 'ACCEPT']);
    cases.push([model, options, I.COMMAND_PARITY, 'REJECT']);
    cases.push([model, options, I.DATA_CORRUPT, 'REJECT']);
    cases.push([model, options, I.DATA_VALID_PARITY, 'ACCEPT']);
    cases.push([model, options, I.DATA_MISSING, 'REJECT']);
    cases.push([model, options, I.SYNC_ERROR, 'REJECT']);
    if (has('STATUS')) {
      cases.push([model, options, I.STATUS_MISSING, 'REJECT']);
      cases.push([model, options, I.STATUS_ERROR, 'REJECT']);
    }
  }
  for (const code of Object.keys(mil.NO_DATA_MODE_CODES).map(Number)) {
    cases.push([mil.MODELS.MODE_SYNC, { modeCode: code }, I.NONE, 'ACCEPT']);
    cases.push([mil.MODELS.MODE_SYNC, { modeCode: code }, I.COMMAND_PARITY, 'REJECT']);
    cases.push([mil.MODELS.MODE_SYNC, { modeCode: code }, I.STATUS_MISSING, 'REJECT']);
  }
  for (const [model, options, fault, expected] of cases) {
    const base = mil.makeMessage(model, { ...options, data: [0x1234, 0x55aa] });
    const r = mil.evaluateScenario(mil.injectFault(base, I.NONE), mil.injectFault(base, fault));
    assert.equal(r.result.verdict, expected, `${model} ${JSON.stringify(options)} ${fault}: ${r.result.errors}`);
    if (fault === I.DATA_VALID_PARITY) assert.equal(r.missed, true, '조용한 오류는 미검출로 표시');
  }
  // 브로드캐스트에는 Status 응답이 없다
  assert.equal(mil.makeMessage(mil.MODELS.BROADCAST, {}).words.some(w => w.kind === 'STATUS'), false);
  assert.equal(
    mil.makeMessage(mil.MODELS.MODE_SYNC, { modeCode: 1, broadcast: true }).words.some(w => w.kind === 'STATUS'),
    false
  );
});
