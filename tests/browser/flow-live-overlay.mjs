// Flight GCS external traffic: LIVE (local server only) vs RECORDED demo (any host). Usage: node tests/browser/flow-live-overlay.mjs <base>
import {chromium} from '../../verification/browser-runtime.mjs';
const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1366,height:768}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto(process.argv[2],{waitUntil:'load'});await page.waitForTimeout(2500);await page.evaluate(()=>window.switchMainTab('flight'));await page.waitForTimeout(2000);
await page.evaluate(()=>{document.getElementById('live-api-panel').open=true;});
await page.click('#live-fetch');await page.waitForFunction(()=>!/CONNECTING/.test(document.getElementById('live-status').textContent),null,{timeout:20000});
const live=await page.textContent('#live-status');
await page.click('#live-recorded');await page.waitForFunction(()=>/RECORDED ·/.test(document.getElementById('live-status').textContent));
const recorded=await page.textContent('#live-status');await page.waitForTimeout(5500);const recorded2=await page.textContent('#live-status');
console.log(JSON.stringify({live,recorded,recorded2,errors}));await browser.close();
