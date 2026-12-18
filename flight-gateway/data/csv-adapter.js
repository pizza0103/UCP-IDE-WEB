// One place that turns any protocol log CSV into the canonical columns each protocol's checks read.
// Column names are matched through a synonym table, then each candidate column's values are tested
// against the field's pattern; when names do not help, values alone decide. A file that already has
// the canonical columns is returned byte-for-byte (the project fixtures and their SHA stay untouched).
// Recognition is automatic: exact names, then names with a unit or index ("ID (hex)", "Command Word 1"), then
// values alone. The mapping form in Data Hub is only a fallback when nothing fits.
import { parseCSV } from './data-hub.js';

export const PROTOCOLS = ['RS-232', 'CAN', 'ARINC 429', 'MIL-STD-1553B'];
const key = s =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const cell = v => String(v ?? '').trim();
const present = v => {
  const s = cell(v);
  return s !== '' && !/^(n\/a|na|null|none|-)$/i.test(s);
};
const isNum = v => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cell(v));
const isTime = v =>
  isNum(v) || /^\(?\d+\.\d+\)?$/.test(cell(v)) || /^\d{1,4}[-/:]\d{1,2}[-/:T ]?\d/.test(cell(v));
const isHex = v => /^(0x)?[0-9a-f]+$/i.test(cell(v));
const hexBytes = v => {
  const s = cell(v)
    .replace(/0x/gi, '')
    .replace(/[\s:,_-]/g, '');
  return /^([0-9a-f]{2})*$/i.test(s) ? s.toUpperCase() : null;
};
const intIn = (lo, hi) => v => /^\d+$/.test(cell(v)) && +cell(v) >= lo && +cell(v) <= hi;
const word32 = v => /^(0x)?[0-9a-f]{8}$/i.test(cell(v)) || /^[01]{32}$/.test(cell(v));
const word16 = v => /^(0x)?[0-9a-f]{1,4}$/i.test(cell(v));
const TIME = [
  'timestamp',
  'time',
  'timeoffset',
  'timetag',
  'timestamps',
  'ts',
  't',
  'tods',
  'tod',
  'times',
  'timesec',
  'timeseconds',
  'seconds',
  'datetime',
  'date',
  'elapsed',
  'elapsedtime',
  'timesecondsrelative',
  'timems',
  'timeus',
  'relativetime',
  'abstime',
  'timestampms',
  'timestampus',
  'tsec'
];

// Value-only rules for files that DO have a header the names did not match. They must be stricter than
// `test`, or ordinary tables (weather, prices) would be read as bus logs.
const STRICT = {
  sentence: v => /^[$!]|\*[0-9a-f]{2}$|,.*,/i.test(cell(v)),
  data_hex: v => hexBytes(v) !== null && /[a-f]|\s|^0x/i.test(cell(v)),
  raw_hex: word32,
  command_word: v => /^(0x)?[0-9a-f]{4}$/i.test(cell(v))
};
// Header with a unit or index after a known name: "ID (hex)" -> idhex, "Command Word 1" -> commandword1.
const UNIT = /^(hex|oct|octal|dec|bin|ms|us|s|sec|raw|no|num|value|\d{1,2})$/;
const nameFits = (k, name) =>
  k === name ||
  (k.startsWith(name) && UNIT.test(k.slice(name.length))) ||
  (name.length >= 6 && k.includes(name));
