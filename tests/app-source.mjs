// Text of the whole page as the browser assembles it: index.html followed by every local
// stylesheet and script it links, in order. Source-level tests read this instead of index.html
// alone, so moving code from index.html into its own file does not weaken what they check.
import {readFileSync} from 'node:fs';
import {codeText} from './code-text.mjs';

const root=new URL('../',import.meta.url);
const html=readFileSync(new URL('index.html',root),'utf8');
const linked=[...html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="\.\/([^"]+\.(?:js|mjs|css))"/g)].map(m=>m[1]);

import {loadClassicScripts} from './rs232-ais-behaviour.mjs';

// 일반 스크립트(uart-lab.js·radar.js·shell.js)의 함수 하나를 실제 소스 그대로 꺼낸다.
// 들여쓰기나 줄바꿈 같은 코드 모양에 기대지 않으므로, 코드를 정리해도 같은 함수를 꺼낸다.
let classicScripts;
export const functionSource=name=>(classicScripts??=loadClassicScripts()).run(`${name}.toString()`);

export const appSource=html+linked.map(f=>`\n/* ==== ${f} ==== */\n`+codeText(readFileSync(new URL(f,root),'utf8'),f)).join('');
