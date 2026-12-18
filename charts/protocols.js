// Data Hub charts: which signals each protocol CSV offers and how to read them (CAN via DBC, RS-232 AIS fields).
import { messages, fieldMap, encode, decode } from '../flight-gateway/gateway/dbc-codec.js';
import { decimate, numeric, domainsOf } from './series.js';
export function protocolSource(mode) {
  return (
    {
      CSV_REPLAY: '오프라인 CSV 재생',
      SOFTWARE_SIMULATION: '소프트웨어 시뮬레이션',
      SYNTHETIC: '합성 시험 데이터',
      LOOPBACK: '루프백 · 물리 계측 여부 별도',
      PHYSICAL: '실제 통신 · 계측 증거 확인 전'
    }[mode] ?? '출처 확인 전'
  );
}
export const signalUnits = {
  ROLL: '°',
  PITCH: '°',
  YAW: '°',
  HEADING: '°',
  AIRSPEED: 'm/s',
  GROUNDSPEED: 'm/s',
  CLIMB: 'm/s',
  THROTTLE: '%',
  ALT_MSL: 'm',
  ALT_REL: 'm',
  LAT: '°',
  LON: '°',
  BATT_V: 'V',
  BATT_A: 'A',
  BATT_PCT: '%',
  GPS_SATS: '개',
  COUNTER: '순번'
};
export function canSeries(snapshot, signal = 'ROLL') {
  const frames = snapshot?.frames ?? [],
    points = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.delivered !== true || !f.values || !numeric(f.values[signal])) continue;
    points.push({
      x: Number(f.timeUs ?? f.endUs ?? 0) / 1e6,
      y: Number(f.values[signal]),
      row: i + 1,
      raw: f,
      id: f.id
    });
  }
  return {
    ...domainsOf(points),
    series: points.length
      ? [
          {
            id: signal,
            name:
              signal +
              ' · ID ' +
              [...new Set(points.map(p => p.id))]
                .map(id => '0x' + Number(id).toString(16).toUpperCase())
                .join('/'),
            connect: true,
            points: decimate(points)
          }
        ]
      : [],
    total: frames.length,
    matched: points.length,
    shown: Math.min(points.length, 1200),
    excluded: frames.length - points.length,
    filtered: 0,
    xLabel: '수신 세션 시각 (s)',
    yLabel: signal + ' (' + (signalUnits[signal] ?? '단위 확인 전') + ')',
    source: 'SOFTWARE_SIMULATION',
    windowText: '현재 수신 세션의 최근 최대 5,000프레임 · 검증된 버스 비트열을 DBC로 해석',
    warning: points.length
      ? ''
      : '표시할 CAN 신호 없음 · 검증된 CAN 수신 프레임과 DBC 신호가 필요합니다.',
    session: snapshot?.session_id ?? '미연결'
  };
}
export function flightSeries(d, signal = 'roll_deg') {
  const points = [];
  for (let i = 0; i < d.records.length; i++) {
    const r = d.records[i];
    if (d.validRows?.[i] === false || !numeric(r.t_s) || !numeric(r[signal])) continue;
    points.push({
      x: Number(r.t_s),
      y: Number(r[signal]),
      row: d.rowNumbers?.[i] ?? i + 2,
      raw: r
    });
  }
  points.sort((a, b) => a.x - b.x || a.row - b.row);
  const unit = /deg$/.test(signal)
    ? '°'
    : /mps$/.test(signal)
      ? 'm/s'
      : /_m$/.test(signal)
        ? 'm'
        : /_pct$/.test(signal)
          ? '%'
          : signal === 'batt_v'
            ? 'V'
            : signal === 'batt_a'
              ? 'A'
              : '값';
  return {
    ...domainsOf(points),
    series: [{ id: signal, name: signal, connect: true, points: decimate(points) }],
    matched: points.length,
    shown: Math.min(points.length, 1200),
    total: d.records.length,
    excluded: d.records.length - points.length,
    filtered: 0,
    xLabel: '기록 경과 시각 (s)',
    yLabel: signal + ' (' + unit + ')',
    source: 'CSV_REPLAY',
    warning: points.length ? '' : '유효한 Flight 수치 기록이 없습니다.'
  };
}

