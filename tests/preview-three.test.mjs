import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {browserEnvironment,browserDiagnostic,browserReceipt,publicEnvironment} from '../tools/browser-environment.mjs';
import {validateMigration,PREVIEW2_DIGEST} from '../tools/supervisor-migration.mjs';
import {acceptanceReceipt,saveAcceptance} from '../tools/installation.mjs';
import {checkpointEvidence,assessment,recoveryPlan} from '../centre/recovery-plan.mjs';
import {store} from '../centre/store.mjs';
function temp(t){const d=mkdtempSync(join(tmpdir(),'p3-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d}
const valid={status:0,stdout:JSON.stringify({python:'3.15.2',playwright:'1.66.0',isolated:true})};
test('managed environment takes precedence over PATH without dropping isolated mode',()=>{
 const result=browserEnvironment({platform:'win32',env:{LOCALAPPDATA:tmpdir()},exists:()=>true,run:(exe,args)=>{assert.match(exe,/RepX-Studio-Python/);assert.equal(args[0],'-I');return valid}});
 assert.equal(result.source,'managed');assert(result.ok);assert(!Object.hasOwn(publicEnvironment(result),'executable'));
});
test('explicit absolute interpreter is selected; bad override never silently falls back',()=>{
 assert.equal(browserEnvironment({env:{STUDIO_PYTHON:join(tmpdir(),'python.exe')},exists:()=>true,run:()=>valid}).source,'explicit');
 assert.equal(browserEnvironment({env:{STUDIO_PYTHON:'relative/python'},exists:()=>true,run:()=>{throw Error('unexpected')}}).code,'INVALID_INTERPRETER');
});
test('isolated environment rejects missing or mismatched Playwright and malformed probes',()=>{
 for(const [r,code] of [[{status:1,stderr:'ModuleNotFoundError: playwright'},'PLAYWRIGHT_MISSING'],[{status:0,stdout:'{}'},'DEPENDENCY_VERSION_MISMATCH'],[{status:0,stdout:'not json'},'INVALID_ENVIRONMENT_PROBE']])assert.equal(browserEnvironment({env:{},run:()=>r}).code,code);
});
test('browser error categories are bounded and redact raw diagnostic content',()=>{
 for(const [r,c] of [[{error:{code:'ENOENT'}},'PYTHON_NOT_FOUND'],[{stderr:'BrowserType.launch secret',status:1},'BROWSER_LAUNCH_FAILED'],[{stderr:'AssertionError secret',status:1},'UI_ASSERTION_FAILED'],[{stderr:'Executable doesn\'t exist',status:1},'BROWSER_MISSING'],[{error:{code:'ETIMEDOUT'}},'BROWSER_TIMEOUT']])assert.equal(browserDiagnostic(r),c);
});
test('browser success requires an exact single complete report',()=>{
 const stdout='90 layout checks. Errors []\n';assert(browserReceipt({status:0,stdout}).ok);
 for(const r of [{status:1,stdout},{status:0,stdout:''},{status:0,stdout:stdout+stdout},{status:0,stdout:'90 layout checks. Errors [1]'}])assert(!browserReceipt(r).ok);
});
const now=Date.now(),instance='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',record={root:'root',digest:PREVIEW2_DIGEST,state:'RUNNING',stop:0,beat:now,instance,pid:42};
const migration={record,identity:{version:'21.0.0-preview.2',digest:PREVIEW2_DIGEST,instance,profile:'primary'},root:'root',profile:'primary',alive:true,busy:false,now,currentDigest:'x'};
test('matching old supervisor may be stopped even after replacement changes its probe state',()=>{
 assert.equal(validateMigration(migration).pid,42);assert.equal(validateMigration({...migration,record:{...record,state:'UNRESPONSIVE'}}).pid,42);assert.equal(validateMigration({...migration,record:{...record,state:'STARTING'}}).pid,42);
});
for(const [name,change] of Object.entries({busy:{busy:true},unknown:{alive:null},stale:{now:now+11000},root:{root:'foreign'},version:{identity:{...migration.identity,version:'unknown'}},instance:{identity:{...migration.identity,instance:'other'}},profile:{identity:{...migration.identity,profile:'third'}},alreadyStopping:{record:{...record,stop:1}},foreignDigest:{record:{...record,digest:'f'.repeat(64)}}}))test('migration refuses '+name,()=>assert.throws(()=>validateMigration({...migration,...change})));
const job={id:'11111111-1111-1111-1111-111111111111',sha:'a'.repeat(40),digest:'b'.repeat(64),checkpoints:[{schema:1,run:'c'.repeat(32),commit:'a'.repeat(40),digest:'b'.repeat(64),codeDigest:'d'.repeat(64),session:'runtimes/r1/sessions/s1',executionId:instance,stageId:'07-test',state:'COMPLETE',at:new Date().toISOString()}]};
const events=[{job:job.id,sha:job.sha,stage:'07-test',execution:instance,state:'COMPLETE'}];
test('corroborated local checkpoint identity is not remote verification',()=>{
 const evidence=checkpointEvidence(job,events);assert.equal(evidence.state,'LOCAL_IDENTITY_MATCH');assert.equal(evidence.count,1);
 const r=assessment({state:'CHECKPOINTS_PRESERVED'},evidence);assert.equal(r.providerVerified,false);assert.equal(r.replay,false);assert.equal(r.release,false);assert.equal(r.cloudAllocation,false);
});
test('checkpoint mismatches and legacy evidence fail closed',()=>{
 for(const change of [{digest:'f'.repeat(64)},{run:'invalid'},{session:'other'},{executionId:'wrong'},{codeDigest:'invalid'},{commit:'z'.repeat(40)}])assert.equal(checkpointEvidence({...job,checkpoints:[{...job.checkpoints[0],...change}]},events).state,'CONFLICT');
 assert.equal(checkpointEvidence({...job,digest:undefined},events).state,'LEGACY_OR_INCOMPLETE');assert.equal(checkpointEvidence(job,[]).state,'CONFLICT');
});
test('review acknowledgment is durable, idempotent and cannot mutate job or reserve resources',t=>{
 const home=temp(t),file=join(home,'latest.json');writeFileSync(file,JSON.stringify(job));const review=()=>({jobId:job.id,decision:{state:'CHECKPOINTS_PRESERVED'},identityEvents:events});
 const initial=readFileSync(file);const plan=recoveryPlan(home,review);assert(!plan.replay);assert(!recoveryPlan(home,review,plan.token).duplicate);assert(recoveryPlan(home,review,plan.token).duplicate);assert.deepEqual(readFileSync(file),initial);
 assert.equal(store(home,d=>d.prepare("SELECT count(*) n FROM audit WHERE kind='RECOVERY_ACK'").get().n,true),1);
 writeFileSync(file,JSON.stringify({...job,phase:'changed'}));assert.throws(()=>recoveryPlan(home,review,plan.token),/changed/);
});
test('acceptance receipt binds exact release and complete browser and regression counts',t=>{
 const home=temp(t),dir=temp(t);writeFileSync(join(dir,'RELEASE-MANIFEST.json'),'test');
 const checks=['integrity','frontend','windows','regression','browser'].map(name=>({name,ok:true}));checks[3]={...checks[3],exit:0,counts:{tests:3,pass:3,fail:0,cancelled:0,skipped:0,todo:0}};checks[4]={...checks[4],exit:0,layoutChecks:90};
 assert(!acceptanceReceipt(home,dir,3).ok);saveAcceptance(home,dir,{ok:true,checks});assert(acceptanceReceipt(home,dir,3).ok);assert(!acceptanceReceipt(home,dir,4).ok);writeFileSync(join(dir,'RELEASE-MANIFEST.json'),'changed');assert(!acceptanceReceipt(home,dir,3).ok);
});
