/** RFC-style single-record CSV line parser. The publisher CSV has no embedded newlines. */
export function parseCsvRecord(line) {
  const cells = [];
  let v = '',
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        v += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      cells.push(v);
      v = '';
    } else v += ch;
  }
  if (quoted) throw new Error('CSV_UNCLOSED_QUOTE');
  cells.push(v.replace(/\r$/, ''));
  return cells;
}
export function toObject(columns, cells) {
  if (cells.length !== columns.length)
    throw new Error(`CSV_COLUMN_COUNT_${cells.length}_EXPECTED_${columns.length}`);
  return Object.fromEntries(columns.map((v, i) => [v, cells[i]]));
}
