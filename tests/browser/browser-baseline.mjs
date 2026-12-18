// Read-only smoke baseline: opens each main tab at 3 viewports, records console errors,
// failed requests, horizontal overflow and the active view's size. Changes no app state beyond tab clicks.
// Usage: node tests/browser/browser-baseline.mjs http://127.0.0.1:8791/ [outDir]
import {chromium} from '../../verification/browser-runtime.mjs';
import {mkdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const base = process.argv[2] || 'http://127.0.0.1:8791/';
const out = process.argv[3] || fileURLToPath(new URL('./', import.meta.url));
mkdirSync(out, {recursive: true});
const tabs = ['datahub', 'comm', 'can', 'arinc429', 'mil1553', 'flight', 'mission', 'radar'];
const viewports = [[1280, 720], [1366, 768], [1920, 1080]];
const browser = await chromium.launch({channel: 'chrome', headless: true, args: ['--enable-webgl', '--enable-unsafe-swiftshader']});
const results = [];
for (const [w, h] of viewports) {
  const page = await browser.newPage({viewport: {width: w, height: h}});
  let bucket = {console: [], pageerror: [], requestfailed: [], http4xx5xx: []};
  page.on('console', m => { if (m.type() === 'error') bucket.console.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => bucket.pageerror.push(String(e.message).slice(0, 300)));
  page.on('requestfailed', r => bucket.requestfailed.push(r.url().replace(base, '/') + ' ' + (r.failure()?.errorText || '')));
  page.on('response', r => { if (r.status() >= 400) bucket.http4xx5xx.push(r.status() + ' ' + r.url().replace(base, '/')); });
  await page.goto(base, {waitUntil: 'load', timeout: 60000});
  await page.waitForTimeout(4000);
  const loadErrors = bucket; bucket = {console: [], pageerror: [], requestfailed: [], http4xx5xx: []};
  results.push({viewport: `${w}x${h}`, tab: '(initial load)', ...loadErrors});
  for (const tab of tabs) {
    await page.evaluate(t => window.switchMainTab(t), tab);
    await page.waitForTimeout(tab === 'arinc429' || tab === 'radar' || tab === 'flight' ? 5000 : 2500);
    const m = await page.evaluate(t => {
      const v = document.getElementById('view-' + t);
      const r = v?.getBoundingClientRect();
      const de = document.documentElement;
      return {viewFound: !!v, viewActive: !!v?.classList.contains('active'), viewW: Math.round(r?.width || 0), viewH: Math.round(r?.height || 0),
        hOverflowPx: Math.max(0, de.scrollWidth - de.clientWidth), docHeight: de.scrollHeight};
    }, tab);
    await page.screenshot({path: `${out}/shot-${w}x${h}-${tab}.png`});
    results.push({viewport: `${w}x${h}`, tab, ...m, ...bucket});
    bucket = {console: [], pageerror: [], requestfailed: [], http4xx5xx: []};
  }
  await page.close();
}
await browser.close();
writeFileSync(`${out}/browser-baseline.json`, JSON.stringify({base, runUtc: new Date().toISOString(), results}, null, 1));
for (const r of results) console.log(`${r.viewport} ${r.tab.padEnd(15)} view=${r.viewW ?? '-'}x${r.viewH ?? '-'} hOverflow=${r.hOverflowPx ?? '-'} consoleErr=${r.console.length} pageErr=${r.pageerror.length} reqFail=${r.requestfailed.length} http>=400=${r.http4xx5xx.length}`);