// Canonical field -> {names: synonyms (most specific first), test: value pattern, need: required}
export const SCHEMAS = {
  'RS-232': {
    sentence: {
      need: true,
      names: [
        'sentence',
        'nmea',
        'nmeasentence',
        'message',
        'msg',
        'line',
        'rawline',
        'payload',
        'ascii',
        'text',
        'data',
        'raw',
        'frame',
        'string',
        'record'
      ],
      test: v => /[^0-9a-f\s:x.,-]/i.test(cell(v)) && cell(v).length >= 3
    },
    timestamp: { names: TIME, test: isTime },
    seq: {
      names: [
        'seq',
        'sequence',
        'seqno',
        'sequenceno',
        'index',
        'no',
        'num',
        'lineno',
        'counter',
        'count',
        'msgno',
        'frameno',
        'id'
      ],
      test: intIn(0, 1e12)
    },
    rx_status: {
      names: ['rxstatus', 'status', 'uartstatus', 'error', 'errors', 'flags', 'rxerror'],
      test: v => cell(v).length < 40
    }
  },
  CAN: {
    can_id: {
      need: true,
      names: [
        'canid',
        'id',
        'arbitrationid',
        'arbid',
        'identifier',
        'msgid',
        'messageid',
        'frameid',
        'canidentifier',
        'idhex',
        'cobid',
        'address'
      ],
      test: v => /^(0x)?[0-9a-f]{1,8}[hx]?$/i.test(cell(v))
    },
    data_hex: {
      need: true,
      names: [
        'datahex',
        'data',
        'payload',
        'databytes',
        'bytes',
        'message',
        'hexdata',
        'rawdata',
        'datafield',
        'candata'
      ],
      test: v => hexBytes(v) !== null
    },
    dlc: {
      names: ['dlc', 'len', 'length', 'size', 'datalength', 'bytecount', 'nbytes', 'datalen'],
      test: intIn(0, 64)
    },
    timestamp: { names: TIME, test: isTime },
    expected_period_ms: {
      names: ['expectedperiodms', 'periodms', 'cycletimems', 'cyclems', 'period'],
      test: isNum
    },
    checksum_profile: { names: ['checksumprofile'], test: () => true }
  },
  'ARINC 429': {
    raw_hex: {
      names: [
        'rawhex',
        'raw',
        'word',
        'rawword',
        'dataword',
        'arincword',
        'word32',
        'hexword',
        'a429word',
        'label429word',
        'value',
        'hex'
      ],
      test: word32
    },
    label_octal: {
      names: ['labeloctal', 'label', 'lbl', 'labeloct', 'arinclabel', 'octallabel'],
      test: v => /^[0-3]?[0-7]{1,2}$/.test(cell(v))
    },
    sdi: { names: ['sdi', 'sourcedestination', 'source'], test: intIn(0, 3) },
    data_bits: {
      names: ['data', 'databits', 'datafield', 'payload', 'datahex', 'data19'],
      test: v => /^[01]{19}$/.test(cell(v)) || isHex(v)
    },
    ssm_bits: {
      names: ['ssmbits', 'ssm', 'signstatus', 'status'],
      test: v => /^[01]{1,2}$/.test(cell(v)) || intIn(0, 3)(v)
    },
    parity_bit: { names: ['paritybit', 'parity', 'p'], test: intIn(0, 1) },
    time_seconds_relative: { names: ['timesecondsrelative', ...TIME], test: isTime },
    bus_index_0based: {
      names: ['busindex0based', 'bus', 'channel', 'busindex', 'port', 'rxchannel', 'ch'],
      test: intIn(0, 63)
    }
  },
  'MIL-STD-1553B': {
    command_word: {
      names: ['commandword', 'cmdword', 'command', 'cmd', 'cw', 'cmd1'],
      test: word16
    },
    rt: {
      names: ['rt', 'rtaddress', 'rtaddr', 'terminal', 'terminaladdress', 'address', 'rtadr'],
      test: intIn(0, 31)
    },
    tr: {
      names: ['tr', 'tx', 'direction', 'dir', 'trbit', 'transmitreceive', 'txrx', 'rw'],
      test: v =>
        /^(t|r|tx|rx|0|1|transmit|receive|bc->rt|rt->bc|rt->rt|bc2rt|rt2bc)$/i.test(cell(v))
    },
    subaddress: {
      names: ['subaddress', 'sa', 'subaddr', 'subadr', 'saddr', 'sub'],
      test: intIn(0, 31)
    },
    wc: {
      names: ['wc', 'wordcount', 'count', 'mc', 'wcmc', 'ndw', 'numwords'],
      test: intIn(0, 32)
    },
    data: {
      names: ['data', 'datawords', 'words', 'dw', 'payload', 'datahex'],
      test: v =>
        cell(v)
          .split(/[\s;,|]+/)
          .filter(Boolean)
          .every(word16)
    },
    status: { names: ['status', 'statusword', 'sw', 'rtstatus', 'sts', 'stat'], test: word16 },
    bus: { names: ['bus', 'channel', 'busab', 'ch', 'line'], test: v => /^[ab01]$/i.test(cell(v)) },
    timestamp: { names: TIME, test: isTime }
  }
};
// The exact columns each protocol's checks already read; a file with these is passed through unchanged.
const CANONICAL = {
  'RS-232': ['sentence', 'seq'],
  CAN: ['can_id', 'data_hex'],
  'ARINC 429': [
    'raw_hex',
    'time_seconds_relative',
    'bus_index_0based',
    'label_octal',
    'sdi',
    'ssm_bits',
    'parity_bit'
  ],
  'MIL-STD-1553B': [
    'msgId',
    'timestamp',
    'connType',
    'modeCode',
    'sa',
    'ssa',
    'da',
    'dsa',
    'wc',
    'modeCodeVal',
    'txSts',
    'rxSts',
    'dw0',
    'error',
    'malicious',
    'injected'
  ]
};
export const isCanonical = (protocol, headers) =>
  CANONICAL[protocol].every(h => headers.includes(h));

