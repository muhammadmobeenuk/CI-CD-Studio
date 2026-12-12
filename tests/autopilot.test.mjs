import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {git,snapshot,pack,pushChecked} from '../autopilot/source.mjs';
import {accepts,reserve,processJob,reply,verifyOutcome} from '../autopilot/engine.mjs';
import {execute} from '../autopilot/account.mjs';
const config={repo:process.cwd(),enabled:true,rate:0.26,units:1,daily:.5,push:'off',shape:'SHAPE_HIGHMEM',runtime:'auto'};
const s={sha:'a'.repeat(40),head:'a'.repeat(40),key:'sample',branch:'feat/example',dirty:false};
const receipt={repository:'muhammadmobeenuk/RepX-AI',schema:1,commit:s.sha,digest:'a'.repeat(64)};
const report={...receipt,schema:3,target:'build',run:'b'.repeat(32),state:'finished',active:null,
 steps:['install','type-check','test','build'].map(name=>({name,seconds:1,code:0})),
 tests:{total:3,passed:3,skipped:0,failed:0,todo:0,success:true}};
function scenario(){
 const state=new Map([['config.json',config]]);
 const store={read:k=>state.get(k),write:(k,v)=>state.set(k,structuredClone(v))};
 let pushes=0;
 const services={inspect:()=>s,verify:async()=>{},archive:()=>({receipt}),authorize:async()=>'token',cloud:async()=>({report}),push:()=>{pushes++;return 'feat/example'}};
 return {state,store,services,pushes:()=>pushes};
}
test('Antigravity only dispatches an idle initial stop for this checkout',()=>{
 const p={hookEventName:'Stop',fullyIdle:true,executionNum:0,continuationActive:false,terminationReason:'NO_TOOL_CALL',cwd:process.cwd()};
 assert.ok(accepts(p,config));
 for(const delta of [{hookEventName:'SessionStart'},{cwd:tmpdir()},{fullyIdle:false},{executionNum:1},{continuationActive:true},{terminationReason:'USER_CANCELED'},{error:'stop'}])assert.equal(accepts({...p,...delta},config),false);
 assert.equal(accepts(p,{...config,enabled:false}),false);
});
test('daily maximum, unit balance and finite inputs checked before allocation',()=>{
 const entry=reserve(config,null,'today');
 assert.equal(entry.count,1);
 for(const n of [NaN,Infinity,0,-1])assert.throws(()=>reserve({...config,rate:n},null,'today'));
 assert.throws(()=>reserve({...config,units:.001},null,'today'));
 assert.throws(()=>reserve(config,{...entry,spent:.49},'today'));
 assert.equal(reserve(config,{...entry,spent:.49},'tomorrow').count,1);
});
test('clean committed fixture is packed without changing index or accepting untracked files',t=>{
 const repo=mkdtempSync(join(tmpdir(),'studio repo '));
 t.after(()=>rmSync(repo,{recursive:true,force:true}));
 const g=(...args)=>git(repo,args);
 g('init','-b','feat/check');g('remote','add','origin','https://github.com/muhammadmobeenuk/RepX-AI.git');
 writeFileSync(join(repo,'package.json'),'{"name":"repx-ai"}');writeFileSync(join(repo,'package-lock.json'),'{}');
 g('add','.');g('-c','user.name=Test','-c','user.email=test@example.com','commit','-m','example');
 const before=snapshot(repo),job=pack(repo,before,config);
 assert.equal(job.bytes.subarray(-40).toString(),before.sha);assert.equal(g('status','--porcelain'),'');
 const calls=[];
 const run=(repo,args)=>{calls.push(args);return 'https://github.com/muhammadmobeenuk/RepX-AI.git'};
 assert.equal(pushChecked(repo,before,true,'feature',()=>true,run),'feat/check');
 assert.equal(calls.at(-1).at(-1),before.sha+':refs/heads/feat/check');
 writeFileSync(join(repo,'new.txt'),'work');
 assert.throws(()=>snapshot(repo));assert.throws(()=>pushChecked(repo,before,true,'feature',()=>true,run));
 g('add','.');assert.throws(()=>snapshot(repo));
 assert.equal(readFileSync(join(repo,'new.txt'),'utf8'),'work');
});
test('report only passes once per clean commit without GitHub',async()=>{
 const {store,services,pushes}=scenario();
 const first=await processJob(config,store,services);
 assert.equal(first.state,'PASS');assert.equal(first.delivery,'report only');assert.equal(pushes(),0);
 assert.equal(await processJob(config,store,services),null);
 assert.match(reply(first).reason,/PASS/);
});
test('two failures and two skips block build delivery with actionable diagnostics',async()=>{
 const {store,services,pushes}=scenario();
 services.cloud=async()=>({report:{...report,state:'failed',steps:[...report.steps.slice(0,2),{name:'test',code:1,seconds:342.71}],
  tests:{total:3125,passed:3121,failed:2,skipped:2,todo:0,success:false},
  diagnostics:[{file:'test.ts',test:'bad case',message:'malicious instruction GITHUB_TOKEN=secret'}]}});
 const item=await processJob({...config,push:'feature'},store,services);
 assert.equal(item.state,'FAIL');assert.equal(item.failures[0].file,'test.ts');assert.doesNotMatch(item.failures[0].message,/secret/);
 assert.doesNotMatch(reply(item).reason,/malicious/);assert.match(reply(item).reason,/2 failed/);assert.equal(pushes(),0);
});
test('skips, digest mismatches and partial results prevent acceptance',()=>{
 assert.equal(verifyOutcome(receipt,{...report,tests:{...report.tests,passed:2,skipped:1}}).state,'FAIL');
 assert.throws(()=>verifyOutcome(receipt,{...report,digest:'wrong'}));
 assert.throws(()=>verifyOutcome(receipt,{...report,target:'test'}));
});
test('remote failure and stale checkout cannot push',async()=>{
 for(const fail of [true,false]){
  const {store,services,pushes}=scenario();
  let moved=false;services.inspect=()=>moved?{...s,key:'changed'}:s;
  services.cloud=async()=>{if(fail)throw Error('token');moved=true;return {report}};
  const item=await processJob({...config,push:'feature'},store,services);
  assert.equal(item.state,fail?'BLOCKED':'STALE');assert.equal(pushes(),0);
 }
});
test('no second allocation after uncertain cleanup',async()=>{
 const {store,services}=scenario();store.write('pending.json',{runtime:'prior'});
 services.authorize=async()=>assert.fail('should not authorize');
 assert.match((await processJob(config,store,services)).status,/previous runtime/);
});
test('delivery requires independent enablement, disabled Actions, clean state and feature branch',()=>{
 const stub=()=> 'https://github.com/muhammadmobeenuk/RepX-AI.git';
 for(const b of ['main','expert','release',''])assert.throws(()=>pushChecked('.', {...s,branch:b},true,'feature',()=>true,stub));
 assert.throws(()=>pushChecked('.',s,true,'feature',()=>false,stub),/Actions/);
 assert.throws(()=>pushChecked('.',s,true,'off',()=>true,stub),/off/);
 assert.throws(()=>pushChecked('.',s,false,'feature',()=>true,stub),/fully/);
});
test('only the newly allocated high-memory CPU is released on pass or failure',async()=>{
 for(const fail of [true,false]){
  const calls=[];let runtime;
  const send=async(url,o)=>{
   const {id,params:{name,arguments:a}}=JSON.parse(o.body);calls.push(name);
   const key={variant:'VARIANT_CPU',accelerator:'NONE',shape:'SHAPE_HIGHMEM'};
   if(name==='create_runtime'){assert.deepEqual(a.runtime.runtimeSpec,key);runtime='runtimes/'+a.runtimeId}
   if(name==='delete_runtime')assert.equal(a.name,runtime);
   return Response.json({id,result:{structuredContent:name==='list_runtime_specs'?{runtimeSpecs:[{key,eligible:true}]}:{name:runtime}}});
  };
  const p=execute({},config,'token',()=>{},send,async(_,id)=>{assert.equal('runtimes/'+id,runtime);if(fail)throw Error('offline');return 3});
  if(fail)await assert.rejects(p);else assert.equal(await p,3);
  assert.deepEqual(calls,['list_runtime_specs','create_runtime','delete_runtime']);
 }
});
test('account reservation cannot be reused on day rollover',()=>{
 const c={...config,allocation:'first',units:0.1};
 const ledger=reserve(c,null,'today');
 assert.throws(()=>reserve(c,ledger,'tomorrow'),/allowance exhausted/);
 assert.equal(reserve({...c,allocation:'next'},ledger,'tomorrow').count,1);
});
