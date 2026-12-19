import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 NO_DATA_MODE_CODES,BROADCAST_MODE_CODES,MODELS,decodeCommand,decodeStatus,encodeStatus,
 makeMessage,injectFault,receiveMessage,oddParityBit,createWord,encodeCommand
} from '../core.mjs';
import {MODE_LESSONS,modeLabInitial,rtModeState,simulateModeCommand} from '../mode-lab.mjs';
import {codeText} from '../../../tests/code-text.mjs'; // compares code without layout spaces (code is Prettier-formatted)

const codes=[0,1,2,3,4,5,6,7,8];
const broadcasts=[1,3,4,5,6,7,8];
for(const code of codes)test(`mode ${code} direct uses 5-bit code / no data / one status`,()=>{
 const msg=makeMessage(MODELS.MODE_SYNC,{rt:5,modeCode:code});
 assert.deepEqual(msg.words.map(w=>w.kind),['COMMAND','STATUS']);
 const cmd=decodeCommand(msg.words[0].value);
 assert.equal(cmd.mode,true);assert.equal(cmd.tr,1);assert.equal(cmd.modeCode,code);
 assert.equal(cmd.rt,5);assert.equal(receiveMessage(msg).verdict,'ACCEPT');
 assert.equal(msg.words.filter(w=>w.kind==='DATA').length,0);
});
for(const code of broadcasts)test(`mode ${code} broadcast has 1 command only`,()=>{
 const msg=makeMessage(MODELS.MODE_SYNC,{broadcast:true,modeCode:code});
 assert.equal(msg.words.length,1);assert.equal(decodeCommand(msg.words[0].value).rt,31);
 assert.equal(receiveMessage(msg).verdict,'ACCEPT');
});
for(const code of [0,2])test(`mode ${code} broadcast blocked by producer and independent receiver`,()=>{
 assert.throws(()=>makeMessage(MODELS.MODE_SYNC,{modeCode:code,broadcast:true}),/MODE_BROADCAST_FORBIDDEN/);
 const wire={words:[createWord('COMMAND',encodeCommand({rt:31,tr:1,sa:0,count:code}),'BC')]};
 const response=receiveMessage(wire);assert.equal(response.verdict,'REJECT');
 assert.ok(response.errors.includes('MODE_BROADCAST_FORBIDDEN'));
});
test('unsupported/no-data T/R=0 errors are diagnosed independently',()=>{
 const msg={words:[createWord('COMMAND',encodeCommand({rt:5,tr:0,sa:0,count:1}),'BC'),createWord('STATUS',encodeStatus(5),'RT5')]};
 assert.equal(receiveMessage(msg).verdict,'REJECT');
 assert.ok(receiveMessage(msg).errors.includes('UNSUPPORTED_MODE_CODE'));
 assert.throws(()=>makeMessage(MODELS.MODE_SYNC,{modeCode:9}),/UNSUPPORTED_MODE_CODE/);
});
test('RT=0 is valid for unicast mode and legacy normal model',()=>{
 assert.equal(receiveMessage(makeMessage(MODELS.MODE_SYNC,{modeCode:1,rt:0})).verdict,'ACCEPT');
 assert.equal(receiveMessage(makeMessage(MODELS.BC_TO_RT,{rt:0})).verdict,'ACCEPT');
});
test('Broadcast BR flag survives a followup Transmit Status Word',()=>{
 const initial=modeLabInitial();
 const broadcast=simulateModeCommand(initial,{rt:5,modeCode:1,broadcast:true});
 assert.equal(broadcast.statusOnWire,false);assert.equal(broadcast.targetCount,31);
 assert.equal(decodeStatus(rtModeState(broadcast.next,5).lastStatus).flags.broadcastReceived,true);
 const probe=simulateModeCommand(broadcast.next,{rt:5,modeCode:2});
 assert.equal(decodeStatus(probe.statusValue).flags.broadcastReceived,true);
 const m=makeMessage(MODELS.MODE_SYNC,{rt:5,modeCode:2,modeStatusValue:probe.statusValue});
 assert.equal(receiveMessage(m).verdict,'ACCEPT');
 assert.equal(decodeStatus(m.words[1].value).flags.broadcastReceived,true);
 assert.equal(rtModeState(probe.next,5).lastStatus,probe.statusValue);
 const after=simulateModeCommand(probe.next,{rt:5,modeCode:1});
 assert.equal(decodeStatus(rtModeState(after.next,5).lastStatus).flags.broadcastReceived,false);
});
test('dynamic bus control accept/decline changes DB bit and controller model',()=>{
 let state=modeLabInitial();
 const refused=simulateModeCommand(state,{rt:7,modeCode:0,accept:false});
 assert.equal(refused.next.controller,'BC');
 assert.equal(decodeStatus(refused.statusValue).flags.dynamicBusControl,false);
 const agreed=simulateModeCommand(state,{rt:7,modeCode:0,accept:true});
 assert.equal(agreed.next.controller,'RT7');
 assert.equal(decodeStatus(agreed.statusValue).flags.dynamicBusControl,true);
});
test('shutdown on A affects only B TX; restore on A affects B TX',()=>{
 const down=simulateModeCommand(modeLabInitial(),{rt:5,modeCode:4,bus:'A'});
 assert.equal(rtModeState(down.next,5).busA,true);
 assert.equal(rtModeState(down.next,5).busB,false);
 const up=simulateModeCommand(down.next,{rt:5,modeCode:5,bus:'A'});
 assert.equal(rtModeState(up.next,5).busB,true);
 const reverse=simulateModeCommand(up.next,{rt:5,modeCode:4,bus:'B'});
 assert.equal(rtModeState(reverse.next,5).busA,false);
});
test('self test requested and reset restores bus state, keeps no timed PASS claims',()=>{
 const start=simulateModeCommand(modeLabInitial(),{rt:6,modeCode:3});
 assert.equal(rtModeState(start.next,6).selfTest,'REQUESTED');
 const down=simulateModeCommand(start.next,{rt:6,modeCode:4});
 assert.equal(rtModeState(down.next,6).busB,false);
 const reset=simulateModeCommand(down.next,{rt:6,modeCode:8});
 assert.equal(rtModeState(reset.next,6).busB,true);
 assert.equal(rtModeState(reset.next,6).selfTest,'IDLE');
 assert.equal(rtModeState(reset.next,6).resetCount,1);
 assert.match(reset.note,/기록/);assert.doesNotMatch(reset.note,/완료|PASS/);
});
test('mode 6 inhibits the Terminal Flag bit in later STATUS words; mode 7 and reset lift it',()=>{
 const tf=decodeStatus;
 const inhibit=simulateModeCommand(modeLabInitial(),{rt:4,modeCode:6,statusFlags:{terminalFlag:true}});
 assert.equal(tf(inhibit.statusValue).flags.terminalFlag,false);
 const still=simulateModeCommand(inhibit.next,{rt:4,modeCode:1,statusFlags:{terminalFlag:true}});
 assert.equal(tf(still.statusValue).flags.terminalFlag,false);
 const lifted=simulateModeCommand(still.next,{rt:4,modeCode:7,statusFlags:{terminalFlag:true}});
 assert.equal(tf(lifted.statusValue).flags.terminalFlag,true);
 const again=simulateModeCommand(simulateModeCommand(lifted.next,{rt:4,modeCode:6}).next,{rt:4,modeCode:8,statusFlags:{terminalFlag:true}});
 assert.equal(tf(again.statusValue).flags.terminalFlag,true);
});
test('normal status flags supported in Synchronize, status replay preserves them',()=>{
 const a=simulateModeCommand(modeLabInitial(),{rt:4,modeCode:1,statusFlags:{serviceRequest:true}});
 assert.equal(decodeStatus(a.statusValue).flags.serviceRequest,true);
 const b=simulateModeCommand(a.next,{rt:4,modeCode:2});
 assert.equal(decodeStatus(b.statusValue).flags.serviceRequest,true);
});
test('invalid command removes the RT response; no-data mode cannot have data-fault injected',()=>{
 for(const code of codes){
  const m=makeMessage(MODELS.MODE_SYNC,{modeCode:code});
  const corrupted=injectFault(m,'COMMAND_PARITY');
  assert.equal(receiveMessage(corrupted).verdict,'REJECT');
  assert.equal(corrupted.words.some(w=>w.kind==='STATUS'),false);
  assert.throws(()=>injectFault(m,'DATA_MISSING'),/NO_DATA_WORD_IN_MODEL/);
 }
});
test('Mode lab view lists the no-data codes 0..8, binary-first and simpler selectors',()=>{
 const html=codeText(readFileSync(new URL('../view.html',import.meta.url),'utf8'),new URL('../view.html',import.meta.url));
 const ui=codeText(readFileSync(new URL('../ui.mjs',import.meta.url),'utf8'),new URL('../ui.mjs',import.meta.url));
 const select=html.match(/<select id="mil1553ModeCode">([\s\S]*?)<\/select>/);
 assert.ok(select);assert.equal((select[1].match(/<option/g)||[]).length,9);
 for(const code of codes)assert.ok(select[1].includes(`value="${code}"`));
 assert.ok(html.includes('5비트'));
 for(const id of ['mil1553ModeTip','mil1553ModeBus','mil1553ModeAccept','mil1553PayloadKind']){
  assert.ok(html.includes(`id="${id}"`));assert.ok(ui.includes(`'${id}'`));
 }
 assert.ok(!html.includes('id="mil1553ModeBroadcast"'));
 assert.ok(!html.includes('<option value="MODE_SYNC">'));
 assert.ok(html.includes('<option value="MODE_CODE">Mode Code</option>'));
 assert.match(ui,/mode\?'MODE_SYNC':route/);
 assert.match(ui,/route==='BC_TO_RT'\|\|route==='BROADCAST'/);
 assert.match(ui,/BC → 전체 RT: COMMAND 1개 · RT STATUS 응답 없음/);
 assert.match(ui,/RT\$\{rt\} → BC: STATUS 1개/);
 assert.ok(ui.includes('simulateModeCommand'));
});
