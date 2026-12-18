import test from 'node:test';
import assert from 'node:assert/strict';
import {DiagnosticRegistry} from '../ui/diagnostic-core.js';
import {makeMessage,injectFault,evaluateScenario} from '../../modules/mil1553/core.mjs';
const input=(fault)=>{const base=makeMessage('BC_TO_RT',{rt:5,sa:1,data:[0x55AA]});const observed=injectFault(base,fault);const evaluation=evaluateScenario(base,observed);return {session:'MIL_TEST',sequence:1,model:'BC_TO_RT',rt:5,errors:evaluation.result.errors,verdict:evaluation.result.verdict,missed:evaluation.missed,faultRequested:fault,words:observed.words,baseWords:base.words};};
test('1553B result contains only receiver-observed errors, not guessed injection type',()=>{const d=new DiagnosticRegistry();d.ingestMILResult(input('COMMAND_PARITY'));assert.ok(d.getAll('MIL-STD-1553B').some(r=>r.type==='PARITY_ERROR'));assert.equal(d.summary('MIL-STD-1553B').checked,1);assert.equal(d.getAll('MIL-STD-1553B')[0].provenance,'SOFTWARE_MODEL');});
test('1553B valid-parity data alteration records missed injection separately',()=>{const d=new DiagnosticRegistry();d.ingestMILResult(input('DATA_VALID_PARITY'));const r=d.getAll('MIL-STD-1553B');assert.equal(r.some(x=>x.type==='PARITY_ERROR'),false);assert.ok(r.some(x=>x.category==='EXPERIMENT_UNDETECTED'));});
test('1553B baseline produces no false positive',()=>{const d=new DiagnosticRegistry();d.ingestMILResult(input('NONE'));assert.equal(d.summary('MIL-STD-1553B').checked,1);assert.equal(d.summary('MIL-STD-1553B').total,0);});
test('CAN expected normal arbitration is excluded',()=>{const d=new DiagnosticRegistry();d.ingestCAN({sessionId:'A',frames:[{id:0x120,bytes:[0x01],errors:[]}],events:[{type:'ARBITRATION_LOST'}]});assert.equal(d.summary('CAN').checked,1);assert.equal(d.getAll('CAN').length,0);});
