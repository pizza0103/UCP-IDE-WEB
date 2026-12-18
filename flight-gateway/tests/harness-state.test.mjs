import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarnessState,PROTOCOLS,workspaceFromHash} from '../ui/harness-state.js';

test('four independent connections; changing selection cannot change another protocol',()=>{
 const state=createHarnessState(),events=[];state.subscribe((p,v)=>events.push([p,v]));
 for(const p of PROTOCOLS){assert.equal(state.connected(p),false);state.toggle(p);assert.equal(state.connected(p),true);}
 state.toggle('CAN');assert.equal(state.connected('CAN'),false);
 for(const p of PROTOCOLS.filter(p=>p!=='CAN'))assert.equal(state.connected(p),true);
 assert.deepEqual(events,PROTOCOLS.map(p=>[p,true]).concat([['CAN',false]]));
});
test('idempotent connection does not repeat UART side effects; instances reset on reload',()=>{
 const state=createHarnessState();let calls=0;state.subscribe(()=>calls++);
 state.set('RS-232',true);state.set('RS-232',true);assert.equal(calls,1);
 assert.equal(createHarnessState().connected('RS-232'),false);
 assert.throws(()=>state.toggle('unknown'),RangeError);assert.throws(()=>state.connected('unknown'),RangeError);
});
test('workspace routing accepts explicit known destinations and defaults to Data Hub',()=>{
 for(const p of ['datahub','comm','can','arinc429','mil1553','mission','flight','radar'])assert.equal(workspaceFromHash('#'+p),p);
 for(const h of ['', '#unknown','#comm/evil'])assert.equal(workspaceFromHash(h),'datahub');
});
