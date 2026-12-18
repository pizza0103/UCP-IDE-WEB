import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installRs232ResponsiveLayout} from '../ui/rs232-responsive.js';
import {codeText} from '../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const map=codeText(readFileSync(new URL('../ui/flight-map.js',import.meta.url),'utf8'),new URL('../ui/flight-map.js',import.meta.url));
const index=codeText(readFileSync(new URL('../index.js',import.meta.url),'utf8'),new URL('../index.js',import.meta.url));
const css=codeText(readFileSync(new URL('../ui/rs232-responsive.css',import.meta.url),'utf8'),new URL('../ui/rs232-responsive.css',import.meta.url));

test('map does not mount an independent history transport bar',()=>{
 assert.doesNotMatch(map,/node\.append\(historyBar\)/);
 assert.doesNotMatch(map,/const historyBar=document\.createElement/);
 assert.match(map,/RX history remains available/);
 assert.match(map,/function refreshHistory\(s\)/);
});

test('GCS source transport remains connected to existing replay controller',()=>{
 assert.match(index,/seekSourceRow/);
 assert.match(index,/replaySnapshot/);
 assert.match(index,/installRs232ResponsiveLayout\(\);markup\(\)/);
});

test('gateway action moves into stream panel without cloned command or handler',()=>{
 const nodes={};
 const stream={children:[],appendChild(x){x.parentElement=this;this.children.push(x)}};
 const command={parentElement:{},classList:{add(v){this.value=v}},removeAttribute(k){this.removed=k}};
 nodes.uiStreamInput=stream;nodes['app-convert-to-can']=command;
 const head={children:[],appendChild(x){this.children.push(x)}};
 const doc={head,getElementById(k){return nodes[k]||head.children.find(x=>x.id===k)||null},createElement(k){return {tagName:k}}};
 assert.equal(installRs232ResponsiveLayout(doc),true);
 assert.equal(command.parentElement,stream);
 assert.equal(command.removed,'style');
 assert.equal(command.classList.value,'app-convert-to-can-responsive');
 assert.equal(head.children.length,1);
 assert.equal(installRs232ResponsiveLayout(doc),true);
 assert.equal(head.children.length,1);
 assert.equal(stream.children.length,1);
 assert.match(css,/width:100%/);
});

test('map display still reads verified RX positions and avoids synthetic pose',()=>{
 assert.match(map,/receivedPositionHistory\(frames\)/);
 assert.match(map,/receivedFlightPose\(telemetry\)/);
 assert.match(map,/shouldDisplay2DPosition/);
});
