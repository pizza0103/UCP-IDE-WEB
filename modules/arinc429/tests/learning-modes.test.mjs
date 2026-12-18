import test from 'node:test';
import assert from 'node:assert/strict';
import {mountArincLearningModes} from '../src/learning-modes.mjs';
function elem(){const classes=new Set();const handlers={};const attrs={};return {hidden:false,classList:{toggle:(x,b)=>b?classes.add(x):classes.delete(x),contains:x=>classes.has(x)},setAttribute:(k,v)=>attrs[k]=v,getAttribute:k=>attrs[k],addEventListener:(k,cb)=>handlers[k]=cb,click:()=>handlers.click()};}
test('direct training hides NASA controls and switching restores NASA and diagnostics without losing state',()=>{
 const all=Object.fromEntries(['arincShowLab','arincShowNasa','fmsWorkspace'].map(k=>[k,elem()]));
 all.fmsWorkspace.hidden=true;
 const shell=elem(),lab=elem(),nasa=elem(),transport=elem(),metrics=elem();
 const root={getElementById:k=>all[k],querySelector:k=>({'.shell':shell,'.lab-panel':lab,'.nasa-panel':nasa,'.transport':transport,'.metrics':metrics})[k]};
 const prevRAF=globalThis.requestAnimationFrame,prevWin=globalThis.window;
 globalThis.requestAnimationFrame=()=>{};globalThis.window={dispatchEvent(){}};
 try{
   const mode=mountArincLearningModes(root);
   assert.equal(lab.hidden,false);assert.equal(nasa.hidden,true);assert.equal(transport.hidden,true);assert.equal(metrics.hidden,true);assert.ok(shell.classList.contains('arinc-basic-mode'));
   all.arincShowNasa.click();assert.equal(lab.hidden,true);assert.equal(nasa.hidden,false);assert.equal(transport.hidden,false);assert.equal(all.arincShowNasa.getAttribute('aria-pressed'),'true');
   all.fmsWorkspace.hidden=false;mode.refresh();assert.equal(lab.hidden,true);assert.equal(nasa.hidden,true);assert.equal(transport.hidden,false);assert.equal(metrics.hidden,false);
   all.fmsWorkspace.hidden=true;mode.refresh();assert.equal(nasa.hidden,false);
   all.arincShowLab.click();assert.equal(lab.hidden,false);assert.equal(nasa.hidden,true);
 }finally {globalThis.requestAnimationFrame=prevRAF;globalThis.window=prevWin;}
});
