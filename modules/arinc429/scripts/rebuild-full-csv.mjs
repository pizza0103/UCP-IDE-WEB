// Rebuilds the full NASA ARINC 429 CSV (294 MB, not in git) from the gzip chunks that are in git.
// The reverse of build-web-chunks.mjs. Writes only if the result matches DATASET_MANIFEST's SHA-256.
// Usage: node modules/arinc429/scripts/rebuild-full-csv.mjs
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
const data=new URL('../data/',import.meta.url);
const web=JSON.parse(await readFile(new URL('web/chunks.json',data),'utf8'));
const manifest=JSON.parse(await readFile(new URL('DATASET_MANIFEST.json',data),'utf8'));
const parts=[];
for(const c of web.chunks)parts.push(gunzipSync(await readFile(new URL('web/'+c.file,data))));
const csv=Buffer.concat(parts);
const hash=createHash('sha256').update(csv).digest('hex');
if(hash!==manifest.output_csv_sha256)throw Error('Rebuilt CSV does not match the manifest SHA-256; nothing written.');
await writeFile(new URL('NASA_ARINC429_FULL_ICD_ENRICHED.csv',data),csv);
console.log(`Rebuilt NASA_ARINC429_FULL_ICD_ENRICHED.csv: ${csv.length.toLocaleString()} bytes, SHA-256 matches the manifest.`);
