import test from 'node:test';import assert from 'node:assert/strict';
import {archiveAttempts} from '../ui/error-archive.js';
test('error archive groups retries by message within session and preserves observed wire and location',()=>{
 const rows=[{sessionId:'A',messageId:1,attemptId:2,errors:[{type:'CRC_ERROR',bitIndex:5}],frame:{wire:[{field:'CRC',bit:1}]}},{sessionId:'A',messageId:1,attemptId:3,errors:[],delivered:true,frame:{wire:[{field:'ACK',bit:0}]}},{sessionId:'B',messageId:1,attemptId:1,errors:[]}];
 const a=archiveAttempts(rows);assert.equal(a.length,2);assert.equal(a[0].attempts.length,2);assert.equal(a[0].finalResult,'DELIVERED');assert.equal(a[0].attempts[0].wire[0].field,'CRC');assert.equal(a[0].attempts[0].errors[0].bitIndex,5);
});
