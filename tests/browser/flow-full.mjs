// Acceptance flow a visitor follows, through the real UI only:
// Data Hub CSV select -> harness connect -> lab -> replay -> detection -> record cause analysis -> application screens.
// Usage: node tests/browser/flow-full.mjs <baseUrl> [outDir] [width] [height]
import {chromium} from '../../verification/browser-runtime.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';import {fileURLToPath} from 'node:url';
const [base,outArg,w='1366',h='768']=process.argv.slice(2);
const out=outArg||fileURLToPath(new URL('./flow-full/',import.meta.url));mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:process.env.UCP_BROWSER||'chrome',headless:true,args:['--enable-webgl','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:Number(w),height:Number(h)}});
const errors=[];page.on('pageerror',e=>errors.push('PAGEERROR '+e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,160));});
page.on('response',r=>{if(r.status()>=400)errors.push('HTTP '+r.status()+' '+r.url());});
page.on('framenavigated',f=>{if(f===page.mainFrame()&&results.length&&!f.url().includes('#'))errors.push('NAVIGATED '+f.url()+' after step '+results.length);});
const results=[];
async function step(name,fn){const t=Date.now();try{const detail=await fn();results.push({name,ok:true,detail,ms:Date.now()-t});}catch(e){results.push({name,ok:false,detail:e.message.split('\n')[0].slice(0,300),ms:Date.now()-t});}
 await page.screenshot({path:`${out}/${w}x${h}-${results.length}-${name.replace(/[^\w]+/g,'_')}.png`}).catch(()=>{});}
const must=(cond,msg)=>{if(!cond)throw Error(msg);};
const openDetails=ids=>page.evaluate(ids=>{for(const id of ids){let e=document.getElementById(id);while(e=e?.parentElement)if(e.tagName==='DETAILS')e.open=true;}},ids);
async function hub(){await page.evaluate(()=>window.switchMainTab('datahub'));await page.waitForTimeout(400);}
async function connect(protocol){await hub();await page.selectOption('#datahub-harness-protocol',protocol);
 if(/DISCONNECTED/.test(await page.textContent('#cableStatusTitle')))await page.click('#view-datahub .cable-bay-panel');
 must(!/DISCONNECTED/.test(await page.textContent('#cableStatusTitle')),protocol+' harness not connected');}
const text=sel=>page.locator(sel).innerText();

await page.goto(base,{waitUntil:'load'});await page.waitForTimeout(3000);

// Every tab must show content on first open (a blank tab once passed the counters below unnoticed).
for(const tab of ['datahub','comm','can','arinc429','mil1553','flight'])
 await step('first screen: '+tab,async()=>{await page.evaluate(t=>window.switchMainTab(t),tab);await page.waitForTimeout(800);// ARINC mounts on first open
  const n=await page.evaluate(t=>{const v=document.getElementById('view-'+t);return (v.shadowRoot?v.shadowRoot.textContent:v.innerText).trim().length;},tab);must(n>200,tab+' tab is blank ('+n+' chars)');return n+' chars';});

// RS-232 and CAN share the CSV replay workspace layout.
for(const [label,btn,harness,route,view,want] of [['RS-232','#datahub-rs-default','RS-232','#datahub-route-rs','#view-comm','CHECKSUM_ERROR'],['CAN','#datahub-can-default','CAN','#datahub-route-can','#view-can','COUNTER']]){
 await step(label+' replay + detection',async()=>{
  await hub();await page.click(btn);await page.waitForTimeout(1500);await connect(harness);
  must(await page.isEnabled(route),'route button disabled');await page.click(route);await page.waitForTimeout(1500);
  const v=page.locator(view);await v.locator('select[data-replay="speed"]').selectOption('600');
  await v.getByRole('button',{name:'▶ 재생'}).click();
  await page.waitForFunction(sel=>/재생 완료/.test(document.querySelector(sel).innerText),view,{timeout:240000});
  const status=(await v.innerText()).match(/\d[\d,]* \/ [\d,]+ · 검출 \d+ · 재생 완료/)?.[0];must(status,'no completion status');return status;});
 await step(label+' cause analysis',async()=>{
  const v=page.locator(view);await v.getByRole('button',{name:'진단 기록'}).click();await page.waitForTimeout(800);
  const row=v.locator('tr:visible').filter({hasText:want}).first();must(await row.count(),'no '+want+' row');await row.click();await page.waitForTimeout(1500);
  const body=await v.innerText();must(/원본|근거|evidence/i.test(body),'no evidence panel');
  if(label==='RS-232'){must(/복구 완료\(모의\)/.test(body),'no RS-232 recovery steps');return want+' row selected · '+body.match(/NAK[^\n]*/)?.[0];}
  return body.slice(body.indexOf(want),body.indexOf(want)+0)||want+' row selected';});
}

