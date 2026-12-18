// Parses the flight CSV (time, position, attitude, air data) used by Flight GCS.
export function parseFlightCSV(csv) {
  const lines = csv.trim().split(/\r?\n/),
    keys = lines.shift().split(',');
  if (keys.length !== 18 || keys[0] !== 't_s') throw Error('expected 18 column flight dataset');
  let previous = -Infinity;
  return lines.map((line, i) => {
    const values = line.split(',');
    if (values.length !== keys.length) throw Error('CSV columns row ' + i);
    const row = {};
    keys.forEach((k, j) => {
      row[k] = Number(values[j]);
      if (!Number.isFinite(row[k])) throw Error('CSV numeric row ' + i);
    });
    if (row.t_s <= previous) throw Error('CSV unordered/duplicate timestamp ' + i);
    previous = row.t_s;
    return row;
  });
}
