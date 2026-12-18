import test from 'node:test';import assert from 'node:assert/strict';
import {liveTrafficData} from '../ui/flight-map.js';
test('external map overlay uses only observed finite geographic positions, distinct from primary',()=>{
 const geo=liveTrafficData([{icao:'abc',callsign:'REAL',lon:149,lat:-35},{icao:'bad',lon:300,lat:2}]);
 assert.equal(geo.features.length,1);assert.deepEqual(geo.features[0].geometry.coordinates,[149,-35]);assert.equal(geo.features[0].properties.source,'LIVE API · OpenSky');
 assert.equal(liveTrafficData([]).features.length,0);
});
