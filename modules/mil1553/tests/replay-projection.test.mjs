import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseCsv,analyzeRecord} from '../dataset-core.mjs';
import {createReplayProjection,classifyDatasetHash,wordRoute} from '../replay-projection.mjs';
const rows=key=>parseCsv(fs.readFileSync(new URL('../datasets/'+key+'.csv',import.meta.url),'utf8'));
function harness(data){let cursor=-1,session='first',calls=0;const p=createReplayProjection({analysis:i=>{calls++;return analyzeRecord(data[i]);},context:()=>({cursor,sessionId:session,checked:cursor+1,filename:'audit.csv',family:'ISOT_ORIGINAL'}),diagnostics:()=>[]});return {p,move:n=>cursor=n,session:s=>session=s,calls:()=>calls};}
test('projection refuses future records, freezes raw evidence, and rewinds prefix nodes',()=>{
 const h=harness(rows('benign'));assert.equal(h.p.read(),null);assert.equal(h.calls(),0);
 h.move(0);const a=h.p.read();assert.equal(a.sourceRow,2);assert.deepEqual(a.nodes,['RT1']);assert.ok(Object.isFrozen(a.raw));assert.throws(()=>{a.raw.dw0='fake';},TypeError);
 const calls=h.calls();assert.equal(h.p.read(1),null);assert.equal(h.calls(),calls);
 h.move(7);assert.ok(h.p.read().nodes.includes('RT4'));h.move(0);assert.deepEqual(h.p.read().nodes,['RT1']);
 h.session('second');h.move(-1);assert.equal(h.p.read(),null);h.move(0);assert.equal(h.p.read().sessionId,'second');
});
test('ordinary routes, channel B, zero data and all 32 slots retain provenance',()=>{
 const h=harness(rows('benign'));h.move(4);let p=h.p.read();assert.equal(p.route.source,'BC');assert.equal(p.route.target,'RT1');assert.equal(p.words.find(w=>w.key==='dw0').value,0);assert.equal(p.words.find(w=>w.key==='dw0').classification,'RECORDED');
 h.move(6);assert.equal(h.p.read().route.source,'RT4');h.move(7);p=h.p.read();assert.equal(p.words.filter(w=>w.kind==='DATA').length,32);assert.equal(p.words.find(w=>w.kind==='COMMAND').raw,'0x0FC0');
 h.move(25);assert.equal(h.p.read().channel,'B');
});
test('broadcast never invents RT31; ambiguous Mode04 never invents an endpoint',()=>{
 let h=harness(rows('dos2'));h.move(42);let p=h.p.read();assert.equal(p.route.target,'BROADCAST');assert.ok(!p.nodes.includes('RT31'));
 h=harness(rows('logic5'));h.move(41);p=h.p.read();assert.equal(p.route.classification,'UNKNOWN');assert.equal(p.route.source,null);assert.equal(p.route.target,null);assert.equal(p.words.filter(w=>w.kind==='COMMAND').length,0);assert.ok(!p.nodes.includes('RT31'));
});
test('source labels cannot become detected events; missing metadata stays unknown',()=>{
 const h=harness(rows('dos1'));h.move(41);const p=h.p.read();assert.equal(p.annotations.malicious,'true');assert.deepEqual(p.diagnostics,[]);assert.equal(p.capturedParity,'UNKNOWN');assert.equal(p.timingUnit,'UNKNOWN');assert.equal(p.authenticatedIdentity,'UNKNOWN');
});
test('approved source identity uses bytes hash, not a filename or attack label',()=>{
 assert.equal(classifyDatasetHash('32bbf53c2835e1243602db46250d3116895c3a7fab34108391d21042fd3532c6'),'ISOT_ORIGINAL');
 assert.equal(classifyDatasetHash('c1c2b753f3518f7a55e679b089dac02f96e528a54b0383df0cd42135e2936a7f'),'EDUCATIONAL_SYNTHETIC');assert.equal(classifyDatasetHash('unknown'),'LOCAL_UNVERIFIED');
});
test('word selection changes expected role path without inventing STATUS owners',()=>{
 const h=harness(rows('benign'));h.move(6);let p=h.p.read();assert.deepEqual(wordRoute(p,p.words.find(w=>w.kind==='COMMAND')),{source:'BC',target:'RT4',classification:'DERIVED'});
 h.move(9);p=h.p.read();assert.equal(wordRoute(p,p.words.find(w=>w.key==='txSts')).source,'RT1');assert.equal(wordRoute(p,p.words.find(w=>w.key==='rxSts')).source,'RT3');
});
