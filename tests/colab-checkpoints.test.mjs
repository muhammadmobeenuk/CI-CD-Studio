import test from 'node:test';
import assert from 'node:assert/strict';
import {compareColabReceipt} from '../colab/report.mjs';
const receipt={schema:1,repository:'muhammadmobeenuk/RepX-AI',commit:'1'.repeat(40),digest:'2'.repeat(64)};
const steps=['install','type-check','test','build'].map(name=>({name,seconds:2,code:0}));
const result={...receipt,schema:2,run:'a'.repeat(32),target:'build',state:'finished',active:null,steps};
const parse=patch=>compareColabReceipt(receipt,{...result,...patch});
test('only a successful build run can report full coverage',()=>{
 assert.equal(parse({}).commandsComplete,true);
 assert.equal(parse({}).complete,false);
 assert.equal(parse({schema:3,tests:{total:4,passed:4,failed:0,skipped:0,todo:0,success:true}}).complete,true);
 for(const n of [2,3])assert.equal(parse({target:steps[n-1].name,steps:steps.slice(0,n)}).complete,false);
 for(let n=0;n<4;n++){
  const r=parse({steps:steps.slice(0,n),state:'checkpoint',active:steps[n].name});
  assert.equal(r.complete,false);assert.equal(r.total,n*2);assert.match(r.status,/unconfirmed/);
 }
});
test('timeouts and interruptions must agree with the terminal step',()=>{
 for(const [state,code] of [['timeout',124],['interrupted',130],['failed',1]]){
  assert.equal(parse({steps:[{...steps[0],code}],state}).complete,false);
  assert.throws(()=>parse({state}));
 }
});
test('reject contradictory states and schema downgrade',()=>{
 for(const patch of [{schema:1},{target:'test'},{state:'checkpoint'},{state:'unknown'},{active:'test'},{run:'x'},{steps:steps.slice(0,3)},{state:'checkpoint',active:'test',steps:[]},{steps:[]},{state:'timeout',steps:[{...steps[0],code:1}]}])
  assert.throws(()=>parse(patch));
});
test('legacy report support and suppression of arbitrary diagnostic fields',()=>{
 const r=compareColabReceipt(receipt,{...receipt,steps:steps.map(s=>({...s,raw:'private value'}))});
 assert.equal(r.commandsComplete,true);assert.equal(r.complete,false);assert.ok(!JSON.stringify(r).includes('private value'));
});
test('install comparisons preserve signed differences and never claim cache hits',()=>{
 const downloads={mode:'available',previousRun:'f'.repeat(32),previousSeconds:3.5};
 assert.equal(parse({downloads}).install.deltaSeconds,-1.5);
 assert.equal(parse({downloads:{...downloads,previousSeconds:1.5}}).install.deltaSeconds,0.5);
 assert.equal(parse({downloads:{mode:'new'}}).install.seconds,2);
 assert.equal(parse({}).install,null);
 assert.equal(parse({downloads,state:'failed',steps:[{...steps[0],code:1}]}).install.seconds,undefined);
});
test('invalid install comparisons and same-run references are rejected',()=>{
 const prev={mode:'available',previousSeconds:3,previousRun:'f'.repeat(32)};
 for(const downloads of [null,{mode:'hit'}, {...prev,previousRun:result.run},{...prev,mode:'off'},
   {...prev,previousSeconds:-1},{...prev,previousSeconds:Infinity},{...prev,previousRun:null}]){
   assert.throws(()=>parse({downloads}));
 }
});
test('source mode distinguishes session reuse and rejects invented origins',()=>{
 assert.equal(parse({sourceMode:'session'}).sourceMode,'session');
 assert.equal(parse({sourceMode:'upload'}).sourceMode,'upload');
 assert.throws(()=>parse({sourceMode:'external'}));
});
