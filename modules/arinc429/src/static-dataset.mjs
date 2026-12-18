// Browser data source for the NASA ARINC 429 replay: same answers as the old /api/arinc429 routes,
// read from static files so the app runs on GitHub Pages and from the local server alike.
// Each gzip chunk is checked against the SHA-256 recorded at build time before any row is used.
import * as core from './dataset-core.mjs';

const dataUrl = new URL('../data/', import.meta.url);
let loadBytes = async rel => {
  const r = await fetch(new URL(rel, dataUrl));
  if (!r.ok) throw Error('ARINC_DATA_HTTP_' + r.status + ' ' + rel);
  return new Uint8Array(await r.arrayBuffer());
};
/** Tests swap the byte loader for a file reader. */
export function setLoader(fn) {
  loadBytes = fn;
  ready = null;
  cache.clear();
}

const json = async rel => JSON.parse(new TextDecoder().decode(await loadBytes(rel)));
let ready = null;
const hex = async bytes =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
const load = () =>
  (ready ??= (async () => {
    const icdBytes = await loadBytes('icd.json');
    const [index, faults, web] = await Promise.all([
      json('row_index.json'),
      json('faults.json'),
      json('web/chunks.json')
    ]);
    return {
      index,
      icd: JSON.parse(new TextDecoder().decode(icdBytes)),
      icdHash: await hex(icdBytes),
      faults,
      web,
      series: null
    };
  })().catch(e => {
    ready = null;
    throw e;
  }));

const cache = new Map(); // chunk file -> verified raw bytes; small LRU, replay reads one chunk for ~27k rows
async function chunkBytes(chunk) {
  if (cache.has(chunk.file)) {
    const b = cache.get(chunk.file);
    cache.delete(chunk.file);
    cache.set(chunk.file, b);
    return b;
  }
  let bytes = await loadBytes('web/' + chunk.file);
  // Some hosts transparently decode .gz; only inflate when the gzip magic bytes are still there.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b)
    bytes = new Uint8Array(
      await new Response(
        new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      ).arrayBuffer()
    );
  if ((await hex(bytes)) !== chunk.sha256) throw Error('ARINC_CHUNK_HASH_MISMATCH ' + chunk.file);
  cache.set(chunk.file, bytes);
  if (cache.size > 3) cache.delete(cache.keys().next().value);
  return bytes;
}
function linesFor(web) {
  return async function* linesFrom(offset) {
    let i = web.chunks.findIndex(c => offset >= c.start && offset < c.end);
    if (i < 0) return;
    const decoder = new TextDecoder();
    for (; i < web.chunks.length; i++) {
      const c = web.chunks[i],
        bytes = await chunkBytes(c),
        text = decoder.decode(bytes.subarray(Math.max(0, offset - c.start)));
      const lines = text.split('\n');
      if (lines.at(-1) === '') lines.pop(); // chunks end on a row boundary
      for (const line of lines) yield line.endsWith('\r') ? line.slice(0, -1) : line;
    }
  };
}

// A local ARINC CSV (already mapped to the canonical columns by csv-adapter) replaces the NASA rows
// for meta/rows/seek; it has no synthetic fault scenarios and no NASA reference values.
let local = null;
export function useLocalDataset(rows, { name, sha } = {}) {
  if (!rows) {
    local = null;
    return null;
  }
  if (!rows.length) throw Error('ARINC_LOCAL_EMPTY');
  const times = rows.map(r => Number(r.time_seconds_relative)),
    t0 = Number.isFinite(times[0]) ? times[0] : 0;
  rows.forEach((r, i) => {
    r.time_seconds_relative = String(Number.isFinite(times[i]) ? times[i] - t0 : i * 0.01);
  });
  local = {
    rows,
    meta: {
      dataset: name,
      origin: 'LOCAL_CSV',
      rows: rows.length,
      durationSeconds: Math.max(0.001, Number(rows.at(-1).time_seconds_relative)),
      csvHashVerified: true,
      csvHash: sha ?? '',
      local: true,
      faultScenarioCount: 0,
      syntheticFaults: false
    }
  };
  return local.meta;
}
export const localDataset = () => local?.meta ?? null;

/** Replaces fetch('/api/arinc429/…').json() for meta, icd, faults, rows, seek and series. Throws like the old API on bad input. */
export async function arincGet(path) {
  const url = new URL(path, 'http://local/'),
    route = url.pathname.replace(/^\/api\/arinc429/, ''),
    p = url.searchParams,
    d = await load();
  const total = local ? local.rows.length : d.index.total_rows,
    last = local ? local.meta.durationSeconds : d.index.last_second;
  if (route === '/meta') return local ? local.meta : d.web.meta;
  if (route === '/icd') return d.icd;
  if (route === '/faults')
    return local
      ? { scenarios: {}, count: 0, synthetic: false }
      : { scenarios: d.faults, count: Object.keys(d.faults).length, synthetic: true };
  if (route === '/rows') {
    const from = Number(p.get('from')),
      count = Number(p.get('count') ?? 512);
    if (
      !p.has('from') ||
      !Number.isInteger(from) ||
      from < 0 ||
      from >= total ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 1500
    )
      throw Error('INVALID_PAGE_ARGUMENTS');
    if (local) {
      const rows = local.rows.slice(from, from + count);
      return { from, rows, next: from + rows.length, end: from + rows.length >= total };
    }
    return core.readRows(d.index, linesFor(d.web), from, count);
  }
  if (route === '/seek') {
    const t = Number(p.get('seconds'));
    if (!p.has('seconds') || !Number.isFinite(t) || t < 0 || t > last)
      throw Error('SECONDS_OUT_OF_RANGE');
    if (local) {
      const from = Math.max(
        0,
        local.rows.findIndex(r => Number(r.time_seconds_relative) >= t)
      );
      return {
        from,
        checkpointSecond: Number(local.rows[from].time_seconds_relative),
        requestedSecond: t
      };
    }
    const pt = core.nearestSecond(d.index, t);
    return { from: pt[0], checkpointSecond: pt[2], requestedSecond: t };
  }
  if (route === '/series' && local) throw Error('LOCAL_CSV_SERIES_UNAVAILABLE');
  if (route === '/series') {
    d.series ??= core.createSeriesReader(d.index, d.icd, linesFor(d.web));
    return d.series({
      bus: Number(p.get('bus')),
      label: p.get('label'),
      parameter: p.get('parameter'),
      from: Number(p.get('from')),
      to: Number(p.get('to')),
      limit: Number(p.get('limit') ?? 1200)
    });
  }
  throw Error('NOT_FOUND ' + route);
}

/** Inputs the evidence history service needs, from the same verified static files. */
export async function datasetContext() {
  const d = await load();
  return {
    icd: d.icd,
    icdHash: d.icdHash,
    manifest: { dataset_title: d.web.meta.dataset, output_csv_sha256: d.web.meta.csvHash },
    readRows: (from, count) => core.readRows(d.index, linesFor(d.web), from, count)
  };
}
