import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getMil1553InputState} from '../input-state.mjs';
import {codeText} from '../../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)
const controls=(model,broadcast=false)=>getMil1553InputState(model,broadcast);
test('BC → RT shows target RT, SA and DATA, not source RT',()=>{
 const c=controls('BC_TO_RT');
 assert.equal(c.showRt,true);assert.equal(c.showSourceRt,false);
 assert.equal(c.showSa,true);assert.equal(c.showData,true);
 assert.equal(c.showModeBroadcast,false);assert.equal(c.showActuator,true);
});
test('RT → BC keeps data and targeted RT inputs',()=>{
 const c=controls('RT_TO_BC');
 assert.equal(c.showRt,true);assert.equal(c.showSa,true);assert.equal(c.showData,true);
 assert.equal(c.showSourceRt,false);
});
test('RT → RT additionally shows source RT',()=>{
 const c=controls('RT_TO_RT');
 assert.equal(c.showRt,true);assert.equal(c.showSourceRt,true);
 assert.equal(c.showSa,true);assert.equal(c.showData,true);
});
test('normal Broadcast hides individual RT while keeping SA and DATA',()=>{
 const c=controls('BROADCAST');
 assert.equal(c.broadcast,true);assert.equal(c.showRt,false);
 assert.equal(c.showSourceRt,false);assert.equal(c.showSa,true);assert.equal(c.showData,true);
 assert.equal(c.showActuator,false);
});
test('Unicast Mode Sync hides data/SA/source RT and shows target RT',()=>{
 const c=controls('MODE_SYNC');
 assert.equal(c.broadcast,false);assert.equal(c.showModeBroadcast,true);
 assert.equal(c.showRt,true);assert.equal(c.showSourceRt,false);
 assert.equal(c.showSa,false);assert.equal(c.showData,false);
});
test('Broadcast Mode Sync hides all unused fields without data',()=>{
 const c=controls('MODE_SYNC',true);
 assert.equal(c.broadcast,true);assert.equal(c.showModeBroadcast,true);
 assert.equal(c.showRt,false);assert.equal(c.showSourceRt,false);
 assert.equal(c.showSa,false);assert.equal(c.showData,false);
});
test('unsupported models do not silently change control state',()=>{
 assert.throws(()=>controls('UNKNOWN'),/UNSUPPORTED_1553_MODEL/);
});
test('HTML contains controlled wrapper elements used by the UI',()=>{
 const html=codeText(readFileSync(new URL('../view.html',import.meta.url),'utf8'),new URL('../view.html',import.meta.url));
 const ui=codeText(readFileSync(new URL('../ui.mjs',import.meta.url),'utf8'),new URL('../ui.mjs',import.meta.url));
 for(const id of ['mil1553RtWrap','mil1553SourceRtWrap','mil1553SaWrap','mil1553DataWrap','mil1553PayloadKindWrap']){
  assert.ok(html.includes(`id="${id}"`),`HTML lacks ${id}`);
  assert.ok(ui.includes(`'${id}'`),`UI missing visibility logic for ${id}`);
 }
 assert.ok(!html.includes('mil1553ModeBroadcastWrap'));
 assert.ok(html.includes('id="mil1553PayloadKind"'));
 assert.ok(ui.includes("get('mil1553PayloadKind')"));
 assert.ok(ui.includes('input.disabled=!visible'));
 assert.ok(ui.includes("wrapper.style.display=visible?'':'none'"));
});