// candump text log "(1436509052.249713) can0 123#DEADBEEF" (or with spaces "can0  123   [4]  DE AD BE EF")
// becomes a CSV first so every later step sees the same table.
function candumpToCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  const a = /^\s*\(([\d.]+)\)\s+\S+\s+([0-9A-Fa-f]{1,8})#(R?)([0-9A-Fa-f]*)/,
    b = /^\s*(?:\(([\d.]+)\)\s+)?\S+\s+([0-9A-Fa-f]{1,8})\s+\[(\d+)\]\s+((?:[0-9A-Fa-f]{2}\s*)*)$/;
  if (!lines.length || !lines.slice(0, 20).every(l => a.test(l) || b.test(l))) return null;
  return (
    'timestamp,can_id,dlc,data_hex\n' +
    lines
      .map((l, i) => {
        let m = l.match(a);
        if (m) return `${m[1]},${m[2]},${m[4].length / 2},${m[4]}`;
        m = l.match(b);
        const d = m[4].replace(/\s/g, '');
        return `${m[1] ?? i},${m[2]},${m[3]},${d}`;
      })
      .join('\n') +
    '\n'
  );
}

// A first row whose cells are mostly values (hex, numbers, sentences) is data, not a header.
function withHeader(text) {
  const parsed = parseCSV(text, { delimiter: 'auto' });
  const names = new Set(
    Object.values(SCHEMAS).flatMap(s => Object.values(s).flatMap(f => f.names))
  );
  const h = parsed.headers,
    valueLike = h.filter(x => isHex(x) || isNum(x) || /^[$!]/.test(x)).length;
  if (h.some(x => names.has(key(x))) || valueLike < Math.ceil(h.length / 2)) return parsed;
  const cols = h.map((_, i) => 'col' + (i + 1)),
    d = parsed.delimiter;
  return parseCSV(cols.join(d) + '\n' + text.replace(/^﻿/, ''), { delimiter: d });
}

const sample = (parsed, h) =>
  parsed.records
    .map(r => r[h])
    .filter(present)
    .slice(0, 80);
const passRate = (values, test) => (values.length ? values.filter(test).length / values.length : 0);

