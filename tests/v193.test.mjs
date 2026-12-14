import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {health} from '../autopilot/health.mjs';
import {retire,requireEmpty,validateOrphan} from '../autopilot/recovery.mjs';
import {reporterSource,parsePulse,boundedStage} from '../colab/pulse.mjs';
import {resourcePlan} from '../autopilot/policy.mjs';
import {acquirePidLock,assets} from '../local/server.mjs';
import {buildStageScript} from '../colab/cloud.mjs';
const id='11111111-1111-4111-8111-111111111111',runtime='studio-'+id;
const now=Date.parse('2026-12-14T01:00:00Z'),ago=n=>new Date(now-n*1000).toISOString();
const job={state:'RUNNING',id,runtime,updated:ago(1000),stageNo:7,stageSince:ago(1200)},owner={id,at:ago(4)};
const b={schema:2,allocated:1,spent:1,entries:[],activeRuntimes:[{runtimeId:runtime,jobId:id}],activeReservation:{jobId:id,runtimeId:runtime,preliminaryDelta:0.1}};
const ctx={runHex:'a'.repeat(32),commit:'b'.repeat(40)};
function temp(t){const dir=mkdtempSync(join(tmpdir(),'studio-v193-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir}
test('run lock alone is not evidence of activity',()=>{
 assert.equal(health(job,null,true,true,true,now).label,'Owner unknown');
 assert.equal(health(job,null,false,false,false,now).label,'State mismatch');
});
test('owner heartbeat has a separate clock from test counts',()=>{
 assert.equal(health(job,owner,true,true,true,now).label,'Signal delayed');
 assert.equal(health({...job,pulse:{at:ago(10)},lastCountAt:ago(181)},owner,true,true,true,now).label,'Tests quiet');
 assert.equal(health({...job,pulse:{at:ago(10)},lastCountAt:ago(5)},owner,true,true,true,now).level,'good');
});
test('stage seven deadline measured from start, not the last retry',()=>{
 assert.equal(health({...job,stageSince:ago(1512),updated:ago(1)},owner,true,true,true,now).label,'Stage overdue');
});
test('reporter emits only numeric progress bound to run identity',async t=>{
 const dir=temp(t),path=join(dir,'report.mjs');
 writeFileSync(path,reporterSource(ctx.runHex,ctx.commit));
 const Reporter=(await import(pathToFileURL(path).href)).default;
 const r=new Reporter();r.onTestRunStart();
 for(const state of ['passed','failed','skipped'])r.onTestCaseResult({name:'PRIVATE',result:()=>({state})});
 r.onTestModuleEnd();r.onTestRunEnd();
 const raw=readFileSync(join(dir,'progress.json'),'utf8');
 assert.ok(!raw.includes('PRIVATE'));assert.deepEqual(parsePulse(raw,ctx),{passed:1,failed:1,other:1,files:1,sequence:2});
});
test('wrong, replayed and regressing samples cannot advance status',()=>{
 const p={run:ctx.runHex,commit:ctx.commit,files:1,passed:3,failed:1,other:0,sequence:4};
 for(const change of [{run:'old'},{passed:-1},{failed:'0'},{commit:'bad'},{sequence:3},{files:0,sequence:5}]){
 assert.equal(parsePulse(JSON.stringify({...p,...change}),ctx,p),null)}
});
test('unresponsive stage is bounded even when its transport ignores abort',async()=>{
 let signal;await assert.rejects(boundedStage(s=>{signal=s;return new Promise(()=>{})},15),e=>e.mcpCode==='DEADLINE_EXCEEDED');assert.equal(signal.aborted,true);
});
test('explicit cancellation is distinct from a deadline',async()=>{
 const controller=new AbortController();
 const pending=boundedStage(()=>new Promise(()=>{}),5000,controller.signal);controller.abort();
 await assert.rejects(pending,e=>e.mcpCode==='CANCELLED');
});
test('adaptive cap respects shape and profile, fixed mode respects existing limits',()=>{
 const c={autoWorkers:true,workerLimit:2,rate:.2,compute:'auto'};
 const cap=(cfg,profile='full')=>resourcePlan(cfg,profile,{},4e9,8e9).workers;
 assert.equal(cap(c),4);assert.equal(cap(c,'quick'),1);assert.equal(cap({...c,compute:'standard'}),2);assert.equal(cap({...c,autoWorkers:false}),2);
});
test('stage script preserves default and JSON reporters with side channel',()=>{
 const code=buildStageScript('07-test',ctx);
 for(const v of ['--reporter=default','--reporter=json','studio-progress.mjs','timeout_sec=1500','progress.json'])assert.ok(code.includes(v));
});
test('recovery refuses unknown, paginated and occupied runtime lists',()=>{
 for(const x of [null,{}, {runtimes:[{}]},{runtimes:[],nextPageToken:'more'},{runtimes:[],error:true}])assert.throws(()=>requireEmpty(x));
 requireEmpty({runtimes:[]});requireEmpty([]);
});
test('orphan check refuses a live PID, mismatched reservation and recent progress',()=>{
 const check=(j,ledger=b,o=null)=>validateOrphan(id,j,ledger,{runtime,jobId:id},o,now);
 check(job);assert.throws(()=>check({...job,ownerPid:process.pid},b,{id,pid:process.pid,at:ago(600)}));
 assert.throws(()=>check(job,{...b,activeReservation:null}));assert.throws(()=>check({...job,updated:ago(1)}));
});
test('recovery keeps estimated consumption and cannot retire twice',()=>{
 const out=retire(b,id);assert.equal(out.spent,b.spent);assert.equal(out.allocated,b.allocated);
 assert.equal(out.activeReservation,null);assert.throws(()=>retire(out,id));
});
test('startup rejects stale installed dashboard without killing it',async t=>{
 const server=createServer((_,res)=>res.end(JSON.stringify({version:'18.5.0-preview.3'})));
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close());
 await assert.rejects(acquirePidLock(join(temp(t),'dashboard.pid'),server.address().port),/another build/);
 assert.ok(server.listening);
});
test('profile center and signal panels served offline with matching selectors',()=>{
 const html=assets().get('/')[1],js=assets().get('/local.js')[1];
 for(const key of ['opStageBars','opBrief','opProfiles','opInspect','adaptive193','opPlot','opRows']){
  assert.ok(html.includes('id="'+key+'"'));assert.ok(js.includes(key));
 }
});
