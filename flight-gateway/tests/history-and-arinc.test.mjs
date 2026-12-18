import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {eligibleWorkspaceRoutes} from '../ui/data-hub.js';
import {inspectPast} from '../ui/csv-workspace.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

test('ARINC original route is enabled, other protocol routes are not',()=>{
  for(const kind of ['ARINC429','ARINC','ARINC 429']){
    assert.deepEqual(eligibleWorkspaceRoutes(kind),{'RS-232':false,CAN:false,'ARINC 429':true,'MIL-STD-1553B':false});
  }
});
test('other source families retain their intended entry routes',()=>{
  assert.equal(eligibleWorkspaceRoutes('CAN').CAN,true);
  assert.equal(eligibleWorkspaceRoutes('RS-232')['RS-232'],true);
  assert.equal(eligibleWorkspaceRoutes('MIL')['MIL-STD-1553B'],true);
  assert.equal(eligibleWorkspaceRoutes('NONE')['ARINC 429'],false);
});
test('no special ARINC-only action buttons in Data Hub',()=>{
  const text=codeText(fs.readFileSync(new URL('../ui/data-hub.js',import.meta.url),'utf8'),new URL('../ui/data-hub.js',import.meta.url));
  assert.doesNotMatch(text,/<button[^>]+id="datahub-arinc-(?:open|diagnose)"/);
  assert.match(text,/id="datahub-route-arinc"/);
});
test('selecting an old UART/CAN record cannot invoke seek or pause',()=>{
  const old=globalThis.document;
  let called=0;
  globalThis.document={getElementById:()=>null};
  try{
    for(const p of ['RS-232','CAN']){
      const replay={cursor:7,snapshot:()=>({sessionId:'t1'}),advance(){called++;throw Error('unexpected seek');}};
      inspectPast(p,replay,4);
      assert.equal(replay.cursor,7);
    }
    assert.equal(called,0);
  } finally {globalThis.document=old;}
});
test('MIL recent-list click does not rewind the playback cursor',()=>{
  const text=codeText(fs.readFileSync(new URL('../../modules/mil1553/dataset-ui.mjs',import.meta.url),'utf8'),new URL('../../modules/mil1553/dataset-ui.mjs',import.meta.url));
  assert.match(text,/button\.onclick=\(\)=>\{stopPlayback\(\);inspectedIndex=i;renderList\(\);renderRecord\(i\);setStatus\(\);\}/);
  assert.doesNotMatch(text,/button\.onclick=\(\)=>\{stopPlayback\(\);jump\(i\);\}/);
});
