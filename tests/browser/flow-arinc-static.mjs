// Static-host check (no /api): Data Hub NASA preview, ARINC replay + seek, CAN diagnostic practice.
// Usage: node tests/browser/flow-arinc-static.mjs http://127.0.0.1:8792/UCP-IDE-WEB/
import {chromium} from '../../verification/browser-runtime.mjs';
const base=process.argv[2];
const browser=await chromium.launch({channel:'chrome',headless:true});
const page=await browser.newPage({viewport:{width:1366,height:768}});
const errors=[];page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,200));});page.on('pageerror',e=>errors.push('PAGEERROR '+e.message));
page.on('response',r=>{if(r.status()>=400)errors.push('HTTP '+r.status()+' '+r.url());});
await page.goto(base,{waitUntil:'load'});await page.waitForTimeout(3000);
const out={};
await page.click('#datahub-nasa');await page.waitForFunction(()=>/무결성 확인 ·/.test(document.getElementById('datahub-nasa-status')?.textContent||''),null,{timeout:30000}).catch(()=>{});
out.dataHubNasa=await page.evaluate(()=>document.getElementById('datahub-nasa-status')?.textContent);
out.dataHubPreviewRows=await page.evaluate(()=>document.querySelectorAll('#datahub-preview tr').length);
// Requirement D5: replay is blocked until the user connects the protocol's virtual harness in Data Hub.
await page.selectOption('#datahub-harness-protocol','ARINC 429');await page.click('#view-datahub .cable-bay-panel');
out.harness=await page.evaluate(()=>document.getElementById('cableStatusTitle')?.textContent);
await page.evaluate(()=>window.switchMainTab('arinc429'));
const sr=sel=>`#view-arinc429 ${sel}`; // Playwright CSS pierces open shadow roots
await page.waitForFunction(()=>{const r=document.getElementById('view-arinc429').shadowRoot;return r&&!r.getElementById('play')?.disabled;},null,{timeout:60000});
out.sourceStatus=await page.locator(sr('#sourceStatus')).textContent();
await page.locator(sr('#arincShowNasa')).click();await page.locator(sr('#play')).click();await page.waitForTimeout(8000);
const counts=()=>page.evaluate(()=>{const r=document.getElementById('view-arinc429').shadowRoot,g=id=>r.getElementById(id)?.textContent;return {rx:g('rxCount'),pass:g('passCount'),fail:g('failCount')};});
out.afterPlay8s=await counts();
await page.locator(sr('#play')).click(); // pause
await page.evaluate(()=>{const s=document.getElementById('view-arinc429').shadowRoot.getElementById('seek');s.value='5000';s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));});
await page.waitForTimeout(6000);
out.afterSeek5000=await counts();out.seekStatus=await page.locator(sr('#sourceStatus')).textContent();
await page.evaluate(()=>window.switchMainTab('can'));await page.waitForTimeout(1500);
await page.evaluate(()=>{const d=document.getElementById('diagnostic-practice');if(d)d.open=true;document.getElementById('practice-new')?.click();});
await page.waitForTimeout(1500);out.canPractice=await page.evaluate(()=>document.getElementById('practice-status')?.textContent);
out.errors=errors;console.log(JSON.stringify(out,null,1));await browser.close();
