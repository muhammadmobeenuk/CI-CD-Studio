import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {resourcePlan,gpuKey,reusable,brief,evidenceKey} from '../autopilot/policy.mjs';
import {openArchive} from '../autopilot/archive-reader.mjs';
import {readEvidence} from '../autopilot/history-index.mjs';
import {reserve} from '../autopilot/budget.mjs';
import {prepare} from '../autopilot/github.mjs';
import {STAGED_SEQUENCE} from '../colab/cloud.mjs';
import {execute} from '../autopilot/account.mjs';

const sha='1'.repeat(40),digest='2'.repeat(64),bk='3'.repeat(64);
const cfg={enabled:true,allocation:'fixture',rate:2,units:10,daily:4,maxMinutes:60,compute:'auto',workerLimit:4,push:'off',repo:'fixture'};
const makeJob=(branch='feat/repair')=>({id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sha,branch,key:branch+':'+sha,digest,state:'PASS',profile:'full',evidenceKey:bk,
  finished:new Date().toISOString(),browser:{status:'passed',total:20,passed:20,skipped:0,failed:0},responsive:{accepted:true},
  tests:{success:true,total:3268,passed:3268,failed:0,skipped:0,todo:0},
  stages:STAGED_SEQUENCE.map(s=>({...s,status:s.name==='changed-files'?'not_applicable':'passed',exitCode:0,seconds:1}))});
