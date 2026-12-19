// 동작 기록기: RS-232 실습(modules/rs232/uart-lab.js)과 AIS Radar(modules/ais/radar.js)를
// 브라우저처럼 같은 순서로 불러, 가짜 화면(document·canvas·지도) 위에서 정해진 시나리오를 돌린다.
// 코드가 화면에 한 일(함수 호출, 값 쓰기)과 돌려준 값을 순서대로 기록하고 그 지문(SHA-256)을 만든다.
//
// 왜 필요한가: 예전에는 "원본과 코드 글자가 같은가"로 이 두 파일을 지켰다. 코드를 읽기 쉽게 정리하면
// 글자는 바뀌므로, 이제는 "정리 전과 똑같이 동작하는가"를 본다. 정리 전 코드로 만든 기록이
// tests/reference/rs232-ais-golden.json 이고, tests/rs232-ais-behaviour.test.mjs 가 지금 코드와 비교한다.
//
// 기록을 다시 만들기(동작을 일부러 바꿨을 때만): node tests/rs232-ais-behaviour.mjs --write
import vm from 'node:vm';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { rs232Silent } from '../modules/common/silent-fault.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
export const GOLDEN = new URL('reference/rs232-ais-golden.json', import.meta.url);
const SCRIPTS = ['modules/rs232/uart-lab.js', 'modules/ais/radar.js', 'ui/shell.js'];
const PATH = Symbol('path');
const OPERATION_LIMIT = 3_000_000; // 무한 반복 방지

// 가짜 화면 요소가 돌려주는 기본값. 브라우저와 똑같을 필요는 없고, 정리 전후에 똑같기만 하면 된다.
const NUMBERS = { width: 800, height: 200, clientWidth: 800, clientHeight: 200, offsetWidth: 800, offsetHeight: 200, scrollHeight: 0, scrollTop: 0, length: 0, childElementCount: 0, selectedIndex: 0 };
const NULLS = new Set(['firstChild', 'lastChild', 'parentNode', 'parentElement', 'nextSibling', 'previousSibling', 'firstElementChild', 'lastElementChild', 'then', 'onload', 'onerror']);
const TEXTS = new Set(['value', 'textContent', 'innerHTML', 'innerText', 'className', 'id', 'src', 'href', 'title']);

