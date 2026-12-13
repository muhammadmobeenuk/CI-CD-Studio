import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {forecast,decideGitHub,recommend} from '../autopilot/planner.mjs';
import {brief,evidenceKey} from '../autopilot/policy.mjs';
import {buildStageScript} from '../colab/cloud.mjs';
import {localServer} from '../local/server.mjs';
const c={compute:'auto',rate:.26,daily:.5,units:10,maxMinutes:60,profile:'full'};
const budget={estimatedSpentToday:.425142,estimatedAllocatedTotal:.425142,maxRunsPerDay:10,runsToday:1};
const sha='e'.repeat(40),now=Date.now();
const makeRun=(extra={})=>({head_sha:sha,id:41,status:'completed',event:'pull_request',conclusion:'success',
 head_repository:{full_name:'muhammadmobeenuk/RepX-AI'},updated_at:new Date(now).toISOString(),...extra});
test('V19.1 small daily allowance exposes exact shortfall',()=>{
 const f=forecast(c,budget);
 assert.equal(f.remaining,.074858);assert.equal(f.reserve,.312);
 assert.equal(f.shortfall,.237142);assert.equal(f.coveredRuns,0);assert.equal(f.typicalUnits,null);
 assert.equal(forecast({...c,rate:0},budget),null);
});
test('V19.1 median matches profile, real shape, accelerator and gate set',()=>{
 const row={state:'PASS',plan:{shape:'SHAPE_HIGHMEM'},profile:'full',runtimeSeconds:600};
 const f=forecast({...c,daily:5},budget,[row,{...row,runtimeSeconds:1200},{...row,state:'FAIL'},
 {...row,actualShape:'SHAPE_STANDARD'},{...row,profile:'quick'},{...row,releaseChecks:true},{...row,plan:{...row.plan,accelerator:'T4'}}]);
 assert.equal(f.samples,2);assert.equal(f.typicalMinutes,15);assert.equal(f.typicalUnits,.065);assert.equal(f.coveredRuns,9);
});
test('V19.1 advice requires an actual GPU workload and eligible hardware',()=>{
 const keys=['SHAPE_HIGHMEM/A100','SHAPE_STANDARD/T4','SHAPE_HIGHMEM/T4'];
 assert.equal(recommend(keys,true),keys[1]);assert.equal(recommend(keys,false),null);assert.equal(recommend([],true),null);
});
test('V19.1 GitHub requires exact commit, trusted repo and current success',()=>{
 const hold=x=>decideGitHub(sha,[makeRun(x)],now).hold;
 assert(hold({}));assert(hold({status:'queued'}));assert(!hold({head_sha:'b'.repeat(40)}));
 assert(!hold({head_repository:{full_name:'other'}}));assert(!hold({updated_at:new Date(now-21600001).toISOString()}));
 assert(!hold({conclusion:'failure'}));assert(!hold({event:'workflow_dispatch'}));
 assert(!decideGitHub(sha,[makeRun(),makeRun({id:44,conclusion:'failure'})],now).hold);
});
function isolated(t,script){
 const dir=mkdtempSync(join(tmpdir(),'studio191-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:4}));
 return execFileSync(process.execPath,['--input-type=module','-e',script],{cwd:new URL('../',import.meta.url),
 env:{...process.env,HOME:dir,USERPROFILE:dir,REPX_AUTOMATION_HOME:dir},stdio:'pipe'});
}
test('V19.1 matching GitHub run blocks before allocation and never earns a Studio pass',t=>{
 isolated(t,`
 import {processJob} from './autopilot/engine.mjs';
 import {load,save} from './autopilot/account.mjs';
 import assert from 'node:assert/strict';
 let calls=0;
 const c={...${JSON.stringify(c)},repo:'test',enabled:true,githubGuard:true};
 const r=await processJob(c,{isDefaultHomeStore:true,read:load,write:save},
 {verify:()=>{},inspect:()=>({key:'main:sha',sha:'e'.repeat(40)}),githubFor:async()=>({hold:true,state:'queued',url:'https://github.com/'}),authorize:()=>calls++},true);
 assert.equal(r.state,'BLOCKED');assert.equal(r.errorCode,'GITHUB_DUPLICATE');assert.equal(calls,0);assert.equal(load('budget.json'),null);
 `);
});
test('V19.1 stale hook migration backs up and preserves unrelated entries',t=>{
 isolated(t,`
 import {inspectHooks,manageHooks} from './autopilot/engine.mjs';
 import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
 import {homedir} from 'node:os';
 import {dirname} from 'node:path';
 import assert from 'node:assert/strict';
 assert.equal(homedir(),process.env.REPX_AUTOMATION_HOME);
 const h=inspectHooks(),old='"node" "/old/autopilot/cli.mjs" hook';
 const data={other:{ok:true},[h.hookName]:{Stop:[{type:'command',command:old,timeout:1500}]}};
 mkdirSync(dirname(h.hooksPath),{recursive:true});writeFileSync(h.hooksPath,JSON.stringify(data));
 assert.throws(()=>manageHooks(true,'changed'));
 assert.equal(manageHooks(true,old).matchesCurrentInstall,true);
 assert.equal(manageHooks(false).installed,false);
 assert.deepEqual(JSON.parse(readFileSync(h.hooksPath)),{other:{ok:true}});
 assert.equal(readdirSync(homedir()).filter(x=>x.startsWith('hooks-backup-')).length,2);
 `);
});
test('V19.1 release gates are opt-in and have distinct cache identity',()=>{
 assert.notEqual(evidenceKey({}, {},'full',{},'v'),evidenceKey({}, {},'full',{releaseChecks:true},'v'));
 const s=buildStageScript('11-responsive',{releaseChecks:true});
 assert.match(s,/RELEASE_CHECKS = True/);assert.match(s,/verify-city-arena-multitab-locks/);
 assert.match(s,/audit-level=high/);assert.match(s,/check:build/);
 assert.match(buildStageScript('11-responsive',{}),/RELEASE_CHECKS = False/);
});
test('V19.1 short report prioritizes failure locations over long stage tails',()=>{
 const msg=brief({state:'FAIL',id:'job',sha,stages:Array(13).fill({status:'failed',reason:'x'.repeat(500)}),
 failures:[{file:'file.test.ts',message:'timed out',stack:'file.test.ts:24:10'}]});
 assert(msg.length<1150);assert.match(msg,/file.test.ts/);assert.match(msg,/:24:10/);
});
test('V19.1 settings API includes forecast, hook mismatch and policies',async t=>{
 const server=localServer({apiDeps:{status:()=>({...c,githubGuard:true,budget,hooks:{installed:true,matchesCurrentInstall:false,actualCommand:'old',expectedCommand:'new'}}),listJobHistory:()=>[],verifyRelease:async()=>({files:305})}});
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>server.close());
 const root='http://127.0.0.1:'+server.address().port;
 const data=await (await fetch(root+'/api/autopilot/settings',{headers:{'X-RepX-Monitor':'1'}})).json();
 assert.equal(data.hooks.status,'mismatched');assert.equal(data.forecast.coveredRuns,0);assert.equal(data.config.githubGuard,true);
 const html=await (await fetch(root)).text();
 for(const id of ['planDevices','planFresh','costPreview','stGitHubGuard','stRelease','hookExpected','readCi'])assert(html.includes('id="'+id+'"'));
});
test('V19.1 previous Windows results only print on explicit request',()=>{
 const src=readFileSync(new URL('../acceptance/windows-check.mjs',import.meta.url),'utf8');
 assert(src.includes("if(process.argv.includes('--previous'))lastResult()"));
});