await step('ARINC 429 replay + injected parity error detection',async()=>{
 await hub();await page.click('#datahub-nasa');await page.waitForFunction(()=>/무결성 확인 ·/.test(document.getElementById('datahub-nasa-status').textContent),null,{timeout:30000});
 await connect('ARINC 429');await page.click('#datahub-route-arinc');
 await page.waitForFunction(()=>!document.getElementById('view-arinc429').shadowRoot?.getElementById('play')?.disabled,null,{timeout:60000});
 await page.locator('#view-arinc429 #arincShowNasa').click();
 await page.locator('#view-arinc429 #play').click();await page.waitForTimeout(4000);await page.locator('#view-arinc429 #play').click();
 await page.evaluate(()=>{document.getElementById('view-arinc429').shadowRoot.getElementById('advanced-source-tests').open=true;});
 await page.locator('#view-arinc429 #faultParity').click();await page.waitForTimeout(800);
 const g=id=>page.locator('#view-arinc429 #'+id).innerText();
 const r={rx:await g('rxCount'),pass:await g('passCount')};must(Number(r.rx.replace(/,/g,''))>0,'no words decoded');
 r.injected=await page.evaluate(()=>[...document.getElementById('view-arinc429').shadowRoot.querySelectorAll('#traceRows tr')].some(t=>/PARITY_BIT_FLIP.*DETECTED/.test(t.textContent)));must(r.injected,'injected parity flip not detected');return r;});
await step('ARINC 429 cause analysis',async()=>{
 await page.locator('#view-arinc429 #arincShowDiagnostics').click();await page.waitForTimeout(800);
 const row=page.locator('#view-arinc429 tr:visible').filter({hasText:/PARITY/}).first();must(await row.count(),'no PARITY row in diagnostics');await row.click();await page.waitForTimeout(500);
 const d=await page.locator('#view-arinc429 #diagDetail').innerText();must(d.length>20,'empty detail');must(/복구 절차/.test(d),'no ARINC recovery steps');return d.slice(0,160);});

await step('MIL-STD-1553B replay + detection',async()=>{
 await hub();await page.click('#datahub-mil-open');await page.waitForTimeout(1500);await connect('MIL-STD-1553B');await page.click('#datahub-route-mil');await page.waitForTimeout(2000);
 await page.locator('#view-mil1553 #mil1553CsvSpeed').selectOption({index:3});await page.locator('#view-mil1553 #mil1553CsvPlay').click();
 await page.waitForFunction(()=>/210 \/ 210/.test(document.getElementById('view-mil1553').shadowRoot.textContent),null,{timeout:120000});
 return '210 / 210 messages replayed';});
await step('MIL-STD-1553B cause analysis',async()=>{
 const v=page.locator('#view-mil1553');await v.getByRole('button',{name:'진단 기록'}).click();await page.waitForTimeout(1000);
 const rows=v.locator('tr:visible').filter({hasText:/DETECTED/}),count=await rows.count();must(count>0,'no DETECTED rows');
 await rows.first().click();await page.waitForTimeout(500);
 // Message 41 (CSV row 42) carries an injected RESPONSE_TIMEOUT; its detail must show the retry.
 const rec=await page.evaluate(async()=>{const r=document.getElementById('view-mil1553').shadowRoot,seek=r.getElementById('mil1553CsvSeek');seek.value='41';seek.dispatchEvent(new Event('input'));await new Promise(f=>setTimeout(f,1500));return r.querySelector('[data-mil-evidence]')?.textContent.match(/복구 (완료|미확정)[^·]*·[^·]*/)?.[0];});
 must(/복구 완료/.test(rec||''),'no MIL recovery: '+rec);
 return count+' DETECTED rows, first selected · recovery: '+rec;});