export function createWorld(initialValues) {
  const log = [];
  const cache = new Map();
  const timers = [];
  const storage = new Map();
  let created = 0;
  let clock = 1_000_000;

  const note = entry => {
    if (log.length >= OPERATION_LIMIT) throw new Error('operation limit');
    log.push(entry);
  };
  const show = (value, depth = 0) => {
    if (value?.[PATH]) return `[${value[PATH]}]`;
    if (typeof value === 'function') return 'fn';
    if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value);
    if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? String(value);
    if (depth > 3) return '{…}';
    if (Array.isArray(value)) return `[${value.slice(0, 200).map(v => show(v, depth + 1)).join(',')}${value.length > 200 ? ',…' + value.length : ''}]`;
    if (value instanceof Map || value instanceof Set) return `${value.constructor.name}(${value.size})`;
    return `{${Object.keys(value).slice(0, 60).map(k => `${k}:${show(value[k], depth + 1)}`).join(',')}}`;
  };

  // 호출 결과로 돌려줄 특별한 값들 (요소 찾기, 새 요소 만들기 등)
  function callResult(path, args) {
    const name = path.slice(path.lastIndexOf('.') + 1);
    if (name === 'getElementById') return element(`#${args[0]}`);
    if (name === 'querySelector') return element(`$${args[0]}`);
    if (['querySelectorAll', 'getElementsByClassName', 'getElementsByTagName', 'getElementsByName'].includes(name)) return [];
    if (name === 'createElement' || name === 'createElementNS') return element(`<${args.at(-1)}>${++created}`);
    if (['contains', 'hasAttribute', 'matches', 'hasFocus'].includes(name)) return false;
    if (['getAttribute', 'closest', 'getLayer', 'getSource', 'getTerrain'].includes(name)) return null;
    if (name === 'getBoundingClientRect') return { left: 0, top: 0, width: 800, height: 200, right: 800, bottom: 200, x: 0, y: 0 };
    if (name === 'measureText') return { width: String(args[0]).length * 7 };
    if (name === 'getContext') return element(`${path}(${args[0]})`);
    return element(`${path}()`);
  }

  // 무엇이든 받아 주는 가짜 객체: 쓴 값은 기억하고, 부른 함수와 쓴 값은 기록한다.
  function element(path) {
    if (cache.has(path)) return cache.get(path);
    const store = Object.create(null);
    if (path.startsWith('#') && path.slice(1) in initialValues) store.value = String(initialValues[path.slice(1)]);
    const proxy = new Proxy(function () {}, {
      get(_target, key) {
        if (key === PATH) return path;
        if (key === Symbol.toPrimitive) return hint => (hint === 'number' ? NaN : `[${path}]`);
        if (typeof key === 'symbol') return undefined;
        if (key in store) return store[key];
        if (key === 'toString' || key === 'toJSON') return () => `[${path}]`;
        if (key in NUMBERS) return NUMBERS[key];
        if (NULLS.has(key)) return null;
        if (TEXTS.has(key)) return '';
        if (key === 'children' || key === 'childNodes') return [];
        if (key === 'checked' || key === 'disabled' || key === 'hidden') return false;
        return element(`${path}.${key}`);
      },
      set(_target, key, value) {
        store[key] = value;
        note(`${path}.${String(key)}=${show(value)}`);
        return true;
      },
      apply(_target, _self, args) {
        note(`${path}(${args.map(a => show(a)).join(',')})`);
        return callResult(path, args);
      },
      construct(_target, args) {
        note(`new ${path}(${args.map(a => show(a)).join(',')})`);
        return element(`new ${path}#${++created}`);
      }
    });
    cache.set(path, proxy);
    return proxy;
  }

  const schedule = (kind, callback, delay) => {
    const id = timers.length + 1;
    timers.push({ id, kind, callback, at: clock + (Number(delay) || 0), done: false });
    note(`${kind}(${delay ?? ''})`);
    return id;
  };
  const sandbox = {
    document: element('document'),
    maplibregl: element('maplibregl'),
    navigator: element('navigator'),
    location: element('location'),
    fetch: element('fetch'),
    console: { log: (...a) => note(`console.log(${a.map(x => show(x)).join(',')})`), warn: (...a) => note(`console.warn(${a.map(x => show(x)).join(',')})`), error: (...a) => note(`console.error(${a.map(x => show(x)).join(',')})`), info() {}, debug() {} },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, String(v)); note(`localStorage.setItem(${k},${v})`); }, removeItem: k => storage.delete(k) },
    requestAnimationFrame: cb => schedule('raf', cb, 16),
    cancelAnimationFrame: id => { const t = timers.find(x => x.id === id); if (t) t.done = true; note(`cancelAnimationFrame(${id})`); },
    setTimeout: (cb, ms) => schedule('timeout', cb, ms),
    clearTimeout: id => { const t = timers.find(x => x.id === id); if (t) t.done = true; },
    setInterval: (cb, ms) => schedule('interval', cb, ms),
    queueMicrotask: cb => schedule('microtask', cb, 0),
    clearInterval: id => { const t = timers.find(x => x.id === id); if (t) t.done = true; },
    performance: { now: () => clock },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: el => element(`getComputedStyle(${show(el)})`),
    ResizeObserver: class { observe() {} disconnect() {} },
    __clock: () => clock,
    __seed: 12345
  };
  const context = vm.createContext(sandbox);
  // 브라우저처럼 window가 전역이 되게 하고, 시간과 난수를 고정한다.
  vm.runInContext(`globalThis.window = globalThis; globalThis.self = globalThis;
    const RealDate = Date;
    globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [__clock()])); } static now() { return __clock(); } };
    Math.random = () => ((__seed = (__seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    window.addEventListener = () => {}; window.removeEventListener = () => {}; window.devicePixelRatio = 1;`, context);
  for (const file of SCRIPTS) vm.runInContext(read(file), context, { filename: file });

  return {
    context,
    log,
    // 페이지 안에서 코드 실행 (스크립트의 let 변수는 전역 객체 속성이 아니라서 이렇게 읽고 쓴다)
    run: code => vm.runInContext(code, context),
    element,
    show,
    // 시간을 ms만큼 흘리며 그 사이에 예정된 타이머·애니메이션을 순서대로 실행한다.
    advance(ms, stepMs = 16) {
      const end = clock + ms;
      while (clock < end) {
        clock = Math.min(end, clock + stepMs);
        for (const t of timers.filter(x => !x.done && x.at <= clock)) {
          if (t.kind === 'interval') t.at = clock + 1000; else t.done = true;
          try { t.callback(clock); } catch (e) { note(`!${t.kind} ${e.message}`); }
        }
      }
    },
    dropTimers() { for (const t of timers) t.done = true; },
    set(id, value) { element(`#${id}`).value = String(value); }
  };
}

