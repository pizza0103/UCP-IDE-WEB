// NASA ARINC 429 paging rules shared by the Node server (fs stream) and the browser (gzip chunks).
// linesFrom(byteOffset) must yield CSV lines starting at a row boundary; leaving the loop early must release it.
import { parseCsvRecord, toObject } from './csv.mjs';
import { buildIcdIndex } from './nasa429.mjs';
import { detectWord } from './receiver.mjs';
import { domainsOf } from '../../../charts/series.js';

const near = (pts, col, v) => {
  let lo = 0,
    hi = pts.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (pts[mid][col] <= v) lo = mid;
    else hi = mid - 1;
  }
  return pts[lo];
};
export const nearestIndex = (index, record) => near(index.points, 0, record);
export const nearestSecond = (index, seconds) => near(index.points, 2, seconds);

export async function readRows(index, linesFrom, from, count) {
  if (!Number.isInteger(from) || from < 0 || from >= index.total_rows)
    throw new Error('FROM_OUT_OF_RANGE');
  if (!Number.isInteger(count) || count < 1 || count > 1500) throw new Error('COUNT_OUT_OF_RANGE');
  const checkpoint = nearestIndex(index, from);
  const rows = [];
  let rowIndex = checkpoint[0];
  for await (const line of linesFrom(checkpoint[1])) {
    if (rowIndex++ < from) continue;
    const record = toObject(index.columns, parseCsvRecord(line));
    if (Number(record.record_index) !== rowIndex) throw new Error('INDEX_RECORD_MISMATCH');
    rows.push(record);
    if (rows.length >= count) break;
  }
  return { from, rows, next: from + rows.length, end: from + rows.length >= index.total_rows };
}

export function createSeriesReader(index, icd, linesFrom) {
  const definitions = buildIcdIndex(icd.entries);
  return async function readParameterSeries({
    bus,
    label,
    parameter,
    from = 0,
    to = 60,
    limit = 1200
  }) {
    if (
      !Number.isInteger(bus) ||
      !icd.entries.some(d => d.bus === bus && d.label === label && d.name === parameter) ||
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      from < 0 ||
      to < from ||
      to > index.last_second ||
      to - from > 300 ||
      !Number.isInteger(limit) ||
      limit < 2 ||
      limit > 1200
    )
      throw Error('INVALID_SERIES_RANGE_OR_PARAMETER');
    const pt = nearestSecond(index, from);
    const points = [];
    let scanned = 0,
      excluded = 0;
    for await (const line of linesFrom(pt[1])) {
      if (++scanned > 100000) break;
      const row = toObject(index.columns, parseCsvRecord(line));
      const t = Number(row.time_seconds_relative);
      if (t > to) break;
      if (t < from || Number(row.bus_index_0based) !== bus) continue;
      const r = detectWord(row.raw_hex, { bus }, definitions);
      if (r.word?.label !== label || r.definition?.name !== parameter) continue;
      if (r.value === null) {
        excluded++;
        continue;
      }
      points.push({
        x: t,
        y: r.value,
        row: Number(row.record_index),
        raw: row,
        status: r.status,
        invalid: !r.usable
      });
    }
    const shown =
      points.length <= limit
        ? points
        : Array.from(
            { length: limit },
            (_, i) => points[Math.round((i * (points.length - 1)) / (limit - 1))]
          );
    return {
      ...domainsOf(points),
      points: shown,
      matched: points.length,
      shown: shown.length,
      scanned,
      excluded,
      from,
      to,
      limit,
      parameter,
      unit: icd.entries.find(d => d.bus === bus && d.label === label && d.name === parameter).unit,
      source: 'CSV_REPLAY'
    };
  };
}

export function buildMeta({
  manifest,
  index,
  icd,
  faultScenarios,
  csvHash,
  sourceZipHash,
  faultCsvHash
}) {
  return {
    dataset: manifest.dataset_title,
    origin: manifest.data_characterization,
    rows: index.total_rows,
    durationSeconds: index.last_second,
    csvHashVerified: true,
    sourceZipHash,
    csvHash,
    icdEntries: icd.entries.length,
    equipmentCount: Object.keys(manifest.words_by_bus_and_equipment_id).length,
    equipment: Object.entries(manifest.words_by_bus_and_equipment_id).map(
      ([busEquipment, records]) => ({ busEquipment, records })
    ),
    version: '0.6.0',
    faultScenarioCount: Object.keys(faultScenarios).length,
    faultCsvHash,
    syntheticFaults: true,
    provenanceScope:
      'NASA flight parameters converted by Data Bus Tools; word-level offline replay, not aircraft bus capture',
    ready: true
  };
}