// Each application plays the CSV its lab is using: only the application's own play button, no second file.
await step('Flight GCS plays the CAN lab CSV with its play button',async()=>{
 await connect('CAN');await page.evaluate(()=>window.switchMainTab('flight'));await page.waitForTimeout(1200);
 must(/CAN_FLIGHT_ERROR_MIX\.csv/.test(await text('#g9-progress-label')),'GCS does not offer the CAN lab CSV');
 await page.click('#g9-play');await page.waitForTimeout(4000);
 must(/CAN CSV REPLAY/.test(await text('#gcs-transport-mode')),'GCS not on CAN CSV route');
 await page.evaluate(()=>{window.appFlightReplay.seek(12000);});await page.waitForTimeout(800);
 const q=await text('#g15-flight-source-evidence');must(/복구 [1-9]\d*\/[1-9]/.test(q),'no CAN recovery: '+q);return (await text('#g9-progress-label'))+' | '+q.slice(0,150);});

await step('AIS Radar plays the RS-232 lab CSV with its play button',async()=>{
 await connect('RS-232');await page.evaluate(()=>window.switchMainTab('radar'));await page.waitForTimeout(1500);
 await page.click('#btnRadarPlaySym');await page.waitForTimeout(10000);
 const t=await page.evaluate(()=>document.getElementById('view-radar').innerText.match(/RX: \d+|SOURCE HOLD: \d+/g)?.join(' '));
 const log=await text('#ais-view-subtitle');
 must(/RS232_AIS_ERROR_MIX\.csv · 수용/.test(log),'radar did not take the RS-232 lab CSV: '+log);must(/RX: [1-9]/.test(t),'no AIS received: '+t);return t+' | '+log;});

await step('Mission Console plays the MIL lab CSV with its play button',async()=>{
 await page.evaluate(()=>window.switchMainTab('mission'));await page.waitForTimeout(3000);
 const f=page.frameLocator('#app-mission-frame');await f.locator('#playBtn').click();await page.waitForTimeout(5000);
 must(await f.locator('#sourceSelect').inputValue()==='EDUCATIONAL_CSV','Mission did not take the MIL lab CSV');const t=await f.locator('body').innerText();
 const n=t.match(/(\d+) \/ 210/)?.[1];must(Number(n)>0,'Mission replay did not advance');return n+' / 210 messages · '+(t.match(/MIL 실습 CSV[^\n]*/)?.[0]||'');});

// ---- Direct practice: binary bit cells (0 -> 1 -> P) and silent errors, by real clicks ----
// Earlier steps leave each lab in CSV replay mode; switch back to direct practice first.
const direct=async view=>{const b=page.locator(view).getByRole('button',{name:/직접 실습/}).first();if(await b.count())await b.click();await page.waitForTimeout(600);};
const sr=(host,fn,arg)=>page.evaluate(([h,f,a])=>new Function('r','a',f)(document.getElementById(h).shadowRoot,a),[host,fn,arg]);
await step('RS-232 bit cells + silent error: 0xC3 received as 0x43 and ACCEPTED',async()=>{
 await connect('RS-232');await page.evaluate(()=>window.switchMainTab('comm'));await page.waitForTimeout(800);await direct('#view-comm');
 await page.evaluate(()=>{for(const x of ['tx','rx']){const d=document.getElementById(x+'DataBits');d.value='8';d.dispatchEvent(new Event('change'));const q=document.getElementById(x+'Parity');q.value='Even';q.dispatchEvent(new Event('change'));}});
 const cells=page.locator('#rs232BitCells .bitcells-row button'),want='11000011';
 for(let i=0;i<8;i++)for(let k=0;k<3&&await cells.nth(i).textContent()!==want[i];k++)await cells.nth(i).click();
 must(await page.inputValue('#txDataInput')==='0b11000011','cells did not write the input');
 await page.selectOption('#txSilentFault','MSB_LOSS');await page.click('.btn-transmit');await page.waitForTimeout(600);
 const rx=await text('#statusDecoded'),hw=await text('#statusRxHw'),log=await text('#terminalLog');await page.selectOption('#txSilentFault','NONE');
 must(rx==='0x43'&&/ACCEPTED/.test(hw)&&/SILENT ERROR/.test(log),`rx ${rx} ${hw}`);return `sent 11000011 → rx ${rx} · ${hw} · SILENT ERROR card`;});
