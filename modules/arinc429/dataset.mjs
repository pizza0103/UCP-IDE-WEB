/** Read-only, localhost-only NASA ARINC429 CSV paging server. No external packages. */
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as core from './src/dataset-core.mjs';
const root = dirname(fileURLToPath(import.meta.url));
const file = join(root, 'data', 'NASA_ARINC429_FULL_ICD_ENRICHED.csv');
const index = JSON.parse(await readFile(join(root, 'data', 'row_index.json'), 'utf8'));
const manifest = JSON.parse(await readFile(join(root, 'data', 'DATASET_MANIFEST.json'), 'utf8'));
const icd = JSON.parse(await readFile(join(root, 'data', 'icd.json'), 'utf8'));
const faultScenarios = JSON.parse(await readFile(join(root, 'data', 'faults.json'), 'utf8'));
const faultCsvHash = createHash('sha256')
  .update(await readFile(join(root, 'data', 'SYNTHETIC_FAULT_SCENARIOS.csv')))
  .digest('hex');

// fs line source for the shared paging rules in src/dataset-core.mjs (the browser uses gzip chunks instead).
async function* linesFrom(start) {
  const stream = createReadStream(file, { start, highWaterMark: 64 * 1024 });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    yield* lines;
  } finally {
    lines.close();
    stream.destroy();
  }
}
const nearestSecond = seconds => core.nearestSecond(index, seconds);
export const readRows = (from, count) => core.readRows(index, linesFrom, from, count);

export { root, file, index, manifest, icd, faultScenarios, faultCsvHash, nearestSecond, linesFrom };
