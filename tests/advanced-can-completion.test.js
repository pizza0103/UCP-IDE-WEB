import test from 'node:test';
import assert from 'node:assert/strict';
import {CanBusEmulator,CanNode,NODE_STATE} from '../flight-gateway/can/bus.js';
import {createFrame} from '../flight-gateway/can/frame.js';
const setup=()=>{const b=new CanBusEmulator();b.registerNode('TX');b.registerNode('RX');return b;};
const tx=(b,fault='BIT_ERROR')=>b.transmit({nodeId:'TX',frame:createFrame(0x123,[0x55,0xAA])},{fault});
test('AT18 active bit-error flag causes real receiver echo and dominant wired union',()=>{
 const b=setup(),a=tx(b),signals=a.errorSignals;
 assert.equal(signals.length,2);const t=signals.find(s=>s.nodeId==='TX'),r=signals.find(s=>s.nodeId==='RX');
 assert.equal(t.startBitIndex,a.errors[0].bitIndex+1);assert.ok(r.startBitIndex>t.startBitIndex);
 for(const s of signals){assert.equal(s.endBitIndex-s.startBitIndex,6);assert.equal(s.dominant,true);}
 const flag=a.frame.wire.filter(x=>x.field==='ERROR_FLAG');assert.ok(flag.length>6&&flag.length<=12);
 for(const bit of flag){assert.equal(bit.bit,Math.min(...bit.drivers.map(d=>d.bit)));assert.ok(bit.drivers.some(d=>d.bit===0));}
 const delimiter=a.frame.wire.filter(x=>x.field==='ERROR_DELIM');assert.equal(delimiter.length,8);assert.ok(delimiter.every(x=>x.bit===1));
 assert.equal(a.errorDelimiterBitIndex,Math.max(...signals.map(s=>s.endBitIndex)));
 assert.equal(a.waveform.find(x=>x.bitIndex===a.errorDelimiterBitIndex).field,'ERROR_DELIM');
});
test('AT18 a single transmitter with listen-only observer has exactly six dominant flag bits',()=>{
 const b=setup();b.nodes.get('RX').isListenOnly=true;const a=tx(b);assert.equal(a.errorSignals.length,1);assert.equal(a.frame.wire.filter(x=>x.field==='ERROR_FLAG').length,6);assert.equal(b.nodes.get('RX').rec,0);
});
test('AT18 CRC error flag waits for ACK delimiter; ACK transmitter and CRC receiver overlap',()=>{
 const b=setup(),f=createFrame(0x123,[0x55,0xAA]),a=b.transmit({nodeId:'TX',frame:f},{fault:'CRC_ERROR'});
 assert.equal(a.errors[0].type,'CRC_ERROR');const r=a.errorSignals.find(s=>s.nodeId==='RX'),t=a.errorSignals.find(s=>s.nodeId==='TX');
 assert.equal(r.startBitIndex,a.frame.wire.findIndex(x=>x.field==='ACK')+2);assert.equal(t.startBitIndex,r.startBitIndex-1);
 assert.equal(a.frame.wire.filter(x=>x.field==='ERROR_FLAG').length,7);
});
test('AT18 passive flag remains recessive while active receiver flag dominates it',()=>{
 const b=setup(),n=b.nodes.get('TX');n.tec=128;n.updateState();const a=tx(b),t=a.errorSignals.find(s=>s.nodeId==='TX'),r=a.errorSignals.find(s=>s.nodeId==='RX');
 assert.equal(t.dominant,false);assert.equal(r.dominant,true);assert.ok(a.frame.wire.some(x=>x.drivers?.some(d=>d.nodeId==='TX'&&d.field==='ERROR_FLAG'&&d.bit===1)&&x.drivers.some(d=>d.nodeId==='RX'&&d.bit===0)&&x.bit===0));assert.equal(n.tec,136);
});
test('AT19 warnings at96, passive128 and busoff256 depend on correct counters',()=>{
 const n=new CanNode('N');n.tec=95;n.updateState();assert.equal(n.errorWarning,false);n.tec=96;n.updateState();assert.equal(n.errorWarning,true);assert.equal(n.state,NODE_STATE.ERROR_ACTIVE);
 n.tec=127;n.recordTxError();assert.equal(n.state,NODE_STATE.ERROR_PASSIVE);n.tec=248;n.recordTxError();assert.equal(n.state,NODE_STATE.BUS_OFF);
 const r=new CanNode('R');r.rec=127;r.recordRxError();assert.equal(r.state,NODE_STATE.ERROR_PASSIVE);r.rec=256;r.updateState();assert.equal(r.state,NODE_STATE.ERROR_PASSIVE);r.recordRxSuccess();assert.equal(r.rec,127);assert.equal(r.state,NODE_STATE.ERROR_ACTIVE);
});
test('AT19 passive ACK exemption depends on sampled dominance, arbitration stuff exemption is narrow',()=>{
 const n=new CanNode('N');n.tec=128;n.updateState();n.recordTxError({type:'ACK_ERROR'});assert.equal(n.tec,128);n.recordTxError({type:'ACK_ERROR',dominantDuringPassiveError:true});assert.equal(n.tec,136);
 n.recordTxError({type:'STUFF_ERROR',arbitrationStuffError:true});assert.equal(n.tec,136);n.recordTxError({type:'STUFF_ERROR'});assert.equal(n.tec,144);
});
test('AT19 receiver flag bit errors and first dominant after flag use distinct +8 rules',()=>{
 const n=new CanNode('N');n.recordRxError({type:'BIT_ERROR',duringActiveErrorFlag:true});assert.equal(n.rec,8);n.recordRxError({type:'STUFF_ERROR'});assert.equal(n.rec,9);n.recordRxError({firstDominantAfterFlag:true});assert.equal(n.rec,17);
});
test('AT19 excessive dominant runs apply additional +8 at14 active or8 after passive and every8',()=>{
 const t=new CanNode('T'),r=new CanNode('R');t.recordTxError({dominantRun:22,duringActiveErrorFlag:true});assert.equal(t.tec,16);r.recordRxError({dominantRun:15,afterPassiveErrorFlag:true});assert.equal(r.rec,8);r.recordRxError({dominantRun:16,afterPassiveErrorFlag:true});assert.equal(r.rec,24);
});
test('AT19 passive repeated ACK failure has six recessive bits, stable TEC and eight-bit retry suspension',()=>{
 const b=setup(),n=b.nodes.get('TX');b.nodes.get('RX').isListenOnly=true;n.tec=128;n.updateState();const out=b.transmitBatch([{nodeId:'TX',frame:createFrame(0x123,[1])}],{retryLimit:1});
 assert.equal(n.tec,128);assert.equal(out[0].errorSignal.passive,true);assert.ok(out[0].frame.wire.filter(x=>x.field==='ERROR_FLAG').every(x=>x.bit===1));assert.equal(out[1].startUs-out[0].endUs,8*b.bitTimeUs);assert.equal(out[0].suspendUntilUs,out[1].startUs);
});
test('AT19 passive transmitter suspension also follows successful transmission and gives ready active node priority',()=>{
 const b=setup(),n=b.nodes.get('TX');n.tec=140;n.updateState();const a=tx(b,null);assert.equal(a.ok,true);assert.equal(n.transmitReadyUs,a.endUs+8*b.bitTimeUs);
 b.registerNode('OTHER');const out=b.transmitBatch([{nodeId:'TX',frame:createFrame(0x010,[1])},{nodeId:'OTHER',frame:createFrame(0x050,[1])}]);assert.equal(out[0].nodeId,'OTHER');assert.equal(out[0].startUs,a.endUs);assert.equal(out[1].nodeId,'TX');assert.equal(out[1].startUs,out[0].endUs);
});
test('AT19 active-to-passive transition sends active flag for the triggering error then suspends',()=>{
 const b=setup(),n=b.nodes.get('TX');n.tec=120;n.updateState();const a=tx(b);assert.equal(n.state,NODE_STATE.ERROR_PASSIVE);assert.equal(a.errorSignals.find(s=>s.nodeId==='TX').dominant,true);assert.equal(a.suspendUntilUs,a.endUs+8*b.bitTimeUs);
});
test('AT18 same-ID colliding transmitters flag only after their own sampled mismatch',()=>{
 const b=setup();b.registerNode('OTHER');const zero=createFrame(0x123,[0]),one=createFrame(0x123,[1]);
 const a=b.transmitBatch([{nodeId:'TX',frame:zero},{nodeId:'OTHER',frame:one}],{retryLimit:0})[0];
 const dominant=a.errorSignals.find(s=>s.nodeId==='TX'),recessive=a.errorSignals.find(s=>s.nodeId==='OTHER');
 assert.equal(recessive.detectedBitIndex,a.errors[0].bitIndex);assert.ok(dominant.startBitIndex>recessive.startBitIndex);
 for(const bit of a.frame.wire.filter(x=>x.field==='ERROR_FLAG'))assert.equal(bit.bit,Math.min(...bit.drivers.map(d=>d.bit)));
});
test('AT19 prolonged sampled dominant fault applies TEC and REC penalties and starts delimiter at release',()=>{
 const b=setup(),a=b.transmit({nodeId:'TX',frame:createFrame(0x123,[0x55,0xAA])},{fault:{type:'BIT_ERROR',dominantErrorBits:22}});
 const begin=a.errorSignal.bitIndex;assert.equal(a.errorDelimiterBitIndex,begin+22);assert.equal(b.nodes.get('TX').tec,24);
 const r=a.errorSignals.find(s=>s.nodeId==='RX');const run=begin+22-r.startBitIndex;
 assert.equal(b.nodes.get('RX').rec,1+8+(run>=14?(1+Math.floor((run-14)/8))*8:0));
 assert.equal(a.frame.wire[begin+21].bit,0);assert.equal(a.frame.wire[begin+22].field,'ERROR_DELIM');assert.equal(a.frame.wire[begin+22].bit,1);
});
test('AT19 recovery event time identifies exact128th eleven-bit group even in a larger idle observation',()=>{
 const b=setup(),n=b.nodes.get('TX');n.tec=256;n.updateState();b.observeRecessiveBits(128*11+20);
 assert.equal(b.events.find(e=>e.type==='BUS_RECOVERED').timeUs,128*11*b.bitTimeUs);
});
test('AT17 without any receiving controller corrupt CRC cannot be attributed to a fictional receiver',()=>{
 const b=new CanBusEmulator();b.registerNode('TX');const a=tx(b,'CRC_ERROR');assert.equal(a.errors[0].type,'ACK_ERROR');assert.equal(a.errors[0].nodeId,'TX');assert.equal(a.errorSignals.length,1);
});
test('AT19 arbitration recessive stuff bit sampled dominant leaves transmitter TEC unchanged on actual wire',()=>{
 const b=setup(),f=createFrame(0x000,[0]);const at=f.wire.findIndex(x=>x.stuff);
 assert.equal(f.wire[at].bit,1);assert.equal(f.wire.slice(0,at).findLast(x=>x.field!=='STUFF').field,'ID');
 const a=b.transmit({nodeId:'TX',frame:f},{fault:'STUFF_ERROR'});assert.equal(a.frame.wire[at].bit,0);assert.equal(a.errors[0].type,'STUFF_ERROR');assert.equal(b.nodes.get('TX').tec,0);assert.equal(b.nodes.get('RX').rec,1);
});
test('AT18 simultaneous form detection keeps composite flag at six bits with distinct per-node drivers',()=>{
 const b=setup();b.registerNode('RX2');const a=tx(b,'FORM_ERROR');assert.equal(a.errorSignals.length,3);assert.equal(new Set(a.errorSignals.map(s=>s.startBitIndex)).size,1);assert.equal(a.frame.wire.filter(x=>x.field==='ERROR_FLAG').length,6);assert.ok(a.errorSignals.every(s=>s.endBitIndex-s.startBitIndex===6));
});
