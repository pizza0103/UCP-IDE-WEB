// Reads any CSV file: encoding, delimiter, quotes, SHA-256 and profile detection (parseCSV is reused everywhere).
import { parseFlightCSV } from './flight-csv-parser.js';
const DELIMITERS = [',', '\t', ';'];
const FLIGHT_COLUMNS = [
  't_s',
  'roll_deg',
  'pitch_deg',
  'yaw_deg',
  'airspeed_mps',
  'groundspeed_mps',
  'heading_deg',
  'throttle_pct',
  'alt_msl_m',
  'climb_mps',
  'alt_rel_m',
  'lat_deg',
  'lon_deg',
  'gps_fix',
  'gps_sats',
  'batt_v',
  'batt_a',
  'batt_pct'
];

function detectedDelimiter(text) {
  text = text.replace(/^(?:[ \t]*\r?\n)+/, '');
  const counts = new Map(DELIMITERS.map(d => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        i++;
        continue;
      }
      quoted = !quoted;
    } else if (!quoted) {
      if (c === '\n' || c === '\r') break;
      if (counts.has(c)) counts.set(c, counts.get(c) + 1);
    }
  }
  return DELIMITERS.reduce((best, d) => (counts.get(d) > counts.get(best) ? d : best), ',');
}

export function parseCSV(text, { delimiter = ',' } = {}) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (delimiter === 'auto') delimiter = detectedDelimiter(text);
  if (!DELIMITERS.includes(delimiter)) throw Error('Unsupported CSV delimiter');
  const rows = [],
    rowNumbers = [],
    errors = [];
  let row = [],
    field = '',
    quoted = false,
    closed = false,
    line = 1,
    rowStart = 1;
  const issue = reason => {
    if (!errors.some(e => e.row === rowStart && e.reason === reason))
      errors.push({ row: rowStart, reason });
  };
  const cell = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  const record = () => {
    const hasCells = row.length > 0 || field.length > 0 || closed || quoted;
    cell();
    if (hasCells) {
      rows.push(row);
      rowNumbers.push(rowStart);
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else {
        field += c;
        if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
      }
    } else if (c === delimiter) {
      cell();
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      record();
      line++;
      rowStart = line;
    } else if (c === '"' && !field.length && !closed) {
      quoted = true;
    } else if (closed) {
      if (c !== ' ' && c !== '\t') issue('Unexpected character after closing quote');
      field += c;
    } else {
      if (c === '"') issue('Unexpected quote in unquoted field');
      field += c;
    }
  }
  if (quoted) issue('Unclosed quoted field');
  if (field.length || row.length || closed || quoted) record();
  if (!rows.length) throw Error('Empty CSV');
  const headers = rows.shift();
  const headerRow = rowNumbers.shift();
  if (headers.some(x => !x.trim())) errors.push({ row: headerRow, reason: 'Empty column name' });
  if (new Set(headers).size !== headers.length)
    errors.push({ row: headerRow, reason: 'Duplicate column name' });
  const records = rows.map((cells, i) => {
    if (cells.length !== headers.length)
      errors.push({
        row: rowNumbers[i],
        reason: `Expected ${headers.length}, received ${cells.length} columns`
      });
    return Object.fromEntries(headers.map((h, j) => [h, cells[j] ?? '']));
  });
  const invalid = new Set(errors.map(e => e.row));
  return {
    headers,
    records,
    errors,
    delimiter,
    rowNumbers,
    cells: rows,
    validRows: rowNumbers.map(n => !invalid.has(n) && !invalid.has(headerRow))
  };
}

export async function fileSha256(file) {
  if (!globalThis.crypto?.subtle) throw Error('SHA-256 requires localhost or a secure context');
  const bytes = await file.arrayBuffer();
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export function decodeCSVBytes(bytes, encoding = 'utf-8') {
  if (!['utf-8', 'cp949'].includes(encoding)) throw Error('Unsupported CSV encoding');
  try {
    return new TextDecoder(encoding === 'cp949' ? 'euc-kr' : 'utf-8', { fatal: true }).decode(
      bytes
    );
  } catch {
    throw Error(
      `${encoding === 'cp949' ? 'CP949' : 'UTF-8'} decoding failed. Check the file encoding; select UTF-8 or CP949.`
    );
  }
}

export async function inspectCSVFile(file, { encoding = 'utf-8', delimiter = 'auto' } = {}) {
  const bytes = await file.arrayBuffer();
  const sha = await fileSha256({ arrayBuffer: async () => bytes });
  const text = decodeCSVBytes(bytes, encoding);
  const parsed = parseCSV(text, { delimiter });
  const profile = detectProfile(parsed.headers),
    mappingErrors = [];
  const mappingIssue = reason =>
    mappingErrors.push({
      row: 1,
      kind: 'mapping',
      reason: 'Dedicated mapping required: ' + reason
    });
  if (profile === 'FLIGHT') {
    if (
      parsed.delimiter !== ',' ||
      parsed.headers.length !== FLIGHT_COLUMNS.length ||
      FLIGHT_COLUMNS.some(h => !parsed.headers.includes(h))
    )
      mappingIssue(
        'Flight requires the supported 18-column comma profile. Generic table/chart remain available.'
      );
    else if (!parsed.errors.length) {
      try {
        parseFlightCSV(text);
      } catch (e) {
        mappingIssue('Flight consumer rejected values or layout: ' + e.message);
      }
    }
  } else if (profile === 'AIS') {
    const headers = new Set(parsed.headers.map(h => h.toLowerCase()));
    if (
      parsed.delimiter !== ',' ||
      ![
        ['timestamp', 'tod', 'time'],
        ['latitude', 'lat'],
        ['longitude', 'lon']
      ].every(aliases => aliases.some(h => headers.has(h)))
    )
      mappingIssue(
        'AIS requires comma-separated MMSI, time, latitude and longitude columns. Generic table/chart remain available.'
      );
  }
  return {
    ...parsed,
    parseErrors: parsed.errors,
    mappingErrors,
    errors: [...parsed.errors, ...mappingErrors],
    text,
    sha,
    dataset_id: `sha256:${sha}`,
    encoding,
    profile
  };
}
export function detectProfile(headers) {
  const h = new Set(headers);
  if (['t_s', 'lat_deg', 'lon_deg'].every(x => h.has(x))) return 'FLIGHT';
  if (h.has('MMSI') || h.has('mmsi')) return 'AIS';
  return 'GENERIC';
}
