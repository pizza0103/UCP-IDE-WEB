// Read-only ISOT MIL-STD-1553 message-level dataset adapter.
import { adaptCsv } from '../../flight-gateway/data/csv-adapter.js';
import { parseCSV } from '../../flight-gateway/data/data-hub.js';
// The CSV omits raw command words, sync patterns, per-word parity, and voltage traces.
export const DATASETS = Object.freeze([
  ['benign', 'Normal (Benign) Data/1553_Benign.csv', '정상 (Benign)'],
  ['dos1', 'Attack 1 (Basic DOS)/1553_dos_attack1.csv', 'Attack 1 · Basic DoS'],
  ['dos2', 'Attack 2 (Broadcast DOS)/1553_dos_attack2(broadcast).csv', 'Attack 2 · Broadcast DoS'],
  [
    'injection3',
    'Attack 3(Subtle Injection)/1553_subtle injection_attack3.csv',
    'Attack 3 · Subtle Injection'
  ],
  ['injection4', 'Attack 4(Noisy Injection)/1553_noisy injection_attack4.csv', 'Attack 4 · Noisy Injection'],
  ['logic5', 'Attack 5(Logic )/1553_logic_attack5-1.csv', 'Attack 5 · Logic'],
  ['logic6', 'Attack6(Logic_Injection)/1553_logic_injection_attack6.csv', 'Attack 6 · Logic Injection']
]);
export function parseCsv(text) {
  // Other bus-monitor layouts -> ISOT columns; ISOT files pass unchanged.
  try {
    text = adaptCsv(text, 'MIL-STD-1553B').text;
  } catch (e) {
    if (e.code === 'CSV_MAPPING_REQUIRED') throw Error('NOT_ISOT_1553_CSV · ' + e.message);
    throw e;
  }
  // Same tokenizer as Data Hub; rows that are only commas (spreadsheet exports) are skipped as before.
  let p;
  try {
    p = parseCSV(text);
  } catch {
    throw Error('CSV_EMPTY');
  }
  if (p.errors.some(x => /Unclosed/.test(x.reason))) throw Error('CSV_QUOTE_UNCLOSED');
  const needed = [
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
  ];
  if (needed.some(n => !p.headers.includes(n))) throw Error('NOT_ISOT_1553_CSV');
  return p.records.filter((r, i) => {
    const cells = p.cells[i];
    if (cells.every(v => v === '')) return false;
    if (cells.length !== p.headers.length)
      throw Error('CSV_COLUMNS_MISMATCH_ROW_' + p.rowNumbers[i]);
    return true;
  });
}
export const present = v => v !== undefined && v !== null && v !== '' && v !== 'N/A';
// Decimal addresses, subaddresses, WC and mode values are present without 0x prefixes.
export function decimal(v, min = 0, max = 31) {
  if (!present(v)) return null;
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}
export function hexWord(v) {
  if (!present(v) || !/^0x[0-9a-fA-F]{1,4}$/.test(v)) return null;
  return parseInt(v.slice(2), 16);
}
export const formatWord = n =>
  n === null ? '—' : '0x' + n.toString(16).toUpperCase().padStart(4, '0');
export function analyzeRecord(r) {
  const conn = r.connType,
    mode = r.modeCode === 'true',
    rt = conn === 'RT->BC' ? decimal(r.sa) : decimal(r.da);
  const sa = conn === 'RT->BC' ? decimal(r.ssa) : decimal(r.dsa);
  const wc = decimal(r.wc, 1, 32),
    code = decimal(r.modeCodeVal, 0, 31);
  const data = [];
  for (let i = 0; i < 32; i++) {
    const value = hexWord(r['dw' + i]);
    if (value !== null) data.push({ i, value });
  }
  const commandWords = [];
  function cmd(addr, tr, sub, count) {
    if ([addr, sub, count].some(x => x === null)) return null;
    return ((addr & 31) << 11) | ((tr & 1) << 10) | ((sub & 31) << 5) | (count & 31);
  }
  let warning = 'CSV에는 원본 COMMAND 워드가 없으므로 아래 COMMAND는 필드로 재구성한 추정값입니다.';
  if (mode) {
    if (conn === 'BC->RT' && rt !== null && code !== null) commandWords.push(cmd(rt, 0, 0, code));
    else warning += ' 해당 Mode Code는 자동 구성하지 않았습니다.';
  } else if (conn === 'BC->RT' && rt !== null && sa !== null && wc !== null)
    commandWords.push(cmd(rt, 0, sa, wc === 32 ? 0 : wc));
  else if (conn === 'RT->BC' && rt !== null && sa !== null && wc !== null)
    commandWords.push(cmd(rt, 1, sa, wc === 32 ? 0 : wc));
  else if (conn === 'RT->RT' && wc !== null) {
    const dest = decimal(r.da),
      dsa = decimal(r.dsa),
      src = decimal(r.sa),
      ssa = decimal(r.ssa);
    if (dest !== null && dsa !== null && src !== null && ssa !== null)
      commandWords.push(
        cmd(dest, 0, dsa, wc === 32 ? 0 : wc),
        cmd(src, 1, ssa, wc === 32 ? 0 : wc)
      );
  }
  const txStatus = hexWord(r.txSts),
    rxStatus = hexWord(r.rxSts);
  const inconsistencies = [];
  if (!mode && wc !== null && data.length !== wc)
    inconsistencies.push(`CSV DATA 개수 ${data.length} / 선언 WC ${wc}`);
  if (r.error === 'true') inconsistencies.push('CSV 원본 error=true');
  if (r.malicious === 'true') inconsistencies.push('데이터셋 malicious=true (독립 검출 결과 아님)');
  return {
    id: r.msgId,
    conn,
    mode,
    rt,
    sa,
    wc,
    code,
    commandWords: commandWords.filter(n => n !== null),
    data,
    txStatus,
    rxStatus,
    warning,
    inconsistencies,
    raw: r
  };
}
