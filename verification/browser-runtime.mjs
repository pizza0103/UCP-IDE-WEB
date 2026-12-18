import {createRequire} from 'node:module';
import path from 'node:path';
const candidates=[process.env.PLAYWRIGHT_MODULE_ROOT,path.join(process.env.USERPROFILE||'',' .cache'.trim(),'codex-runtimes','codex-primary-runtime','dependencies','node','node_modules')].filter(Boolean);
let playwright;
try{playwright=createRequire(import.meta.url)('playwright');}catch{
 for(const root of candidates){try{playwright=createRequire(path.join(root,'package.json'))('playwright');break;}catch{}}
}
if(!playwright)throw Error('Playwright not found. Run npm install --no-save playwright, or set PLAYWRIGHT_MODULE_ROOT to a node_modules folder.');
export const chromium=playwright.chromium;