// Guess source column for every canonical field. Name match whose values fit wins; a value-only match
// fills required fields only and lowers confidence so the caller can ask the user to confirm.
export function guessMapping(parsed, protocol) {
  const schema = SCHEMAS[protocol],
    used = new Set(),
    mapping = {},
    how = {};
  const headers = parsed.headers.filter(h => h !== 'synthetic_case');
  // Pass 1 exact names, then byte/word-per-column groups, then names with a unit/index suffix,
  // so neither an exact match nor a D0..D7 group is taken by a looser name rule.
  const byName = fits => {
    for (const [field, spec] of Object.entries(schema)) {
      if (mapping[field]) continue;
      for (const name of spec.names) {
        const h = headers.find(x => !used.has(x) && fits(key(x), name));
        if (h && passRate(sample(parsed, h), spec.test) >= 0.8) {
          mapping[field] = h;
          how[field] = 'name';
          used.add(h);
          break;
        }
      }
    }
  };
  byName((k, n) => k === n);
  // Byte-per-column layouts (D0..D7, DATA[0].., B1..B8, Data1..) and 1553 data-word columns.
  const byteCols = headers.filter(
    x => !used.has(x) && /^(d|b|byte|data|db)\[?_?\d{1,2}\]?$/i.test(x.replace(/\s/g, ''))
  );
  if (protocol === 'CAN' && !mapping.data_hex && byteCols.length >= 2) {
    mapping.data_hex = byteCols;
    how.data_hex = 'name';
    byteCols.forEach(x => used.add(x));
  }
  const wordCols = headers.filter(x => !used.has(x) && /^(dw|data|word|w)_?\d{1,2}$/i.test(x));
  if (protocol === 'MIL-STD-1553B' && !mapping.data && wordCols.length) {
    mapping.data = wordCols;
    how.data = 'name';
    wordCols.forEach(x => used.add(x));
  }
  byName(nameFits);
  // Values alone: always for headerless files; for files with a header, only with the stricter rule.
  const headerless = headers.every(h => /^col\d+$/.test(h));
  for (const [field, spec] of Object.entries(schema)) {
    if (mapping[field] || !(spec.need || STRICT[field]) || (!headerless && !STRICT[field]))
      continue;
    const test = headerless && spec.need ? spec.test : v => spec.test(v) && STRICT[field](v); // optional fields (ARINC word, 1553 command) always need the strict rule
    const h = headers.find(
      x => !used.has(x) && sample(parsed, x).length && passRate(sample(parsed, x), test) >= 0.95
    );
    if (!h) continue;
    // Headerless byte-per-column logs: take the whole run of following 2-digit hex columns.
    const run =
      field === 'data_hex'
        ? headers
            .slice(headers.indexOf(h))
            .filter((x, k, a) =>
              a
                .slice(0, k + 1)
                .every(
                  y => !used.has(y) && sample(parsed, y).every(v => /^[0-9a-f]{2}$/i.test(cell(v)))
                )
            )
        : [];
    mapping[field] = run.length > 1 ? run : h;
    how[field] = 'value';
    (run.length > 1 ? run : [h]).forEach(x => used.add(x));
  }
  const ts = SCHEMAS[protocol].timestamp
    ? 'timestamp'
    : SCHEMAS[protocol].time_seconds_relative
      ? 'time_seconds_relative'
      : null;
  if (ts && !mapping[ts]) {
    // increasing decimal numbers = time (any header)
    const h = headers.find(
      x =>
        !used.has(x) &&
        (v =>
          v.length > 2 &&
          v.every(s => isNum(s) && s.includes('.')) &&
          v.every((s, k) => !k || +s >= +v[k - 1]))(sample(parsed, x))
    );
    if (h) {
      mapping[ts] = h;
      how[ts] = 'value';
      used.add(h);
    }
  }
  // Headed CAN file with a payload but no named ID: the hex column left of the payload is the ID.
  if (protocol === 'CAN' && !headerless && mapping.data_hex && !mapping.can_id) {
    const i = headers.indexOf(
      Array.isArray(mapping.data_hex) ? mapping.data_hex[0] : mapping.data_hex
    );
    const h = headers
      .slice(0, i)
      .reverse()
      .find(
        x =>
          !used.has(x) &&
          sample(parsed, x).length &&
          passRate(sample(parsed, x), schema.can_id.test) >= 0.95 &&
          !sample(parsed, x).every(v => (isNum(v) && cell(v).includes('.')) || intIn(0, 64)(v))
      ); // not the time or DLC column
    if (h) {
      mapping.can_id = h;
      how.can_id = 'value';
      used.add(h);
    }
  }
  const missing = requiredMissing(protocol, mapping);
  return {
    protocol,
    mapping,
    how,
    missing,
    confidence: missing.length ? 'none' : Object.values(how).includes('value') ? 'low' : 'high'
  };
}
function requiredMissing(protocol, m) {
  if (protocol === 'ARINC 429')
    return m.raw_hex || (m.label_octal && m.data_bits) ? [] : ['raw_hex (또는 label + data)'];
  if (protocol === 'MIL-STD-1553B')
    return m.command_word || (m.rt !== undefined && m.subaddress !== undefined)
      ? []
      : ['rt + subaddress (또는 command_word)'];
  return Object.entries(SCHEMAS[protocol])
    .filter(([f, s]) => s.need && !m[f])
    .map(([f]) => f);
}

