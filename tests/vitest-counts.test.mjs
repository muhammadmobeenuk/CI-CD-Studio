import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {classifyTests,readTotals} from '../scheduler/vitest.mjs';
import {compareColabReceipt} from '../colab/report.mjs';
const raw={success:true,numTotalTests:10,numPassedTests:10,numFailedTests:0,numPendingTests:0,numTodoTests:0,testResults:['secret logs']};
function output(t){
 const folder=mkdtempSync(join(tmpdir(),'check-vitest-'));
 t.after(()=>rmSync(folder,{recursive:true,force:true}));
 const file=join(folder,'results.json');
 return data=>{writeFileSync(file,JSON.stringify(data));return readTotals(file)};
}
test('local Vitest accepts valid totals and never exports raw logs',t=>{
 const counts=output(t)(raw);
 assert.equal(classifyTests(0,counts),'passed');
 assert.equal(classifyTests(1,counts),'failed');
 assert.equal(JSON.stringify(counts).includes('secret'),false);
});
test('missing, empty, malformed, pending and todo runs do not pass',t=>{
 const read=output(t);
 for(const value of [null,{}, {...raw,numTotalTests:11},{...raw,numPassedTests:'10'},{...raw,numPassedTests:0,numTotalTests:0},{...raw,numPassedTests:9,numTodoTests:1},{...raw,numPassedTests:9,numPendingTests:1}]){
  assert.equal(classifyTests(0,read(value)),'incomplete');
 }
 assert.equal(classifyTests(0,read({...raw,success:false})),'failed');
 assert.equal(classifyTests(0,read({...raw,numFailedTests:1,numPassedTests:9})),'failed');
});
test('Colab reporting validates totals and distinguishes steps from tests',t=>{
 const receipt={schema:1,repository:'muhammadmobeenuk/RepX-AI',commit:'1'.repeat(40),digest:'2'.repeat(64)};
 const report={...receipt,schema:3,run:'3'.repeat(32),active:null,target:'build',state:'finished',steps:['install','type-check','test','build'].map(name=>({name,code:0,seconds:1}))};
 const parse=tests=>compareColabReceipt(receipt,{...report,tests});
 const counts=output(t)(raw);
 assert.equal(parse(counts).complete,true);
 assert.equal(parse({...counts,passed:9,skipped:1}).complete,false);
 assert.equal(parse({...counts,success:false}).complete,false);
 assert.equal(parse(null).commandsComplete,true);
 assert.equal(parse(null).complete,false);
 assert.throws(()=>parse({...counts,passed:11}));
 assert.throws(()=>parse({...counts,todo:-1}));
 assert.throws(()=>parse({...counts,failed:false}));
});
