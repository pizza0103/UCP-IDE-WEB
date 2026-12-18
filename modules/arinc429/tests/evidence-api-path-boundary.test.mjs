import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createEvidenceApi} from '../evidence-api.mjs';

test('evidence store path containment uses directory boundaries, not string prefixes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'app-path-boundary-'));
  const project = join(base, 'app');
  const arincRoot = join(project, 'modules', 'arinc429');
  const oldDir = process.env.UCP_ARINC_DATA_DIR;
  try {
    await mkdir(join(arincRoot,'data'),{recursive:true});
    await writeFile(join(arincRoot,'data','icd.json'),'{}');
    const opts = {root:arincRoot,icd:{entries:[]},manifest:{},readRows:async()=>({rows:[]})};
    const expectedRejected = [
      project,
      join(project,'modules'),
      join(project,'modules','arinc429','data'),
      join(project,'evidence-store'),
      resolve(project,'subdir','..')
    ];
    for (const dir of expectedRejected) {
      process.env.UCP_ARINC_DATA_DIR = dir;
      assert.throws(() => createEvidenceApi(opts), /STORE_MUST_BE_OUTSIDE_DATASETS/, `must reject ${dir}`);
    }
    const expectedAllowed = [
      join(base,'appdata'),
      join(base,'app-backup'),
      join(base,'evidence-store'),
      resolve(project,'..','appdata')
    ];
    for (const dir of expectedAllowed) {
      process.env.UCP_ARINC_DATA_DIR = dir;
      assert.equal(typeof createEvidenceApi(opts),'function',`must allow ${dir}`);
    }
  } finally {
    if (oldDir === undefined) delete process.env.UCP_ARINC_DATA_DIR;
    else process.env.UCP_ARINC_DATA_DIR=oldDir;
    await rm(base,{recursive:true,force:true});
  }
});
