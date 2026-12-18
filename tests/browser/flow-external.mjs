// Same visitor flow as flow-full.mjs, but with CSV files that are not the project's own
// (diagnostic-fixtures/external): upload -> recognition -> lab -> replay -> detection, plus the application notices.
// Usage: node tests/browser/flow-external.mjs <baseUrl> [outDir] [width] [height]
import {chromium} from '../../verification/browser-runtime.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';import {fileURLToPath} from 'node:url';
const [base,outArg,w='1366',h='768']=process.argv.slice(2);
const out=outArg||fileURLToPath(new URL('./flow-external/',import.meta.url));mkdirSync(out,{recursive:true});
const ext=name=>fileURLToPath(new URL('../../diagnostic-fixtures/external/'+name,import.meta.url));
const browser=await chromium.launch({channel:process.env.UCP_BROWSER||'chrome',headless:true,args:['--enable-webgl','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:Number(w),height:Number(h)}});
const errors=[];page.on('pageerror',e=>errors.push('PAGEERROR '+e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,160));});
const results=[];
async function step(name,fn){const t=Date.now();try{const detail=await fn();results.push({name,ok:true,detail,ms:Date.now()-t});}catch(e){results.push({name,ok:false,detail:e.message.split('\n')[0].slice(0,300),ms:Date.now()-t});}
 await page.screenshot({path:`${out}/${w}x${h}-ext-${results.length}-${name.replace(/[^\w]+/g,'_')}.png`}).catch(()=>{});}
const must=(cond,msg)=>{if(!cond)throw Error(msg);};
const text=sel=>page.locator(sel).innerText();
async function hub(){await page.evaluate(()=>window.switchMainTab('datahub'));await page.waitForTimeout(400);}
async function connect(protocol){await hub();await page.selectOption('#datahub-harness-protocol',protocol);
 if(/DISCONNECTED/.test(await page.textContent('#cableStatusTitle')))await page.click('#view-datahub .cable-bay-panel');
 must(!/DISCONNECTED/.test(await page.textContent('#cableStatusTitle')),protocol+' harness not connected');}
async function upload(name){await hub();await page.setInputFiles('#datahub-file',ext(name));
 await page.waitForFunction(()=>!/읽는 중|VALIDATING/.test(document.getElementById('datahub-route-status').textContent),null,{timeout:30000});await page.waitForTimeout(500);
 return text('#datahub-route-status');}
async function replay(label,harness,route,view){
 await connect(harness);must(await page.isEnabled(route),'route button disabled');await page.click(route);await page.waitForTimeout(1500);
 const v=page.locator(view);await v.locator('select[data-replay="speed"]').selectOption('600');
 await v.getByRole('button',{name:'▶ 재생'}).click();
 await page.waitForFunction(sel=>/재생 완료/.test(document.querySelector(sel).innerText),view,{timeout:120000});
 const body=await v.innerText();return body.match(/\d[\d,]* \/ [\d,]+ · 검출 \d+ · 재생 완료/)?.[0];}
// The records button toggles; open it only when it is closed (an earlier step may have left it open).
async function records(view){const v=page.locator(view),b=v.getByRole('button',{name:'진단 기록'});if(await b.getAttribute('aria-expanded')!=='true')await b.click();await page.waitForTimeout(800);return v.innerText();}

await page.goto(base,{waitUntil:'load'});await page.waitForTimeout(3000);

await step('RS-232 · NMEA GPS log (not AIS) recognized and replayed',async()=>{
 const s=await upload('RS232_NMEA_GPS_LOG.csv');must(/RS-232/.test(s),'not recognized as RS-232: '+s);
 const st=await replay('RS-232','RS-232','#datahub-route-rs','#view-comm');must(/검출 [1-9]/.test(st||''),'no detection: '+st);
 const r=await records('#view-comm');must(/CHECKSUM_ERROR/.test(r),'no CHECKSUM_ERROR record');return s+' | '+st;});

await step('AIS Radar explains why a GPS log is not AIS traffic',async()=>{
 await page.evaluate(()=>window.switchMainTab('radar'));await page.waitForTimeout(1200);await page.click('#btnRadarPlaySym');await page.waitForTimeout(2500);
 const t=await text('#ais-view-subtitle');must(/RS232_NMEA_GPS_LOG\.csv/.test(t),'radar does not name the lab file: '+t);return t;});

await step('CAN · SavvyCAN car ECU log recognized and replayed',async()=>{
 const s=await upload('CAN_SAVVYCAN_ECU_LOG.csv');must(/CAN/.test(s),'not recognized as CAN: '+s);
 const st=await replay('CAN','CAN','#datahub-route-can','#view-can');must(/검출 [1-9]/.test(st||''),'no detection: '+st);
 const r=await records('#view-can');const found=['DLC_MISMATCH','CAN_ID_INVALID','TIMING_GAP'].filter(k=>r.includes(k));
 must(found.length===3,'expected 3 injected errors, found '+found);return s+' | '+st+' | '+found.join(',');});

await step('Flight GCS explains why an ECU log is not flight data',async()=>{
 await page.evaluate(()=>window.switchMainTab('flight'));await page.waitForTimeout(1200);
 const t=await text('#g9-progress-label');must(/CAN_SAVVYCAN_ECU_LOG\.csv.*비행 DBC/.test(t),'no reason shown: '+t);return t.slice(0,200);});

for(const f of ['CAN_CANDUMP_vcan.log','CAN_HEADERLESS_ECU.csv'])
 await step('CAN · '+f+' recognized and replayed',async()=>{
  const s=await upload(f);must(/CAN/.test(s),'not recognized as CAN: '+s);
  const st=await replay('CAN','CAN','#datahub-route-can','#view-can');must(st,'replay did not finish');return s+' | '+st;});

await step('Mapping form: wrong protocol is refused, right one is applied',async()=>{
 await upload('CAN_SAVVYCAN_ECU_LOG.csv');await page.evaluate(()=>{document.getElementById('datahub-mapping-section').open=true;});
 await page.selectOption('#datahub-map-protocol','MIL-STD-1553B');await page.click('#datahub-map-apply');await page.waitForTimeout(500);
 const bad=await text('#datahub-map-status');must(/CSV_MAPPING_REQUIRED|필수|missing/i.test(bad),'wrong protocol accepted: '+bad);
 await page.selectOption('#datahub-map-protocol','CAN');await page.click('#datahub-map-apply');await page.waitForTimeout(800);
 const ok=await text('#datahub-map-status');must(/적용됨 · CAN/.test(ok),'CAN mapping not applied: '+ok);return bad.slice(0,120)+' | '+ok;});

// Real-tool header labels: recognised with no column choice by the user (mapping form stays closed).
const noForm=async()=>must(!await page.evaluate(()=>document.getElementById('datahub-mapping-section').open),'mapping form opened: the user was asked to pick columns');
for(const [f,want] of [['CAN_PCAN_VIEW_TRACE.csv',['DLC_MISMATCH']],['CAN_KVASER_EXPORT.csv',[]],['CAN_ECU_KOREAN_HEADER.csv',[]]])
 await step('CAN · '+f+' recognized automatically and replayed',async()=>{
  const s=await upload(f);must(/CAN/.test(s),'not recognized as CAN: '+s);await noForm();
  const st=await replay('CAN','CAN','#datahub-route-can','#view-can');must(st,'replay did not finish');
  if(want.length){const r=await records('#view-can');must(want.every(k=>r.includes(k)),'expected '+want);}return s+' | '+st;});
await step('RS-232 · terminal log ("Received Data" column) recognized automatically',async()=>{
 const s=await upload('RS232_TERMINAL_LOG.csv');must(/RS-232/.test(s),'not recognized as RS-232: '+s);await noForm();
 const st=await replay('RS-232','RS-232','#datahub-route-rs','#view-comm');must(/검출 [1-9]/.test(st||''),'no detection: '+st);
 const r=await records('#view-comm');must(/CHECKSUM_ERROR/.test(r),'no CHECKSUM_ERROR record');return s+' | '+st;});

for(const [f,want] of [['ARINC429_FIELD_MONITOR_LOG.csv',['SSM_FAILURE_WARNING','SSM_NO_COMPUTED_DATA','PARITY_ERROR']],['ARINC429_RAW_WORD_LOG.csv',['PARITY_ERROR']],['ARINC429_ANALYZER_EXPORT.csv',['PARITY_ERROR']]])
 await step('ARINC 429 · '+f+' replayed in the ARINC lab',async()=>{
  const s=await upload(f);must(/ARINC/.test(s),'not recognized as ARINC: '+s);
  await connect('ARINC 429');await page.click('#datahub-route-arinc');
  await page.waitForFunction(()=>/로컬 CSV 연결/.test(document.getElementById('datahub-route-status').textContent),null,{timeout:15000});
  await page.waitForFunction(()=>!document.getElementById('view-arinc429').shadowRoot?.getElementById('play')?.disabled,null,{timeout:30000});
  await page.locator('#view-arinc429 #play').click();
  await page.waitForFunction(()=>{const r=document.getElementById('view-arinc429').shadowRoot,g=id=>r.getElementById(id).textContent;return g('rxCount')!=='0'&&g('rxCount')===g('sourceTotal');},null,{timeout:60000});
  await page.locator('#view-arinc429 #arincShowDiagnostics').click();await page.waitForTimeout(800);
  // The full list shows only the latest rows; the error views hold every detection.
  const d2=[];for(const view of ['FAULT','LAYER']){
   await page.evaluate(v=>[...document.getElementById('view-arinc429').shadowRoot.querySelectorAll('[data-diag-view],[data-view]')].find(b=>(b.dataset.diagView||b.dataset.view)===v).click(),view);await page.waitForTimeout(600);
   d2.push(...await page.evaluate(()=>[...document.getElementById('view-arinc429').shadowRoot.querySelectorAll('tbody tr')].filter(t=>t.offsetParent&&/LOCAL CSV/.test(t.textContent)).map(t=>t.textContent)));}
  const found=want.filter(k=>d2.some(t=>t.includes(k)));must(found.length===want.length,'expected '+want+' found '+found);
  must(d2.every(t=>want.some(k=>t.includes(k))),'unexpected detection: '+d2.find(t=>!want.some(k=>t.includes(k))));
  return s+' | rx '+await page.locator('#view-arinc429 #rxCount').innerText()+' | '+found.join(',');});

await step('ARINC 429 · NASA record is restored after a local CSV',async()=>{
 await hub();await page.click('#datahub-nasa');await page.waitForFunction(()=>/무결성 확인 ·/.test(document.getElementById('datahub-nasa-status').textContent),null,{timeout:30000});
 await connect('ARINC 429');await page.click('#datahub-route-arinc');await page.waitForTimeout(2500);
 const d=await page.evaluate(()=>document.getElementById('view-arinc429').shadowRoot.textContent);must(/NASA/.test(d),'NASA not shown');return text('#datahub-route-status');});

await step('MIL-STD-1553B · bus monitor log replayed in the MIL lab',async()=>{
 const s=await upload('MIL1553_BUS_MONITOR_LOG.csv');must(/MIL/.test(s),'not recognized as MIL: '+s);
 await connect('MIL-STD-1553B');await page.click('#datahub-route-mil');await page.waitForTimeout(2000);
 await page.locator('#view-mil1553 #mil1553CsvSpeed').selectOption({index:3});await page.locator('#view-mil1553 #mil1553CsvPlay').click();
 await page.waitForFunction(()=>/160 \/ 160/.test(document.getElementById('view-mil1553').shadowRoot.textContent),null,{timeout:120000});
 const v=page.locator('#view-mil1553');await v.getByRole('button',{name:'진단 기록'}).click();await page.waitForTimeout(1000);
 const t=await page.evaluate(()=>document.getElementById('view-mil1553').shadowRoot.textContent);const found=['MESSAGE_LENGTH_MISMATCH','RT_MESSAGE_ERROR','RT_BUSY'].filter(k=>t.includes(k));
 must(found.length===3,'expected 3 injected errors, found '+found);return s+' | 160/160 | '+found.join(',');});

await step('Mission Console plays the MIL monitor log from the lab',async()=>{
 await page.evaluate(()=>window.switchMainTab('mission'));await page.waitForTimeout(3000);
 const f=page.frameLocator('#app-mission-frame');await f.locator('#playBtn').click();await page.waitForTimeout(5000);
 const t=await f.locator('body').innerText();const n=t.match(/(\d+) \/ 160/)?.[1];must(Number(n)>0,'Mission replay did not advance');return n+' / 160';});

await step('MIL-STD-1553B · monitor export ("Command Word 1") recognized automatically',async()=>{
 const s=await upload('MIL1553_MONITOR_EXPORT.csv');must(/MIL/.test(s),'not recognized as MIL: '+s);await noForm();
 await connect('MIL-STD-1553B');await page.click('#datahub-route-mil');await page.waitForTimeout(2000);
 await page.locator('#view-mil1553 #mil1553CsvSpeed').selectOption({index:3});await page.locator('#view-mil1553 #mil1553CsvPlay').click();
 await page.waitForFunction(()=>/120 \/ 120/.test(document.getElementById('view-mil1553').shadowRoot.textContent),null,{timeout:120000});
 const v=page.locator('#view-mil1553');await v.getByRole('button',{name:'진단 기록'}).click();await page.waitForTimeout(1000);
 const t=await page.evaluate(()=>document.getElementById('view-mil1553').shadowRoot.textContent);const found=['MESSAGE_LENGTH_MISMATCH','RT_BUSY'].filter(k=>t.includes(k));
 must(found.length===2,'expected 2 injected errors, found '+found);return s+' | 120/120 | '+found.join(',');});

await step('Non-protocol CSV stays a generic table with no protocol route',async()=>{
 const s=await upload('NON_PROTOCOL_WEATHER.csv');
 const enabled=await page.evaluate(()=>['rs','can','arinc','mil'].filter(k=>!document.getElementById('datahub-route-'+k).disabled));
 must(!enabled.length,'protocol routes enabled: '+enabled);must(/BLOCKED|매핑/.test(s),'unexpected status: '+s);return s;});

writeFileSync(`${out}/flow-external-${w}x${h}.json`,JSON.stringify({base,runUtc:new Date().toISOString(),results,errors},null,1));
for(const r of results)console.log((r.ok?'PASS ':'FAIL ')+r.name+' :: '+(typeof r.detail==='string'?r.detail:JSON.stringify(r.detail))?.slice(0,240));
console.log('ERRORS',JSON.stringify(errors.slice(0,10)));
await browser.close();if(results.some(r=>!r.ok))process.exitCode=1;
