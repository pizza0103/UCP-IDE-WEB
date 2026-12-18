// ARINC 429 local server API (Node only, not used on GitHub Pages).
import { createReadStream as coverageStream } from 'node:fs';
import { resolve } from 'node:path';
import { createEvidenceApi } from './evidence-api.mjs';
import { readParameterSeries } from './series.mjs';
import { buildMeta } from './src/dataset-core.mjs';
/** One-server adapter. Startup integrity gate; bounded indexed reads. */
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  root,
  file,
  index,
  manifest,
  icd,
  faultScenarios,
  faultCsvHash,
  nearestSecond,
  readRows
} from './dataset.mjs';
async function hashFile(file) {
  const h = createHash('sha256');
  for await (const b of createReadStream(file)) h.update(b);
  return h.digest('hex');
}
function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(data));
}
export async function createArincApi() {
  const assets = JSON.parse(await readFile(join(root, 'integrity.json'), 'utf8'));
  for (const asset of assets) {
    if ((await hashFile(join(root, asset.path))) !== asset.sha256)
      throw Error('ARINC429_ASSET_HASH_MISMATCH: ' + asset.path);
  }
  const actualHash = await hashFile(file);
  if (actualHash !== manifest.output_csv_sha256) throw Error('ARINC429_DATASET_HASH_MISMATCH');
  if (index.total_rows !== manifest.output_csv_rows) throw Error('ARINC429_ROW_COUNT_MISMATCH');
  const sourceZipHash = await hashFile(join(root, 'data', manifest.source_zip_name));
  if (sourceZipHash !== manifest.source_zip_sha256)
    throw Error('ARINC429_SOURCE_ZIP_HASH_MISMATCH');
  const meta = buildMeta({
    manifest,
    index,
    icd,
    faultScenarios,
    csvHash: actualHash,
    sourceZipHash,
    faultCsvHash
  });
  const evidenceApi = createEvidenceApi({ root, icd, manifest, readRows });
  return async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/arinc429/')) return false;
    if (req.method === 'GET' && url.pathname === '/api/arinc429/coverage') {
      const csv = url.searchParams.get('format') === 'csv';
      res.writeHead(200, {
        'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      const stream = coverageStream(
        resolve(root, '../../integration/receiver-v3/coverage.' + (csv ? 'csv' : 'json'))
      );
      stream.on('error', () => res.destroy());
      stream.pipe(res);
      return true;
    }
    if (await evidenceApi(req, res, url)) return true;
    if (req.method !== 'GET') {
      json(res, 405, { error: 'GET_REQUIRED' });
      return true;
    }
    const route = url.pathname.slice('/api/arinc429'.length);
    if (route === '/series') {
      try {
        const p = url.searchParams;
        json(
          res,
          200,
          await readParameterSeries({
            bus: Number(p.get('bus')),
            label: p.get('label'),
            parameter: p.get('parameter'),
            from: Number(p.get('from')),
            to: Number(p.get('to')),
            limit: Number(p.get('limit') ?? 1200)
          })
        );
      } catch (e) {
        if (e.message === 'INVALID_SERIES_RANGE_OR_PARAMETER') json(res, 400, { error: e.message });
        else throw e;
      }
    } else if (route === '/meta') json(res, 200, meta);
    else if (route === '/icd') json(res, 200, icd);
    else if (route === '/faults')
      json(res, 200, {
        scenarios: faultScenarios,
        count: Object.keys(faultScenarios).length,
        synthetic: true
      });
    else if (route === '/fault-csv') {
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename=synthetic_fault_scenarios.csv',
        'Cache-Control': 'no-store'
      });
      res.end(await readFile(join(root, 'data', 'SYNTHETIC_FAULT_SCENARIOS.csv')));
    } else if (route === '/rows') {
      const from = Number(url.searchParams.get('from')),
        count = Number(url.searchParams.get('count') ?? 512);
      if (
        !url.searchParams.has('from') ||
        !Number.isInteger(from) ||
        from < 0 ||
        from >= index.total_rows ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > 1500
      )
        json(res, 400, { error: 'INVALID_PAGE_ARGUMENTS' });
      else json(res, 200, await readRows(from, count));
    } else if (route === '/seek') {
      const t = Number(url.searchParams.get('seconds'));
      if (!url.searchParams.has('seconds') || !Number.isFinite(t) || t < 0 || t > index.last_second)
        json(res, 400, { error: 'SECONDS_OUT_OF_RANGE' });
      else {
        const pt = nearestSecond(t);
        json(res, 200, { from: pt[0], checkpointSecond: pt[2], requestedSecond: t });
      }
    } else json(res, 404, { error: 'NOT_FOUND' });
    return true;
  };
}