const CONFIGS = [{}, { connected: false }, { txDataBits: 7, rxDataBits: 7 }, { txParity: 'Even', rxParity: 'Even' }, { txParity: 'Odd', rxParity: 'Odd' }, { rxBaud: 4800 }, { rxBaud: 19200 }, { rxParity: 'Even' }, { txStopBits: 2, rxStopBits: 2 }, { rxDataBits: 7 }, { txDataBits: 7 }];
const DEFAULTS = { txBaud: 9600, rxBaud: 9600, txDataBits: 8, rxDataBits: 8, txParity: 'None', rxParity: 'None', txStopBits: 1, rxStopBits: 1, txDataInput: '0x43', streamSpeedSelect: 1, aisSpeedSelect: 1, txSilentFault: 'NONE' };
const firstLines = (path, n) => read(path).split('\n').slice(0, n).join('\n');

// 각 시나리오: 새 세상에서 시작해 단계를 실행한다. 단계가 던진 오류도 기록의 일부다.
const SCENARIOS = {
  'uart-byte-matrix': w => {
    for (const byte of [0, 1, 0x43, 0x80, 0xc3, 0xff]) for (const config of CONFIGS) {
      for (const [k, v] of Object.entries({ ...DEFAULTS, ...config })) if (k !== 'connected') w.set(k, v);
      w.run(`isCableConnected = ${config.connected !== false}`);
      w.step(`send 0x${byte.toString(16)} ${JSON.stringify(config)}`, () => w.context.executeTransmissionInternal(byte, null));
      w.dropTimers();
    }
  },
  'uart-waveform-sweep': w => {
    w.run('isCableConnected = true');
    for (const byte of [0x43, 0xc3]) {
      w.step(`send 0x${byte.toString(16)}`, () => w.context.executeTransmissionInternal(byte, null));
      w.advance(700);
    }
    w.step('renderWaveformFrame 0.5', () => w.context.renderWaveformFrame(0.5));
    w.step('drawFloatingWaveform', () => w.context.drawFloatingWaveform());
    w.step('drawEmptyCanvas', () => w.context.drawEmptyCanvas());
    w.step('appDrawVerifiedUartFrame', () => w.context.appDrawVerifiedUartFrame({ intervals: [{ start: 0, end: 104, level: 0 }, { start: 104, end: 936, level: 1 }], totalTime: 1040, samples: [{ t: 52, v: 0 }], offline: true }));
    w.step('appRestoreUartScope', () => w.context.appRestoreUartScope());
    w.step('appSyncUartScope', () => w.context.appSyncUartScope());
    w.step('resizeAllCanvases', () => w.context.resizeAllCanvases());
  },
  'uart-typed-input-and-silent-errors': w => {
    w.run('isCableConnected = true');
    for (const mode of ['NONE', 'MSB_LOSS', 'TWO_BIT']) for (const parity of ['None', 'Even']) {
      w.context.appRs232SilentFault = byte => rs232Silent(byte, mode, 8);
      for (const [k, v] of Object.entries({ ...DEFAULTS, txParity: parity, rxParity: parity })) w.set(k, v);
      for (const text of ['0x43', '67', '0b01000011', "'C'", 'C', 'Hi', '0x43 0x44', '0xC3', 'xyz', '', '256', 'P1000011']) {
        w.set('txDataInput', text);
        w.step(`type ${JSON.stringify(text)} ${mode} ${parity}`, () => w.context.executeTransmission());
        w.dropTimers();
      }
    }
  },
  'uart-controls-and-helpers': w => {
    for (const v of ['0x43', '67', '0b0101', "'A'", 'Z', '0xZZ', '-1', '300', ' 12 ', 'P1P0']) w.step(`parseInputDataStrict ${JSON.stringify(v)}`, () => w.context.parseInputDataStrict(v));
    for (const d of [0, 0x43, 0xff]) for (const bits of [7, 8]) for (const p of ['None', 'Even', 'Odd']) w.step(`computeParity ${d} ${bits} ${p}`, () => w.context.computeParity(d, bits, p));
    for (const config of CONFIGS) {
      for (const [k, v] of Object.entries({ ...DEFAULTS, ...config })) if (k !== 'connected') w.set(k, v);
      w.step(`badge ${JSON.stringify(config)}`, () => w.context.updateLiveFrameSpecBadge());
    }
    w.step('cable on', () => w.context.toggleCableConnection());
    w.step('cable off', () => w.context.toggleCableConnection());
    w.step('applyRsCableConnection true', () => w.context.applyRsCableConnection(true));
    w.step('mode stream', () => w.context.setInputMode('stream'));
    w.step('stream play', () => w.context.toggleStreamPlayPause());
    w.step('stream speed', () => w.context.updateStreamSpeed());
    w.step('stream stop', () => w.context.stopStreamPlayback());
    w.step('stream reset', () => w.context.resetStreamPlayback());
    w.step('syncStreamUi', () => w.context.syncStreamUi({ fileName: 'a.csv', progress: 0.5, playing: true }));
    w.step('appSelectRs232StreamKind', () => w.context.appSelectRs232StreamKind('AIS'));
    w.step('syncAisStreamUi', () => w.context.syncAisStreamUi());
    w.step('paintAisLinkObserver', () => w.context.paintAisLinkObserver(true));
    w.step('appUpdateFlightRxStatus', () => w.context.appUpdateFlightRxStatus({ byteValue: 0x43, accepted: true, frameIndex: 3 }));
    w.step('flight mode?', () => [w.context.isFlightStreamModeActive(), w.context.isGatewayStreamModeActive()]);
    w.step('mode manual', () => w.context.setInputMode('manual'));
    w.step('snapshot', () => w.context.snapshotManualRs232Status());
    w.step('restore', () => w.context.restoreManualRs232Status());
    w.step('addTerminalLog', () => w.context.addTerminalLog('TAG', 'message', 'fail'));
    w.step('clearResults', () => w.context.clearResults());
  },
  'ais-csv-parse': w => {
    for (const [name, text] of [
      ['ais_demo', read('verification/fixtures/ais_demo.csv')],
      ['denmark-300', firstLines('verification/fixtures/Denmark_AIS_Routes_2026_10_16_24H.csv', 300)],
      ['rs232-lab-200', firstLines('diagnostic-fixtures/RS232_AIS_ERROR_MIX.csv', 200)],
      ['quotes-and-crlf', '﻿#MMSI,Name\r\n"123456789","A ""quoted"", name"\r\n\r\n987654321,"multi\nline"\n'],
      ['empty', '']
    ]) w.step(`parse ${name}`, () => w.context.parseUniversalCsv(text));
    for (const s of ['2026-11-09 00:00:00', '09/11/2026 00:00:00', '1700000000', 'bad', '']) w.step(`time ${s}`, () => w.context.parseAisTimestamp(s));
    for (const m of ['440123456', '219033013', '636091234', '123']) w.step(`flag ${m}`, () => [w.context.getFlagByMmsi(m), w.context.getVesselColor(m)]);
    w.step('distance', () => w.context.distanceKm({ lat: 35, lon: 129 }, { lat: 35.1, lon: 129.1 }));
    w.step('continuous', () => [w.context.isContinuousTrack({ t: 0, lat: 35, lon: 129 }, { t: 60000, lat: 35.01, lon: 129.01 }), w.context.isContinuousTrack({ t: 0, lat: 35, lon: 129 }, { t: 60000, lat: 40, lon: 129 })]);
  },
  'ais-replay-demo-and-controls': w => replay(w, read('verification/fixtures/ais_demo.csv'), 'ais_demo.csv'),
  'ais-replay-denmark': w => replay(w, firstLines('verification/fixtures/Denmark_AIS_Routes_2026_10_16_24H.csv', 400), 'Denmark_AIS_Routes_2026_10_16_24H.csv'),
  // 걸러져야 하는 행과 경계값 행: MMSI 9자리 아님, 위도 84.9/85/85.1, 경도 180/180.1, 0/0, 시간 오류, 빈 값, 같은 선박 연속·급점프
  'ais-replay-edge-rows': w =>
    replay(
      w,
      [
        'mmsi,timestamp,lat,lon,sog,cog,heading,name,length,width',
        '12345678,2026-11-09 00:00:00,35,129,1,1,1,SHORT,10,2',
        '440000001,2026-11-09 00:00:00,84.9,10,1,1,,NORTH,,',
        '440000002,2026-11-09 00:00:00,85,10,1,1,1,EDGE,1,1',
        '440000003,2026-11-09 00:00:00,85.1,10,1,1,1,TOO NORTH,1,1',
        '440000004,2026-11-09 00:00:00,10,180,1,1,1,DATELINE,1,1',
        '440000005,2026-11-09 00:00:00,10,180.1,1,1,1,BAD LON,1,1',
        '440000006,2026-11-09 00:00:00,0,0,1,1,1,NULL ISLAND,1,1',
        '440000009,2026-11-09 00:00:00,0,10,1,1,1,EQUATOR,1,1',
        '440000010,2026-11-09 00:00:00,10,0,1,1,1,GREENWICH,1,1',
        '440000007,not a time,10,10,1,1,1,BAD TIME,1,1',
        '440000008,2026-11-09 00:00:00,,10,1,1,1,NO LAT,1,1',
        '440000001,2026-11-09 00:00:10,84.8,10.1,2,90,90,NORTH,,',
        '440000001,2026-11-09 00:00:20,60,40,2,90,90,NORTH,,',
        '440000004,2026-11-09 00:00:05,-10,-180,3,180,,DATELINE,300,40'
      ].join('\n'),
      'edge.csv'
    ),
  'ais-map-controls': w => {
    w.step('initMapLibre', () => w.context.initMapLibre());
    w.step('installAisMapLayers', () => w.context.installAisMapLayers());
    for (const p of ['globe', 'port', 'ships3d', 'port']) w.step(`projection ${p}`, () => w.context.setMapProjection(p, false));
    w.step('satellite on', () => w.context.toggleSatelliteLayer());
    w.step('satellite off', () => w.context.toggleSatelliteLayer());
    w.step('terrain on', () => w.context.toggle3DTerrain());
    w.step('terrain off', () => w.context.toggle3DTerrain());
    w.step('saveMapTilerKey', () => w.context.saveMapTilerKey('test-key'));
    w.step('showAisMapStatus', () => w.context.showAisMapStatus('status'));
    w.step('showAisCoordinateFallback', () => w.context.showAisCoordinateFallback('blocked'));
    w.step('recoverAisBasemap', () => w.context.recoverAisBasemap('error'));
    w.step('retryAisBasemap', () => w.context.retryAisBasemap());
    w.step('watchAisBasemap', () => w.context.watchAisBasemap());
    w.step('radarNotice', () => w.context.radarNotice('notice', 'k'));
    w.step('ship3d', () => w.context.generateShip3DParts('440123456', 'DEMO', 'KR', '#ff0000', 129.04, 35.08, 110, 20, 45, 'Cargo'));
    w.advance(3000, 50);
  }
};

