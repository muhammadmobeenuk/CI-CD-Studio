import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {stageIdentity,wrapStage,readCheckpoint,validateStageResult,checkpointPath} from '../colab/checkpoints.mjs';
import {executeCodeResumable,rpc,buildStageScript,STAGED_SEQUENCE} from '../colab/cloud.mjs';
import {forecast} from '../autopilot/planner.mjs';
import {upgradePreflight} from '../tools/upgrade-preflight.mjs';
import {assets} from '../local/server.mjs';
const ctx={runHex:'a'.repeat(32),commit:'b'.repeat(40),digest:'c'.repeat(64)};
const session='runtimes/studio-fixture/sessions/s-fixture',exec='12345678-1234-1234-1234-123456789abc',stage='07-test';
const value={id:stage,order:7,status:'passed',exitCode:0,seconds:1};
const identity=stageIdentity(ctx,session,exec,stage,'print(1)');
const proof=(change={})=>JSON.stringify({identity,state:'COMPLETE',result:value,...change});
test('checkpoint requires exact run, commit, digest, session, execution, stage and code identity',()=>{
 assert.deepEqual(readCheckpoint(proof(),identity),value);
 for(const k of Object.keys(identity))assert.throws(()=>readCheckpoint(proof({identity:{...identity,[k]:'different'}}),identity));
 for(const change of [{state:'DISPATCHED'},{result:{...value,id:'06-build'}},{result:{...value,exitCode:1}},{result:{...value,seconds:-1}}])assert.throws(()=>readCheckpoint(proof(change),identity));
 assert.throws(()=>readCheckpoint('x'.repeat(262145),identity));
 assert.equal(validateStageResult({...value,status:'failed'},stage).status,'failed');
});
function python(){for(const cmd of ['python3','python','py']){const r=spawnSync(cmd,['--version'],{encoding:'utf8',windowsHide:true,timeout:5000});if(r.status===0&&/Python 3\./.test(r.stdout+r.stderr))return cmd}return null}
test('Python checkpoint executes once and replays only the identical completed observation',t=>{
 const dir=mkdtempSync(join(tmpdir(),'studio195-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const py=python();assert.ok(py,'Python 3 required for actual remote script acceptance');
 const code=`from pathlib import Path\np = Path(${JSON.stringify(join(dir,'count'))})\np.write_text(str(int(p.read_text())+1) if p.exists() else '1')\nprint(${JSON.stringify(JSON.stringify(value))})`;
 const id=stageIdentity(ctx,session,exec,stage,code);const go=i=>spawnSync(py,['-c',wrapStage(code,i,dir)],{encoding:'utf8',windowsHide:true,timeout:10000});
 for(let i=0;i<2;i++){const r=go(id);assert.equal(r.status,0,r.stderr);assert.deepEqual(JSON.parse(r.stdout),value)}
 assert.equal(readFileSync(join(dir,'count'),'utf8'),'1');
 assert.deepEqual(readCheckpoint(readFileSync(checkpointPath({...ctx,remoteHome:dir},stage),'utf8'),id),value);
 assert.notEqual(go({...id,executionId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'}).status,0);
 assert.equal(readFileSync(join(dir,'count'),'utf8'),'1');
});
test('Python interrupted stage claim refuses reexecution without a completed checkpoint',t=>{
 const dir=mkdtempSync(join(tmpdir(),'studio195-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const code=`from pathlib import Path\nPath(${JSON.stringify(join(dir,'effect'))}).write_text('first')\nraise RuntimeError('interrupted')`;
 const id=stageIdentity(ctx,session,exec,stage,code),py=python();assert.ok(py,'Python 3 required');
 const go=()=>spawnSync(py,['-c',wrapStage(code,id,dir)],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.notEqual(go().status,0);writeFileSync(join(dir,'effect'),'unchanged');
 const r=go();assert.notEqual(r.status,0);assert.match(r.stderr,/no replay/);assert.equal(readFileSync(join(dir,'effect'),'utf8'),'unchanged');
});
test('lost response recovers completed stage from read-only proof without second execution',async()=>{
 let calls=0;const send=async()=>{calls++;throw Object.assign(Error('lost'),{name:'TimeoutError'})};
 const r=await executeCodeResumable(send,'fixture',{session,executionId:exec,code:'print(1)'},{recoverResult:async()=>readCheckpoint(proof(),identity),retryDelayMs:1});
 assert.equal(calls,1);assert.equal(r.checkpointRecovered,true);assert.deepEqual(JSON.parse(r.stdout),value);
});
test('no proof retries the same execution only; cancellation never accepts recovered evidence',async()=>{
 const ids=[];const send=async(_,o)=>{const req=JSON.parse(o.body);ids.push(req.params.arguments.executionId);if(ids.length===1)throw Error('lost');return Response.json({id:req.id,result:{structuredContent:{session,executionId:exec,stdout:'{}'}}})};
 await executeCodeResumable(send,'fixture',{session,executionId:exec,code:'print(1)'},{recoverResult:async()=>null,retryDelayMs:1});assert.deepEqual(ids,[exec,exec]);
 const controller=new AbortController();await assert.rejects(executeCodeResumable(async()=>{throw Error('lost')},'fixture',{session,executionId:exec,code:'print(1)'},{signal:controller.signal,recoverResult:async()=>{controller.abort();return value}}),e=>e.mcpCode==='CANCELLED');
});
test('unmatched MCP success never becomes verification evidence',async()=>{
 await assert.rejects(rpc(async()=>Response.json({id:'other',result:{structuredContent:{ok:true}}}),'fixture','execute_code',{}),/identity/);
});
test('forecast reports affordable window and historical P90 without changing profile or reserve',()=>{
 const c={maxMinutes:60,rate:.26,daily:.5,units:10,compute:'high',profile:'full'},b={estimatedSpentToday:.179754,estimatedAllocatedTotal:.6,maxRunsPerDay:10,runsToday:1};
 const rows=[60,120,180,240,300].map(runtimeSeconds=>({profile:'full',actualShape:'SHAPE_HIGHMEM',state:'PASS',runtimeSeconds}));
 const f=forecast(c,b,rows);assert.equal(f.reserve,.312);assert.equal(f.headroom,.008246);assert.equal(f.affordableMinutes,61);assert.equal(f.p90Minutes,5);assert.equal(forecast(c,b,rows.slice(0,4)).p90Minutes,null);
});
test('upgrade preflight blocks old server or unresolved state and checkpoint view is served',async()=>{
 const opts={verify:async()=>({version:'fixture'}),layout:name=>({name}),inspect:async p=>({profile:p.name,server:'STOPPED',safeToStop:true,supervisorAlive:false,supervisor:'NONE'})};
 assert.equal((await upgradePreflight(opts)).ok,true);
 for(const patch of [{server:'DIFFERENT'},{safeToStop:false},{supervisorAlive:true}])assert.equal((await upgradePreflight({...opts,inspect:async p=>({...await opts.inspect(p),...patch})})).ok,false);
 assert.match(assets().get('/')[1],/id="opCheckpoints"/);assert.match(assets().get('/local.js')[1],/opCheckpoints/);
});

test('all 12 wrapped real stage programs compile in Python without running repository commands',()=>{
 const py=python();assert.ok(py,'Python 3 required');
 const full={...ctx,shape:'SHAPE_HIGHMEM',gpu:'',workers:2,target:'full',profile:'full',remoteZip:'/content/source.zip',remoteWork:'/content/work',remoteHome:'/content/home',remoteMeta:'/content/meta.json',remoteReport:'/content/report.json',remoteVitest:'/content/vitest.json',pwDir:'/root/.cache/ms-playwright',changedFiles:[],releaseChecks:true};
 const sources=STAGED_SEQUENCE.slice(0,12).flatMap(def=>{const raw=buildStageScript(def.id,full);return [raw,wrapStage(raw,stageIdentity(full,session,exec,def.id,raw),full.remoteHome)]});
 const r=spawnSync(py,['-c','import sys,json; [compile(s,"<studio>","exec") for s in json.load(sys.stdin)]'],{input:JSON.stringify(sources),encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(r.status,0,r.stderr);
});
