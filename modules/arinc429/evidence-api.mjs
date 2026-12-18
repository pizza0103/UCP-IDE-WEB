// ARINC 429 evidence API for the local server (Node only): where evidence files may be written.
import { join, resolve, relative, isAbsolute, sep } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { EvidenceStore } from './evidence-store.mjs';
import { RULES, RULE_VERSION } from './src/receiver-pipeline.mjs';
import { createEvidenceService } from './src/evidence-service.mjs';
const digest = x => createHash('sha256').update(x).digest('hex');
const json = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
};
/** HTTP adapter for the local server; the rules live in src/evidence-service.mjs (also used by the browser). */
export function createEvidenceApi({ root, icd, manifest, readRows }) {
  const dir = resolve(
    process.env.UCP_ARINC_DATA_DIR ||
      join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'UCP-IDE', 'arinc429')
  );
  const rel = relative(resolve(root, '../..'), dir);
  if (rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)))
    throw Error('STORE_MUST_BE_OUTSIDE_DATASETS');
  let storePromise;
  const store = () =>
    (storePromise ??= EvidenceStore.open(dir).catch(e => {
      storePromise = null;
      throw e;
    }));
  const service = createEvidenceService({
    icd,
    manifest,
    readRows,
    store,
    icdHash: readFile(join(root, 'data', 'icd.json')).then(digest),
    directory: dir
  });
  async function body(req) {
    if (!String(req.headers['content-type']).startsWith('application/json'))
      throw Error('JSON_REQUIRED');
    let raw = '';
    for await (const c of req) {
      raw += c;
      if (Buffer.byteLength(raw) > 65536) throw Error('BODY_TOO_LARGE');
    }
    return JSON.parse(raw);
  }
  const allowed = new Set([
    '/history',
    '/history/evaluations',
    '/history/export',
    '/history/events',
    '/history/config',
    '/history/archive',
    '/rules'
  ]);
  return async (req, res, url) => {
    const route = url.pathname.replace('/api/arinc429', '');
    if (!allowed.has(route)) return false;
    try {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
        json(res, 403, { error: 'SAME_ORIGIN_REQUIRED' });
        return true;
      }
      if (route === '/rules' && req.method === 'GET') {
        json(res, 200, { version: RULE_VERSION, rules: RULES });
        return true;
      }
      const q = Object.fromEntries(url.searchParams);
      q.includeArchived = q.includeArchived === 'true';
      if (route === '/history' && req.method === 'GET') json(res, 200, await service.history(q));
      else if (route === '/history/evaluations' && req.method === 'GET')
        json(res, 200, await service.evaluations(q));
      else if (route === '/history/export' && req.method === 'GET') {
        const csv = q.format === 'csv';
        await store();
        res.writeHead(200, {
          'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
          'Content-Disposition':
            'attachment; filename=ARINC429_EVIDENCE.' + (csv ? 'csv' : 'jsonl'),
          'Cache-Control': 'no-store'
        });
        for await (const line of service.exportLines(q, csv)) {
          if (!res.write(line)) await once(res, 'drain');
        }
        res.end();
      } else if (req.method === 'POST') {
        const { status, data } = await service.post(route, await body(req));
        json(res, status, data);
      } else json(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    } catch (e) {
      if (res.headersSent) {
        res.destroy(e);
        return true;
      }
      json(
        res,
        /^(EACCES|EPERM|ENOSPC|EISDIR)|STORE_OPEN_FAILED/.test(e.code ?? e.message)
          ? 507
          : e.message === 'ID_CONFLICT'
            ? 409
            : 400,
        { error: e.message, storageWarning: '저장 실패 시 기록 보존을 보장하지 않습니다.' }
      );
    }
    return true;
  };
}