await step('CAN bit cells with P + silent error (CRC/ACK pass, DATA changed)',async()=>{
 await connect('CAN');await page.evaluate(()=>window.switchMainTab('can'));await page.waitForTimeout(800);await direct('#view-can');
 await page.evaluate(()=>{const d=document.querySelector('.ui-manual-editor');if(d)d.open=true;});
 await page.click('#ui-binary-add');const rows=page.locator('#ui-binary-data-list .ui-binary-byte-row'),last=rows.nth(await rows.count()-1).locator('.ui-binary-bit');
 for(let i=0;i<8;i++){await last.nth(i).click();await last.nth(i).click();}
 must(await page.inputValue('#ui-manual-dlc')==='4','all-P byte was counted in DLC');
 await page.selectOption('#ui-silent-fault','PAYLOAD_BEFORE_CRC');await page.click('#ui-manual-send');await page.waitForTimeout(800);
 const r=await text('#ui-manual-result');await page.selectOption('#ui-silent-fault','NONE');must(/조용한 오류: 수신기는 CRC·ACK 정상으로 승인/.test(r),r);return r.slice(0,200);});
await step('ARINC 429 field bit cells + silent 2-bit DATA error (parity passes)',async()=>{
 await connect('ARINC 429');await page.evaluate(()=>window.switchMainTab('arinc429'));await page.waitForTimeout(2500);await direct('#view-arinc429');
 await page.locator('#view-arinc429 .arinc-bit-cells [data-field="data"] button').nth(18).click();
 await page.locator('#view-arinc429 #arincDecodeWord').click();await page.waitForTimeout(400);
 const before=await sr('view-arinc429',"return r.getElementById('labReading').textContent");
 await page.locator('#view-arinc429 #arincSilentFault').click();await page.waitForTimeout(500);
 const calc=await sr('view-arinc429',"return r.getElementById('arincDecodeCalculation').textContent");
 must(/조용한 오류.*수신 승인/.test(calc),calc);return before+' → '+calc.slice(0,160);});
await step('MIL-STD-1553B RT/SA/DATA bit cells + silent error (accepted, value changed)',async()=>{
 await connect('MIL-STD-1553B');await page.evaluate(()=>window.switchMainTab('mil1553'));await page.waitForTimeout(2500);await direct('#view-mil1553');
 await page.locator('#view-mil1553 .mil1553-bitcells [data-field="d0"] button').nth(0).click();
 must(/^0b1/.test(await sr('view-mil1553',"return r.getElementById('mil1553Data').value")),'DATA cell did not update the input');
 await page.locator('#view-mil1553 #mil1553Fault').selectOption('DATA_VALID_PARITY');await page.locator('#view-mil1553 #mil1553Send').click();await page.waitForTimeout(600);
 const v=await sr('view-mil1553',"return r.getElementById('mil1553Verdict').textContent+' · '+r.getElementById('mil1553Diagnosis').textContent");
 await page.locator('#view-mil1553 #mil1553Fault').selectOption('NONE');must(/수신 승인.*조용한 오류/.test(v),v);return v.slice(0,200);});

writeFileSync(`${out}/flow-full-${w}x${h}.json`,JSON.stringify({base,runUtc:new Date().toISOString(),results,errors},null,1));
for(const r of results)console.log((r.ok?'PASS ':'FAIL ')+r.name+' :: '+(typeof r.detail==='string'?r.detail:JSON.stringify(r.detail))?.slice(0,220));
console.log('ERRORS',JSON.stringify(errors.slice(0,10)));
await browser.close();if(results.some(r=>!r.ok))process.exitCode=1;