function replay(w, text, name) {
  w.run('isCableConnected = true');
  w.step('initMapLibre', () => w.context.initMapLibre());
  w.step('load', () => w.context.appLoadHubAIS(text, name, 'dataset-1'));
  w.step('play', () => w.context.toggleAisPlayPause());
  w.advance(15000, 50);
  w.set('aisSpeedSelect', 10);
  w.step('speed', () => w.context.updateAisSpeed());
  w.advance(10000, 50);
  w.step('seek 50', () => w.context.handleAisSeek(50));
  w.advance(3000, 50);
  const first = w.run('[...aisShips.keys()][0]');
  w.step('select ship', () => w.context.selectAisShip(first));
  w.step('detail', () => w.context.updateAisDetailPanel());
  w.step('filter', () => w.context.filterAisVesselList('2'));
  w.step('hide one', () => w.context.toggleAisVesselVisibility(first, false));
  w.step('select none', () => w.context.toggleSelectAllAisVessels(false));
  w.step('select all', () => w.context.toggleSelectAllAisVessels(true));
  w.step('fit', () => w.context.fitToAisBounds());
  w.step('trail off', () => w.context.toggleAisTrail(false));
  w.step('labels off', () => w.context.toggleAisLabel(false));
  w.step('render', () => w.context.renderAisState(true));
  w.step('state while playing', () => w.run('({ ships: aisShips.size, received: aisReceivedMap.size, visible: aisVisibleSet.size, packets: aisPackets.length, next: aisNextPacketIdx })'));
  w.step('pause', () => w.context.toggleAisPlayPause());
  w.step('stop', () => w.context.stopAisStream());
  w.step('reset', () => w.context.resetAisStream());
  w.step('state', () => w.run('({ ships: aisShips.size, received: aisReceivedMap.size, visible: aisVisibleSet.size, packets: aisPackets.length, next: aisNextPacketIdx })'));
}

