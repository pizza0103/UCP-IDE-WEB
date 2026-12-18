import test from 'node:test';import assert from 'node:assert/strict';
import {DiagnosticExercises} from '../core/diagnostic-exercises.js';
test('student exercise exposes observed bus and grouped retries but hides truth until submission',()=>{
 const store=new DiagnosticExercises({chooseFault:()=> 'CRC_ERROR'}),q=store.create();
 assert.ok(q.exercise_id);assert.equal(q.attempts.length,2);assert.ok(q.attempts[0].wire.some(b=>b.field==='ERROR_FLAG'));
 assert.doesNotMatch(JSON.stringify(q),/CRC_ERROR|answer|diagnosis|primary_error|errors/i);
 const grade=store.submit(q.exercise_id,'CRC_ERROR','CRC bit check');assert.equal(grade.correct,true);assert.equal(grade.revealed_error,'CRC_ERROR');assert.equal(grade.archive[0].attempts.length,2);
 assert.throws(()=>store.submit(q.exercise_id,'ACK_ERROR','second try'),/ALREADY_SUBMITTED/);
});
test('grading handles incorrect diagnoses, unknown ids and bounded ephemeral storage honestly',()=>{
 const store=new DiagnosticExercises({chooseFault:()=> 'ACK_ERROR',capacity:2});const first=store.create();store.create();const third=store.create();assert.throws(()=>store.submit(first.exercise_id,'ACK_ERROR',''),/NOT_FOUND/);assert.equal(store.submit(third.exercise_id,'BIT_ERROR','').correct,false);assert.throws(()=>store.submit('missing','ACK_ERROR',''),/NOT_FOUND/);
});