// Read-only, deterministic Flight CSV -> virtual CAN DBC projection. No frame is
// transmitted and no CAN receiver/ACK/CRC measurement is asserted.
export function flightCanPreviewSeries(dataset, signal = 'ROLL') {
  let owner = null,
    field = null;
  for (const [id, map] of Object.entries(fieldMap)) {
    if (map[signal] && messages[id]) {
      owner = Number(id);
      field = map[signal];
      break;
    }
  }
  if (!field)
    return {
      ...domainsOf([]),
      series: [],
      warning: '해당 CAN 신호는 Flight CSV 매핑에 없습니다.',
      source: 'SOFTWARE_SIMULATION'
    };
  const points = [];
  let excluded = 0;
  for (let i = 0; i < dataset.records.length; i++) {
    const row = dataset.records[i];
    if (dataset.validRows?.[i] === false || !numeric(row.t_s) || !numeric(row[field])) {
      excluded++;
      continue;
    }
    try {
      // Encode and decode through the project DBC codec rather than plotting an
      // unverified label as if it had been received from the CAN controller.
      const input = {};
      for (const [key, column] of Object.entries(fieldMap[owner])) input[key] = row[column];
      if (owner === 32) input.AIRSPEED_VALID = Number(row.airspeed_mps) > 0 ? 1 : 0;
      const bytes = encode(owner, input),
        values = decode(owner, bytes),
        y = values[signal];
      if (!Number.isFinite(y)) throw Error('invalid decoded value');
      points.push({
        x: Number(row.t_s),
        y,
        row: dataset.rowNumbers?.[i] ?? i + 2,
        raw: {
          source: 'FLIGHT_CSV_DBC_DERIVED_NOT_RECEIVED',
          field,
          source_value: row[field],
          can_id: '0x' + owner.toString(16).toUpperCase(),
          encoded_hex: bytes
            .map(b => b.toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase(),
          decoded_value: y
        }
      });
    } catch {
      excluded++;
    }
  }
  const graph = domainsOf(points);
  return {
    ...graph,
    series: points.length
      ? [
          {
            id: signal,
            name: signal + ' · 0x' + owner.toString(16).toUpperCase() + ' · DBC 파생',
            connect: true,
            points: decimate(points)
          }
        ]
      : [],
    matched: points.length,
    shown: Math.min(points.length, 1200),
    total: dataset.records.length,
    excluded,
    filtered: 0,
    xLabel: 'Flight CSV 경과 시각 (s)',
    yLabel: signal + ' (' + (signalUnits[signal] ?? '단위 확인 전') + ')',
    source: 'SOFTWARE_SIMULATION',
    windowText:
      'Flight 원본 → DBC encode/decode 재구성 · 실제 CAN 수신·ACK·wire CRC·게이트웨이 송신 검증 아님',
    warning: points.length ? '' : 'DBC로 재구성할 수 있는 유효한 Flight 데이터가 없습니다.',
    session: '미전송 Flight CSV 프리뷰'
  };
}

// Raw, read-only CSV plots. A file preview is NOT a received UART/CAN session.
// Keep source order instead of sorting intentionally corrupted timestamp fields.
// One AIS sentence = one source row: $AIS,<15 AIS fields>*HH. Plotted per sentence in receive order (all ships).
export const RS232_AIS_SIGNALS = { sog: 5, cog: 6, heading: 7, latitude: 3, longitude: 4 };
export function rs232CsvSeries(dataset, signal = 'sog') {
  const slot = RS232_AIS_SIGNALS[signal];
  if (!slot) return { ...domainsOf([]), series: [], warning: '지원하는 AIS 항목이 없습니다.' };
  const points = [];
  let invalid = 0;
  const xor = str => [...str].reduce((value, c) => value ^ c.charCodeAt(0), 0);
  for (let i = 0; i < dataset.records.length; i++) {
    const row = dataset.records[i],
      sentence = String(row.sentence ?? ''),
      match = /^\$([^*]+)\*([0-9a-f]{2})$/i.exec(sentence);
    if (dataset.validRows?.[i] === false || !match) {
      invalid++;
      continue;
    }
    const args = match[1].split(',');
    if (
      args.length !== 16 ||
      args[0] !== 'AIS' ||
      xor(match[1]) !== parseInt(match[2], 16) ||
      !numeric(args[slot])
    ) {
      invalid++;
      continue;
    }
    points.push({
      x: i + 1,
      y: Number(args[slot]),
      row: dataset.rowNumbers?.[i] ?? i + 2,
      raw: { source: 'CSV_RECORDED_ASCII_AIS', sentence, field: signal, value: args[slot] }
    });
  }
  return {
    ...domainsOf(points),
    series: points.length
      ? [
          {
            id: signal,
            name: 'AIS ' + signal + ' · CSV 문장 필드',
            connect: true,
            points: decimate(points)
          }
        ]
      : [],
    matched: points.length,
    total: dataset.records.length,
    excluded: invalid,
    filtered: 0,
    xLabel: '원본 메시지 순번',
    yLabel:
      signal +
      ' (' +
      (signal === 'heading' || signal === 'roll' || signal === 'yaw' || signal === 'pitch'
        ? '°'
        : '단위 확인 전') +
      ')',
    source: 'CSV_REPLAY',
    windowText: '원본 ATT 문장의 유효한 체크섬 및 숫자 필드만 표시 · 실제 UART 수신·계측 아님',
    warning: points.length ? '' : '현재 CSV에서 유효한 ATT 수치가 없습니다.'
  };
}
export function canRawCsvSeries(dataset, signal = 'DLC') {
  const points = [];
  let invalid = 0;
  for (let i = 0; i < dataset.records.length; i++) {
    const r = dataset.records[i],
      raw = String(r.data_hex ?? '').replace(/\s/g, '');
    const id = String(r.can_id ?? '');
    const parsed = /^(?:0x)?[0-9a-f]{1,8}$/i.test(id) ? parseInt(id.replace(/^0x/i, ''), 16) : NaN;
    let value = NaN;
    if (signal === 'ID') value = parsed;
    else if (signal === 'DLC') value = Number(r.dlc);
    else if (/^BYTE[0-7]$/.test(signal)) {
      const index = Number(signal.slice(-1));
      if (/^(?:[a-f0-9]{2})*$/i.test(raw) && raw.length >= 2 * (index + 1))
        value = parseInt(raw.slice(index * 2, index * 2 + 2), 16);
    }
    if (
      dataset.validRows?.[i] === false ||
      !Number.isFinite(value) ||
      (signal === 'ID' && value > 2047) ||
      value < 0
    ) {
      invalid++;
      continue;
    }
    points.push({
      x: i + 1,
      y: value,
      row: dataset.rowNumbers?.[i] ?? i + 2,
      raw: {
        source: 'CSV_RECORDED_CAN_FRAME_FIELDS',
        id: r.can_id,
        dlc: r.dlc,
        data_hex: r.data_hex,
        field: signal,
        value
      }
    });
  }
  return {
    ...domainsOf(points),
    series: points.length
      ? [{ id: signal, name: signal + ' · 원본 CAN CSV', connect: false, points: decimate(points) }]
      : [],
    matched: points.length,
    total: dataset.records.length,
    excluded: invalid,
    filtered: 0,
    xLabel: '원본 프레임 순번',
    yLabel:
      signal === 'DLC'
        ? 'DLC (byte)'
        : signal === 'ID'
          ? '11-bit CAN ID (decimal)'
          : signal + ' (0–255)',
    source: 'CSV_REPLAY',
    windowText: '원본 CAN 필드 및 DATA 바이트만 그래프화 · DBC 신호값/physical CRC/ACK 아님',
    warning: points.length ? '' : '이 열의 유효한 CAN 원본값이 없습니다.'
  };
}