// Score the four protocols for an unknown file: canonical headers first, then complete name matches.
export function detectCsvProtocol(text) {
  const fromDump = candumpToCsv(text);
  if (fromDump)
    return { protocol: 'CAN', ...guessMapping(parseCSV(fromDump), 'CAN'), format: 'candump' };
  let parsed;
  try {
    parsed = withHeader(text);
  } catch {
    return null;
  }
  for (const p of PROTOCOLS)
    if (isCanonical(p, parsed.headers))
      return { protocol: p, mapping: {}, how: {}, missing: [], confidence: 'canonical' };
  const ranked = PROTOCOLS.map(p => guessMapping(parsed, p))
    .filter(g => !g.missing.length)
    .map(g => ({
      ...g,
      score:
        Object.values(g.how).filter(x => x === 'name').length * 2 + Object.keys(g.mapping).length
    }))
    .sort((a, b) => b.score - a.score);
  return ranked[0] ?? null;
}

const csvLine = cells =>
  cells
    .map(v => {
      const s = String(v ?? '');
      return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
    })
    .join(',');
const seconds = (v, div = 1) => {
  const s = cell(v).replace(/[()]/g, '');
  if (!s) return '';
  if (isNum(s)) return String(Number(s) / div);
  const d = Date.parse(s.replace(' ', 'T'));
  return Number.isFinite(d) ? String(d / 1000) : s;
};
// Time unit: user choice, else the column name (time_ms, time_us), else integer steps of 1-100 ms written in microseconds.
const UNITS = { s: 1, ms: 1e3, us: 1e6 };
function timeDivisor(parsed, col, unit) {
  if (UNITS[unit]) return UNITS[unit];
  if (!col) return 1;
  if (/(^|[^a-z])(ms|msec|millis)/i.test(col)) return 1e3;
  if (/(^|[^a-z])(us|usec|micros?)|µs/i.test(col)) return 1e6;
  const v = sample(parsed, col).map(Number);
  if (!v.length || !v.every(Number.isInteger)) return 1;
  const steps = v
      .slice(1)
      .map((x, k) => x - v[k])
      .sort((a, b) => a - b),
    mid = steps[steps.length >> 1] ?? 0;
  return mid >= 1000 && mid <= 100000 ? 1e6 : 1;
}
const oddParity = n => {
  let c = 0;
  for (let v = n >>> 0; v; v >>>= 1) c += v & 1;
  return c % 2 === 0 ? 1 : 0;
};