const GB=1024**3;
test('V19 automatic CPU plan avoids large chunks and refuses critical RAM pressure',()=>{
  const p=resourcePlan(cfg,'quick',{},GB,16*GB);
  assert.equal(p.shape,'SHAPE_STANDARD');assert.equal(p.workers,1);assert.equal(p.chunkMiB,1);
  assert.equal(resourcePlan(cfg,'full',{},8*GB,16*GB).workers,4);
  assert.throws(()=>resourcePlan(cfg,'full',{},100,16*GB),/512/);
});
test('V19 reserves the configured duration with a buffer before allocation',()=>{
  assert.equal(reserve({...cfg,reserveMinutes:60},null,'2026-12-13').spent,2.4);
  assert.throws(()=>reserve({...cfg,reserveMinutes:120},null,'2026-12-13'),/limit/);
});
test('V19 GPU requires explicit one-run consent and a valid rate',()=>{
  const spec={variant:'VARIANT_GPU',shape:'SHAPE_HIGHMEM',accelerator:'T4'};
  const opts={compute:'gpu',gpuKey:gpuKey(spec),gpuRate:5,confirmGpu:true};
  assert.equal(resourcePlan(cfg,'full',opts,GB,8*GB).reserve,6);
  assert.equal(gpuKey({...spec,variant:'VARIANT_CPU'}),null);
  for(const patch of [{confirmGpu:false},{gpuRate:0},{gpuKey:'fake/T4'}])assert.throws(()=>resourcePlan(cfg,'full',{...opts,...patch},GB,8*GB));
  assert.throws(()=>resourcePlan(cfg,'quick',opts));
});
test('V19 reads a large file in bounded chunks and closes it',t=>{
  const dir=mkdtempSync(join(tmpdir(),'v19-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'archive.zip'),data=Buffer.alloc(2*1024**2+7,9);
  writeFileSync(path,data);const reader=openArchive(path);
  try{assert.equal(reader.digest(),createHash('sha256').update(data).digest('hex'));
  assert.deepEqual(reader.subarray(data.length-7,data.length),data.subarray(-7));assert.throws(()=>reader.subarray(0,data.length+1))}
  finally{reader.close()}
  assert.throws(()=>reader.subarray(0,1));
});
test('V19 rejects stale, incomplete, altered or mismatched evidence',()=>{
  const j=makeJob();assert(reusable(j,bk));
  for(const patch of [{state:'FAIL'},{state:'BLOCKED'},{subset:true},{profile:'quick'},{stages:j.stages.slice(0,-1)},
    {browser:{status:'passed'}},{finished:new Date(Date.now()-21600001).toISOString()},{tests:{...j.tests,skipped:1}}])assert(!reusable({...j,...patch},bk));
  assert(!reusable(j,digest));assert(!reusable(null,bk));
  assert.notEqual(evidenceKey(j,{workers:1},'full',{},bk),evidenceKey(j,{workers:2},'full',{},bk));
  assert.equal(readEvidence(k=>k.startsWith('job-')?j:{id:j.id,hash:digest},bk),null);
});
test('V19 short diagnostics keep the original blocker and distinguish test exits',()=>{
  assert.match(brief({state:'BLOCKED',errorCode:'DIRTY_TREE',status:'Commit files'}),/DIRTY_TREE/);
  const s=brief({state:'FAIL',stages:[{name:'test',status:'failed',exitCode:134}],failures:Array(100).fill({file:'test.ts',message:'Authorization: Bearer dummyvalue1234'})});
  assert.match(s,/134/);assert(!s.includes('dummyvalue1234'));assert(s.length<2000);
});
function mockGithub(j,writes,existing=false){
 return (path,body)=>{
  if(body)writes.push([path,body]);
  if(path.startsWith('branches/'))return {commit:{sha:path.endsWith('/main')||path==='branches/expert'&&j.branch!=='expert'?'4'.repeat(40):sha}};
  if(path.startsWith('pulls?'))return existing?[{head:{repo:{full_name:'muhammadmobeenuk/RepX-AI'},ref:j.branch,sha},html_url:'existing'}]:[];
  if(path.startsWith('commits/'))return {total_count:0,check_runs:[]};
  if(path.startsWith('compare/'))return {status:'ahead',ahead_by:1};
  if(path.startsWith('git/matching-refs/'))return [];
  if(path==='git/refs')return {};
  if(path==='pulls')return {head:{sha},base:{sha:'4'.repeat(40)},html_url:'draft'};
  throw Error(path);
 };
}
test('V19 GitHub plan is read only, blocks head drift and avoids duplicate drafts',()=>{
 const j=makeJob(),writes=[],o={api:mockGithub(j,writes),checkLocal:()=>j.key};
 prepare(j,'expert',o);
 assert.throws(()=>prepare(j,'expert',{...o,checkLocal:()=>''}));
 assert.throws(()=>prepare(j,'expert',{...o,confirm:sha}));
 assert.throws(()=>prepare(makeJob('main'),'expert',o));
 assert.equal(prepare(j,'expert',{...o,api:mockGithub(j,writes,true),confirm:sha,allowWorkflows:true}).pr,'existing');
 assert.equal(writes.length,0);
});
test('V19 release drafts use temporary heads and never merge',()=>{
 const j=makeJob('expert'),writes=[];
 prepare(j,'main',{api:mockGithub(j,writes),checkLocal:()=>j.key,confirm:sha,allowWorkflows:true});
 assert.deepEqual(writes.map(([p])=>p),['git/refs','pulls']);
 assert.equal(writes[1][1].draft,true);assert.match(writes[1][1].head,/^release\//);
});
test('V19 provider runtime selection is exact and cleanup survives an accounting error',async()=>{
 const key={variant:'VARIANT_GPU',shape:'SHAPE_HIGHMEM',accelerator:'T4'},calls=[];
 const send=async(_,options)=>{
   const {params:{name,arguments:args},id}=JSON.parse(options.body);
   calls.push(name);
   if(name==='create_runtime')assert.deepEqual(args.runtime.runtimeSpec,key);
   const data=name==='list_runtime_specs'?{runtimeSpecs:[{key,eligible:true}]}:{name:'runtimes/'+args.runtimeId};
   return Response.json({id,result:{structuredContent:data}});
 };
 const conf={runtime:'auto',shape:key.shape,gpuKey:gpuKey(key)};
 await assert.rejects(execute({},conf,'',()=>{},send,()=>{}, {onRuntimeCreated(){throw Error('accounting')}}),/accounting/);
 assert.deepEqual(calls,['list_runtime_specs','create_runtime','delete_runtime']);
 calls.length=0;
 await assert.rejects(execute({},{...conf,gpuKey:'SHAPE_HIGHMEM/A100'},'',()=>{},send),/eligible/);
 assert.deepEqual(calls,['list_runtime_specs']);
});
test('V19 disk pipeline reuses a matching pass without authorizing, uploading or reserving again',async t=>{
 const {execFileSync}=await import('node:child_process');
 const home=mkdtempSync(join(tmpdir(),'v19-history-'));t.after(()=>rmSync(home,{recursive:true,force:true}));
 const script=`
 import {processJob} from './autopilot/engine.mjs';
 import {save,load} from './autopilot/account.mjs';
 import assert from 'node:assert/strict';
 const config=${JSON.stringify(cfg)},j=${JSON.stringify(makeJob())};
 save('config.json',config);
 let count=0,closed=0;
 const store={isDefaultHomeStore:true,read:load,write:save};
 const services={verify:()=>{},inspect:()=>j,authorize:()=>++count,
   archive:()=>({receipt:{repository:'muhammadmobeenuk/RepX-AI',schema:1,commit:j.sha,digest:j.digest},dispose(){closed++}}),
   cloud:(_job,_cfg,_token,progress)=>{progress("Provisioning","studio-mock");progress("Released");return {report:{...j,schema:4,target:'full',active:null,state:'finished',run:'a'.repeat(32),commit:j.sha}}}};
 const first=await processJob(config,store,services,true);
 assert.equal(first.state,'PASS',JSON.stringify(first));
 const repeat=await processJob(config,store,services,true);
 assert.equal(repeat.id,first.id);assert.equal(repeat.reused,true);
 assert.equal(count,1);assert.equal(closed,1);assert.equal(load('budget.json').count,1);
 const fresh=await processJob(config,store,services,true,{fresh:true});
 assert.notEqual(fresh.id,first.id);assert.equal(count,2);assert.equal(closed,2);
 `;
 execFileSync(process.execPath,['--input-type=module','-e',script],{cwd:new URL('../',import.meta.url),env:{...process.env,REPX_AUTOMATION_HOME:home},stdio:'pipe'});
 assert.equal(readFileSync(join(home,'verification-history.jsonl'),'utf8').trim().split('\n').length,2);
});
test('V19 local dashboard filters GPU inventory, preserves consent and returns brief blockers',async t=>{
 const {localServer}=await import('../local/server.mjs');
 const j=makeJob(),key={variant:'VARIANT_GPU',shape:'SHAPE_HIGHMEM',accelerator:'T4'};
 let submitted;
 const server=localServer({apiDeps:{
  status:()=>({...cfg,hooks:{},budget:{}}),hasStoredCredentials:()=>false,verifyStoredCredentialsReadable:()=>false,
  access:async()=>'fixture',inspectAccount:async()=>({specs:[{key,eligible:true},{key:{...key,accelerator:'A100'},eligible:false}]}),
  start:async(_,manual,opts)=>{submitted={manual,...opts};return {...j,reused:true}},
  getJobReport:()=>({id:j.id,state:'BLOCKED',errorCode:'DIRTY_TREE',status:'Commit intended files'})
 }});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 const root='http://127.0.0.1:'+server.address().port,headers={'X-RepX-Monitor':'1'};
 const get=async path=>(await fetch(root+path,{headers})).json();
 const html=await (await fetch(root)).text();
 for(const id of ['stWorkers','stCompute','stReuse','cloudHardware','cloudPrice','cloudFresh'])assert(html.includes('id="'+id+'"'));
 const {csrfToken}=await get('/api/session');
 const {gpuOptions}=await get('/api/autopilot/colab?live=1');
 assert.deepEqual(gpuOptions,['SHAPE_HIGHMEM/T4']);
 const body={compute:'gpu',gpuKey:gpuOptions[0],gpuRate:5,confirmGpu:true,fresh:true};
 const response=await fetch(root+'/api/autopilot/check',{method:'POST',body:JSON.stringify(body),headers:{...headers,'X-RepX-CSRF':csrfToken,'Content-Type':'application/json'}});
 assert.equal((await response.json()).reused,true);assert.deepEqual(submitted,{manual:true,...body});
 assert.match((await get('/api/autopilot/job/'+j.id)).report.brief,/DIRTY_TREE/);
});
