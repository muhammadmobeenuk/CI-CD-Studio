import {assessment,checkpointEvidence} from './recovery-plan.mjs';
import {randomUUID,verify} from 'node:crypto';
import {join,resolve} from 'node:path';
import {readFileSync,existsSync,mkdirSync,openSync,closeSync,writeFileSync,fsyncSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {readState,ownerAlive} from '../autopilot/state-io.mjs';
import {readExecutionJournal} from '../autopilot/execution-journal.mjs';
import {inspectReliability} from '../autopilot/reliability.mjs';
import {getBudgetSummary} from '../autopilot/budget.mjs';
import {store,atomic,record,integrity} from './store.mjs';
import {git,identify,ensure,project,inspect} from './projects.mjs';
import {evidenceReview,gateIdentity} from './assurance.mjs';
import {recovery,hash} from './intelligence.mjs';

export function review(home,{includeIdentity=false}={}){
 const read=n=>readState(join(home,n+'.json'));
 const job=read('latest'),owner=read('running/owner'),cancel=read('cancel'),pending=read('pending'),config=read('config')||{};
 const budget=getBudgetSummary(config,{homeDir:home});
 const events=job?.id?readExecutionJournal(home,job.id).events:[];
 let head=null;
 if(job?.state==='RUNNING'&&config.repo&&[config.repo,...(config.trustedWorktrees||[])].includes(job.worktree||job.repo)){
 try{const r=identify(job.worktree||job.repo);head=r.clean?r.sha:'dirty'}catch{}
 }
 const decision=recovery({job,owner,cancel,pending,reservation:budget.activeReservation,events,alive:ownerAlive(owner?.pid),head});
 const reliability=inspectReliability(home);
 if((!reliability.ok||budget.activeRuntimes.length||budget.failedCleanups.length||existsSync(join(home,'running'))||cancel)&&['IDLE','TERMINAL'].includes(decision.state))decision.state='REVIEW';
 return {decision,...(includeIdentity?{identityEvents:events}:{}),recoveryPlan:assessment(decision,checkpointEvidence(job,events)),checks:reliability.checks,events:events.map(({stage,state,at})=>({stage,state,at})),budget:{spent:budget.estimatedSpentToday,remaining:Math.min(budget.estimatedRemainingDaily,budget.estimatedRemainingAllowance),held:budget.activeReservation?.estimatedUnits??null,rate:budget.ratePerHour,configured:!!config.enabled},jobId:reliability.jobId};
}
export function capture(home){
 const r=review(home),payload={job:r.jobId,...r.decision};
 return store(home,db=>atomic(db,()=>{
 const last=db.prepare("SELECT body FROM audit WHERE kind='RECOVERY' ORDER BY seq DESC LIMIT 1").get();
 if(last?.body!==JSON.stringify(payload))record(db,'RECOVERY',payload);
 return r;
 }));
}
export function handoff(home,id,runId,taskId){
 const p=project(home,id),rev=inspect(p);
 ensure(rev.clean,'Dirty checkout');
 return store(home,db=>atomic(db,()=>{
 integrity(db);
 const row=db.prepare("SELECT body FROM audit WHERE kind='RUN' AND json_extract(body,'$.project')=? ORDER BY seq DESC LIMIT 1").get(id);
 const run=JSON.parse(row?.body||'null');
 ensure(run&&run.id===runId&&run.sha===rev.sha,'Only latest matching project evidence is eligible');
 const previous=taskId?db.prepare('SELECT * FROM tasks WHERE id=? AND project=?').get(taskId,id):null;
 if(taskId)ensure(previous?.state==='AWAITING_REVIEW'&&previous.sha!==rev.sha&&previous.updated<=run.at,'Require a new verified revision for an open task');
 ensure(!db.prepare('SELECT 1 FROM tasks WHERE evidence=?').get(runId),'Already submitted');
 const task=taskId||randomUUID(),stage=run.stages.at(-1);
 ensure(previous||!db.prepare("SELECT 1 FROM tasks WHERE project=? AND state='AWAITING_REVIEW'").get(id),'Use existing task ID');
 const seen=db.prepare("SELECT 1 FROM audit WHERE kind='HANDOFF' AND json_extract(body,'$.project')=? AND json_extract(body,'$.fingerprint')=? AND at>?").get(id,stage?.fingerprint||'',Date.now()-86400000);
 const attempts=previous?.attempts||0;
 const prefix=run.route==='LOCAL'&&run.scope==='local'&&run.planDigest===gateIdentity(rev)&&Array.isArray(run.stages)&&run.stages.length>0&&run.stages.length<=rev.gates.length&&run.stages.every((s,i)=>s.id===rev.gates[i].id&&(i===run.stages.length-1?s.state==='FAIL'&&Number.isInteger(s.code)&&s.code!==0:s.state==='PASS'&&s.code===0));
 const state=evidenceReview(rev,run).ok?'VERIFIED_LOCAL':
 run.state==='FAIL'&&prefix&&['CODE','TYPE'].includes(stage?.failure)&&!seen&&attempts<2?'AWAITING_REVIEW':'HUMAN_REVIEW';
 const detail={task,project:id,sha:rev.sha,state,runId,attempts:attempts+Number(state==='AWAITING_REVIEW'),fingerprint:stage?.fingerprint||null};
 db.prepare('INSERT OR REPLACE INTO tasks VALUES(?,?,?,?,?,?,?)').run(task,id,rev.sha,state,detail.attempts,runId,Date.now());
 record(db,'HANDOFF',detail);
 return {...detail,dispatch:'manual',approval:false,brief:state==='AWAITING_REVIEW'?[
 'Project '+id+' • revision '+rev.sha+' • task '+task,
 'Investigate '+stage.id+' / '+stage.failure+' '+(stage.diagnostic||'')+' '+(stage.location||''),
 'Reproduce locally. Fix the cause, preserve assertions, run the failing gate and full local checks. Return the new revision for independent review. No push, deployment or cloud allocation.'].join('\n'):null};
 }));
}
export function backup(home){
 const root=join(home,'centre-backups');mkdirSync(root,{recursive:true,mode:0o700});
 const file=join(root,randomUUID()+'.sqlite');
 const before=store(home,db=>{
 const digest=integrity(db);
 db.prepare('VACUUM INTO ?').run(file);return digest;
 });
 const copy=new DatabaseSync(file,{readOnly:true});
 try{ensure(integrity(copy)===before,'Backup changed or inconsistent')}finally{copy.close()}
 return {file,sha256:hash(readFileSync(file)),audit:before};
}
export function restoreDrill(file,expected,destination){
 const bytes=readFileSync(file);
 ensure(hash(bytes)===expected,'Backup digest mismatch');
 const dir=resolve(destination);mkdirSync(dir,{mode:0o700});
 const fd=openSync(join(dir,'command-centre.sqlite'),'wx',0o600);
 try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}
 return {audit:store(dir,integrity,true),isolated:true};
}
export function authenticate(manifest,key,signature){
 ensure(verify(null,readFileSync(manifest),readFileSync(key,'utf8'),readFileSync(signature)),'Signature rejected');
 return {signature:true};
}

export function receiveIdle(home,payload,config,eligible){
 if(!eligible(payload,config))return false;
 const {sha,clean}=identify(payload.cwd);
 if(!clean)return false;
 const detail={workspace:hash(payload.cwd).slice(0,16),sha,conversation:hash(String(payload.conversationId||'unknown')).slice(0,16)};
 return store(home,db=>atomic(db,()=>{
 const previous=db.prepare("SELECT body FROM audit WHERE kind='IDE_IDLE' ORDER BY seq DESC LIMIT 1").get();
 if(previous?.body===JSON.stringify(detail))return false;
 record(db,'IDE_IDLE',detail);return true;
 }));
}