function canRow(r, m, opt, sec) {
  const data = Array.isArray(m.data_hex)
    ? m.data_hex
        .map(h => cell(r[h]))
        .filter(present)
        .map(x => x.replace(/^0x/i, '').padStart(2, '0'))
        .join('')
    : cell(r[m.data_hex]);
  let id = cell(r[m.can_id]).replace(/[hx]$/i, ''),
    dump = null;
  if (
    !Array.isArray(m.data_hex) &&
    (dump = cell(r[m.data_hex]).match(/^([0-9a-f]{1,8})#([0-9a-f]*)$/i))
  )
    [id] = [dump[1]];
  const bytes = dump ? dump[2].toUpperCase() : (hexBytes(data) ?? data);
  const n =
    opt.idBase === 10 && /^\d+$/.test(id) ? Number(id) : parseInt(id.replace(/^0x/i, ''), 16);
  const idText = Number.isInteger(n)
    ? '0x' +
      n
        .toString(16)
        .toUpperCase()
        .padStart(id.replace(/^0x/i, '').length > 3 || n > 0xfff ? 8 : 3, '0')
    : id; // digit count keeps standard vs extended
  return [
    sec(r),
    idText,
    m.dlc ? cell(r[m.dlc]) : String((bytes.length / 2) | 0),
    bytes,
    m.expected_period_ms ? cell(r[m.expected_period_ms]) : '',
    m.checksum_profile ? cell(r[m.checksum_profile]) : ''
  ];
}
function arincRow(r, m, i, sec) {
  let raw = null;
  const w = cell(r[m.raw_hex]);
  if (/^[01]{32}$/.test(w)) raw = parseInt(w, 2);
  else if (word32(w)) raw = parseInt(w.replace(/^0x/i, ''), 16);
  const label = m.label_octal ? cell(r[m.label_octal]).padStart(3, '0') : null;
  if (raw === null && label !== null) {
    // assemble from fields: bits 1-8 label (reversed), 9-10 SDI, 11-29 data, 30-31 SSM, 32 parity
    const d = cell(r[m.data_bits]),
      data = /^[01]{19}$/.test(d) ? parseInt(d, 2) : parseInt(d.replace(/^0x/i, ''), 16) & 0x7ffff;
    const ssm = /^[01]{2}$/.test(cell(r[m.ssm_bits]))
      ? parseInt(cell(r[m.ssm_bits]), 2)
      : Number(cell(r[m.ssm_bits]) || 3) & 3;
    let lab = parseInt(label, 8) & 255,
      rev = 0;
    for (let k = 0; k < 8; k++) {
      rev = (rev << 1) | (lab & 1);
      lab >>= 1;
    }
    raw = ((ssm << 29) | (data << 10) | ((Number(cell(r[m.sdi])) & 3) << 8) | rev) >>> 0;
    const p =
      m.parity_bit && present(r[m.parity_bit]) ? Number(cell(r[m.parity_bit])) & 1 : oddParity(raw);
    raw = (raw | (p << 31)) >>> 0;
  }
  const hex = raw === null ? w : raw.toString(16).toUpperCase().padStart(8, '0');
  let lab = raw === null ? 0 : raw & 255,
    rev = 0;
  for (let k = 0; k < 8; k++) {
    rev = (rev << 1) | (lab & 1);
    lab >>= 1;
  }
  const t = m.time_seconds_relative ? sec(r) : (i * 0.01).toFixed(2);
  return [
    i + 1,
    t,
    m.bus_index_0based ? cell(r[m.bus_index_0based]) : '0',
    'LOCAL',
    'LOCAL CSV',
    hex,
    label ?? (raw === null ? '' : rev.toString(8).padStart(3, '0')),
    m.sdi ? cell(r[m.sdi]) : raw === null ? '' : String((raw >>> 8) & 3),
    m.ssm_bits && raw === null
      ? cell(r[m.ssm_bits])
      : raw === null
        ? ''
        : ((raw >>> 29) & 3).toString(2).padStart(2, '0'),
    m.parity_bit ? cell(r[m.parity_bit]) : raw === null ? '' : String(raw >>> 31),
    '0',
    '0',
    'LOCAL_CSV'
  ];
}
function milRow(r, m, i, sec) {
  const num = f => (m[f] && present(r[m[f]]) ? Number(cell(r[m[f]])) : null);
  let rt = num('rt'),
    sa = num('subaddress'),
    wc = num('wc'),
    tr = m.tr ? cell(r[m.tr]).toUpperCase() : '';
  const cw =
    m.command_word && word16(r[m.command_word])
      ? parseInt(cell(r[m.command_word]).replace(/^0x/i, ''), 16)
      : null;
  if (cw !== null) {
    rt ??= cw >> 11;
    tr ||= (cw >> 10) & 1 ? 'T' : 'R';
    sa ??= (cw >> 5) & 31;
    wc ??= cw & 31;
  }
  const conn = /RT->RT|RT2RT/.test(tr)
    ? 'RT->RT'
    : /^(T|TX|1|TRANSMIT|RT->BC|RT2BC)$/.test(tr)
      ? 'RT->BC'
      : 'BC->RT';
  const mode = sa === 0 || sa === 31,
    words = (
      Array.isArray(m.data) ? m.data.map(h => cell(r[h])) : cell(r[m.data]).split(/[\s;,|]+/)
    )
      .filter(present)
      .filter(word16);
  const hex = v =>
    '0x' + parseInt(cell(v).replace(/^0x/i, ''), 16).toString(16).toUpperCase().padStart(4, '0');
  const two = v => (v === null ? 'N/A' : String(v).padStart(2, '0')),
    status = m.status && word16(r[m.status]) ? hex(r[m.status]) : 'N/A';
  const dw = Array.from({ length: 32 }, (_, k) => (words[k] ? hex(words[k]) : 'N/A'));
  return [
    i + 1,
    sec(r) || String(i),
    'false',
    String(mode),
    m.bus ? cell(r[m.bus]).toUpperCase().replace('0', 'A').replace('1', 'B') : 'A',
    conn,
    conn === 'RT->BC' ? two(rt) : 'N/A',
    conn === 'RT->BC' ? two(sa) : 'N/A',
    conn === 'RT->BC' ? 'N/A' : two(rt),
    conn === 'RT->BC' ? 'N/A' : two(sa),
    mode ? 'N/A' : two(wc === 0 ? 32 : wc),
    mode ? two(wc) : 'N/A',
    'N/A',
    conn === 'RT->BC' ? status : 'N/A',
    'N/A',
    conn === 'RT->BC' ? 'N/A' : status,
    ...dw,
    'false',
    'false'
  ];
}
const HEAD = {
  CAN: ['timestamp', 'can_id', 'dlc', 'data_hex', 'expected_period_ms', 'checksum_profile'],
  'ARINC 429': [
    'record_index',
    'time_seconds_relative',
    'bus_index_0based',
    'equipment_id',
    'equipment_name',
    'raw_hex',
    'label_octal',
    'sdi',
    'ssm_bits',
    'parity_bit',
    'ch10_format_error',
    'ch10_parity_error',
    'reference_source'
  ],
  'MIL-STD-1553B': [
    'msgId',
    'timestamp',
    'error',
    'modeCode',
    'channel',
    'connType',
    'sa',
    'ssa',
    'da',
    'dsa',
    'wc',
    'modeCodeVal',
    'txRsp',
    'txSts',
    'rxRsp',
    'rxSts',
    ...Array.from({ length: 32 }, (_, k) => 'dw' + k),
    'malicious',
    'injected'
  ]
};

/** text -> {text: canonical CSV text, protocol, mapping, confidence, changed, notes}. Throws CSV_MAPPING_REQUIRED with the missing fields. */
export function adaptCsv(text, protocol, { mapping = null, idBase = 16, timeUnit = 'auto' } = {}) {
  text = String(text);
  if (!mapping) {
    const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0];
    try {
      if (isCanonical(protocol, parseCSV(first, { delimiter: 'auto' }).headers))
        return { text, protocol, mapping: {}, confidence: 'canonical', changed: false, notes: [] };
    } catch {}
  }
  const dump = protocol === 'CAN' ? candumpToCsv(text) : null;
  if (dump) text = dump;
  const parsed = withHeader(text);
  if (!mapping && isCanonical(protocol, parsed.headers) && !dump)
    return { text, protocol, mapping: {}, confidence: 'canonical', changed: false, notes: [] };
  const guess = mapping
    ? { mapping, missing: requiredMissing(protocol, mapping), confidence: 'user' }
    : guessMapping(parsed, protocol);
  if (guess.missing.length)
    throw Object.assign(
      Error(
        `CSV_MAPPING_REQUIRED: ${protocol} 필수 열을 찾지 못했습니다 (${guess.missing.join(', ')}). Data Hub의 '열 매핑'에서 지정하세요.`
      ),
      { code: 'CSV_MAPPING_REQUIRED', guess: { ...guess, headers: parsed.headers } }
    );
  const m = guess.mapping,
    notes = [],
    tcol = m.timestamp ?? m.time_seconds_relative,
    div = timeDivisor(parsed, tcol, timeUnit),
    sec = r => seconds(r[tcol], div);
  let rows;
  if (tcol && div !== 1)
    notes.push(`시간 열 '${tcol}' 단위를 ${div === 1e3 ? 'ms' : 'µs'}로 읽어 초로 바꿨습니다`);
  if (protocol === 'RS-232') {
    const head = ['seq', 'timestamp', 'sentence', ...(m.rx_status ? ['rx_status'] : [])];
    rows = [
      head,
      ...parsed.records.map(r => [
        m.seq ? cell(r[m.seq]) : '',
        sec(r),
        r[m.sentence] ?? '',
        ...(m.rx_status ? [cell(r[m.rx_status])] : [])
      ])
    ];
    if (!m.seq) notes.push('순번 열 없음 · 순번 누락 검사는 하지 않습니다');
  } else if (protocol === 'CAN')
    rows = [HEAD.CAN, ...parsed.records.map(r => canRow(r, m, { idBase }, sec))];
  else if (protocol === 'ARINC 429') {
    rows = [HEAD['ARINC 429'], ...parsed.records.map((r, i) => arincRow(r, m, i, sec))];
    if (!m.time_seconds_relative)
      notes.push('시간 열 없음 · 행 순서대로 10 ms 간격으로 재생합니다 (기록 시간 아님)');
  } else rows = [HEAD['MIL-STD-1553B'], ...parsed.records.map((r, i) => milRow(r, m, i, sec))];
  if (!m.timestamp && protocol !== 'ARINC 429')
    notes.push('시간 열 없음 · 기록 순서로만 재생합니다');
  return {
    text: rows.map(csvLine).join('\n') + '\n',
    protocol,
    mapping: m,
    confidence: guess.confidence,
    changed: true,
    notes,
    source: dump ? 'candump' : 'csv',
    headers: parsed.headers
  };
}
