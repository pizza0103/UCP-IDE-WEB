import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyLiveResponse} from '../ui/live-api.js';
test('Live overlay separates zero aircraft, auth, rate limit and schema failure',()=>{
 assert.equal(classifyLiveResponse(200,{states:null,time:1}).status,'CONNECTED · 0 AIRCRAFT');
 assert.equal(classifyLiveResponse(401,{}).status,'NOT CONNECTED · AUTH REQUIRED');
 assert.equal(classifyLiveResponse(429,{}).status,'NOT CONNECTED · RATE LIMITED');
 assert.match(classifyLiveResponse(404,null).status,/^NOT AVAILABLE · LIVE는 로컬 서버/); // static host: no proxy
 assert.equal(classifyLiveResponse(200,{error:'no data'}).status,'NOT CONNECTED · INVALID RESPONSE');
});
test('Live overlay accepts real finite positions only and never produces Primary signals',()=>{
 const r=classifyLiveResponse(200,{states:[['abc','LIVE',null,null,null,149,-35,null,null,null,null,5]],time:1});
 assert.equal(r.aircraft.length,1);assert.equal(r.aircraft[0].lon,149);assert.equal(r.signals,undefined);
});
test('recorded OpenSky demo frames parse with the LIVE parser and carry attribution',async()=>{
 const {readFile}=await import('node:fs/promises');const rec=JSON.parse(await readFile(new URL('../data/opensky-recorded-canberra.json',import.meta.url),'utf8'));
 assert.match(rec.attribution,/OpenSky Network/);assert.ok(rec.frames.length>=2);
 for(const f of rec.frames){const r=classifyLiveResponse(200,f);assert.match(r.status,/^CONNECTED · \d+ AIRCRAFT$/);assert.ok(r.aircraft.length>0);}
});