export function runScenario(name) {
  const world = createWorld(DEFAULTS);
  world.step = (label, action) => {
    world.log.push(`> ${label}`);
    try {
      world.log.push(`= ${world.show(action())}`);
    } catch (error) {
      world.log.push(`! ${error.message}`);
    }
  };
  SCENARIOS[name](world);
  return {
    operations: world.log.length,
    sha256: createHash('sha256').update(world.log.join('\n')).digest('hex'),
    errors: world.log.filter(l => l.startsWith('!')).length,
    tail: world.log.slice(-8).map(l => l.slice(0, 160)),
    log: world.log
  };
}
export const scenarioNames = Object.keys(SCENARIOS);
/** 세 일반 스크립트를 가짜 화면에 불러 둔 세상 (함수 소스를 꺼낼 때 사용). */
export const loadClassicScripts = () => createWorld(DEFAULTS);

if (process.argv.includes('--write')) {
  const golden = {};
  for (const name of scenarioNames) {
    const { log, ...summary } = runScenario(name);
    golden[name] = summary;
    console.log(name, summary.operations, 'records,', summary.errors, 'step errors');
  }
  writeFileSync(GOLDEN, JSON.stringify(golden, null, 1) + '\n');
}
if (process.argv.includes('--dump')) {
  const name = process.argv[process.argv.indexOf('--dump') + 1];
  console.log(runScenario(name).log.join('\n'));
}
