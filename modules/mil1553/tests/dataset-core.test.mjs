import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {parseCsv,analyzeRecord,decimal,formatWord} from '../dataset-core.mjs';
const basedir=join(dirname(fileURLToPath(import.meta.url)),'..','datasets');
const expected={benign:23000,dos1:148,dos2:373,injection3:970,injection4:970,logic5:981,logic6:1004};
for(const [id,count] of Object.entries(expected)){
 test(`ISOT ${id} parses ${count} rows and preserves original messages`,()=>{
  const records=parseCsv(readFileSync(join(basedir,id+'.csv'),'utf8'));
  assert.equal(records.length,count);assert.equal(records[0].msgId,'1');
  for(const row of [records[0],records[Math.floor(count/2)],records.at(-1)]){
    const result=analyzeRecord(row);assert.equal(result.id,row.msgId);
    assert.ok(['BC->RT','RT->BC','RT->RT'].includes(result.conn));
    assert.ok(result.data.every(x=>x.value>=0&&x.value<=65535));
  }
 });
}
test('first normal mode record is inferred command, not observed command',()=>{
 const r=analyzeRecord(parseCsv(readFileSync(join(basedir,'benign.csv'),'utf8'))[0]);
 assert.equal(r.commandWords[0],0x0811);assert.equal(r.rxStatus,0x0800);assert.equal(r.data[0].value,1);assert.match(r.warning,/추정/);
});
test('BC->RT 1 data word reconstructs 0x0A81 (RT1, SA20, count1)',()=>{
 const r=analyzeRecord(parseCsv(readFileSync(join(basedir,'benign.csv'),'utf8'))[4]);
 assert.equal(formatWord(r.commandWords[0]),'0x0A81');
});
test('decimal fields are decimal and N/A is absent',()=>{
 assert.equal(decimal('20'),20);assert.equal(decimal('N/A'),null);assert.equal(decimal('0x10'),null);
});
test('bad data is rejected instead of silently passed',()=>{
 assert.throws(()=>parseCsv('a,b\n1,2'),/NOT_ISOT_1553_CSV/);
 assert.throws(()=>parseCsv('msgId,timestamp,connType,modeCode,sa,ssa,da,dsa,wc,modeCodeVal,txSts,rxSts,dw0,error,malicious,injected\n1'),/CSV_COLUMNS_MISMATCH/);
});
