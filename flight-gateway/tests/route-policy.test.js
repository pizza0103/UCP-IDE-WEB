import test from 'node:test';
import assert from 'node:assert/strict';
import {ROUTES,routeDecision,requireRoute} from '../data/route-policy.js';
const ais={dataset_id:'ais-1',profile:'AIS',errors:[]};
const flight={dataset_id:'flight-1',profile:'FLIGHT',errors:[]};
test('B-1 AIS only permitted on AIS_RS232 path',()=>{
  assert.equal(routeDecision(ais,ROUTES.AIS_RS232).allowed,true);
  assert.equal(routeDecision(ais,ROUTES.RS232_GATEWAY).reason,'ROUTE_PROFILE_FORBIDDEN');
  assert.equal(routeDecision(ais,ROUTES.DIRECT_DBC_CAN).allowed,false);
});
test('B-1 Flight permitted only on Gateway and Direct CAN paths',()=>{
  assert.equal(routeDecision(flight,ROUTES.AIS_RS232).allowed,false);
  assert.equal(routeDecision(flight,ROUTES.RS232_GATEWAY).allowed,true);
  assert.equal(routeDecision(flight,ROUTES.DIRECT_DBC_CAN).allowed,true);
});
test('B-1 dataset absent, malformed, unsupported profile and missing ID blocked',()=>{
  assert.equal(routeDecision(null,ROUTES.AIS_RS232).allowed,false);
  assert.equal(routeDecision({...ais,errors:[{row:3}]},ROUTES.AIS_RS232).reason,'DATASET_PARSE_ERRORS');
  assert.equal(routeDecision({...flight,profile:'GENERIC'},ROUTES.RS232_GATEWAY).allowed,false);
  assert.equal(routeDecision({...flight,dataset_id:''},ROUTES.RS232_GATEWAY).reason,'DATASET_ID_MISSING');
});
test('B-1 stale dataset ID cannot be routed across sessions',()=>{
  assert.throws(()=>requireRoute(flight,ROUTES.RS232_GATEWAY,'stale'),/DATASET_ID_MISMATCH/);
  assert.equal(requireRoute(flight,ROUTES.RS232_GATEWAY,'flight-1'),flight);
});
