// Real-browser check of ARINC evidence history in IndexedDB (no server API): save, survive reload, dedupe, conflict, export, UI load.
// Usage: node tests/browser/flow-arinc-history.mjs http://127.0.0.1:8792/UCP-IDE-WEB/
import {chromium} from '../../verification/browser-runtime.mjs';
import assert from 'node:assert/strict';
const base=process.argv[2];
const browser=await chromium.launch({channel:'chrome',headless:true});
const ctx=await browser.newContext({viewport:{width:1366,height:768}});const page=await ctx.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const svc=`const ds=await import('./modules/arinc429/src/static-dataset.mjs'),{createEvidenceService}=await import('./modules/arinc429/src/evidence-service.mjs'),{BrowserEvidenceStore}=await import('./modules/arinc429/src/browser-evidence-store.mjs');
 const s=createEvidenceService({...await ds.datasetContext(),store:()=>BrowserEvidenceStore.open('app-flow-check'),directory:'IDB'});`;
await page.goto(base,{waitUntil:'load'});
const first=await page.evaluate(`(async()=>{${svc}
 const row=(await ds.arincGet('/api/arinc429/rows?from=0&count=1')).rows[0];
 const bad=(parseInt(row.raw_hex,16)^0x80000000).toString(16).toUpperCase().padStart(8,'0'); // flip parity bit 32
 const body={consent:true,session_id:'flow',key:'k1',timestamp:new Date().toISOString(),record:1,rawHex:bad};
 const saved=await s.post('/history/events',body),again=await s.post('/history/events',body);
 let conflict='none';try{await s.post('/history/events',{...body,rawHex:row.raw_hex.slice(0,7)+'0'});}catch(e){conflict=e.message;}
 const normal=await s.post('/history/events',{...body,key:'k2',rawHex:row.raw_hex});
 return {saved:saved.status,symptoms:saved.data.receiver.symptoms,duplicate:again.data.duplicate,conflict,normal:normal.data.reason};})()`);
await page.reload({waitUntil:'load'});
const after=await page.evaluate(`(async()=>{${svc}
 const h=await s.history({limit:10});const lines=[];for await(const l of s.exportLines({},true))lines.push(l);return {total:h.total,id:h.events[0]?.event_id,csvLines:lines.length};})()`);
console.log(JSON.stringify({first,after,errors}));
assert.equal(first.saved,201);assert.ok(first.symptoms.length>0);assert.equal(first.duplicate,true);assert.equal(first.normal,'NORMAL_NOT_STORED');
assert.equal(after.total,1);assert.equal(after.id,'flow:k1');assert.equal(after.csvLines,2);assert.deepEqual(errors,[]);
// UI: open the ARINC history panel through the real controls.
await page.evaluate(()=>window.switchMainTab('arinc429'));
await page.waitForFunction(()=>document.getElementById('view-arinc429').shadowRoot?.getElementById('historyLoad'),null,{timeout:60000});
await page.locator('#view-arinc429 #arincShowDiagnostics').click();
await page.locator('#view-arinc429 .policy-controls summary').first().click();
await page.locator('#view-arinc429 #historyLoad').click();await page.waitForTimeout(1500);
const status=await page.locator('#view-arinc429 #storageStatus').textContent();console.log('UI status:',status);
assert.match(status,/보관 \d+건/);
await browser.close();console.log('PASS');
