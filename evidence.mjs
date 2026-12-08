import {reviewedWorkflow,reviewedRunnerAvailable} from './retry-policy.mjs';
import {validSha} from './release-engine.mjs';
const REPO='muhammadmobeenuk/RepX-AI';
const PATH='.github/workflows/backend-ci.yml';
export const CHECKS=['gates','routing','runner','archive'];
export const REQUIRED_STEPS=[
 'Verify isolated self-hosted runner identity and permissions','Checkout (read-only credentials)',
 'Verify local Node.js 24 toolchain and runner caches','Install from lockfile','Validate repository structure','Type-check',
 'Bundle client and Express backend','Run unit and integration tests with isolated fixtures','Validate required public assets',
 'Validate equipment assets','Install isolated Chromium browser','Verify application browser workflows against disposable PGlite fixture',
 'Verify City Arena responsive layouts and interactions','Verify City Arena multi-tab transaction integrity',
 'Audit locked dependencies (high and critical severity gate)','Recheck canonical build integrity'];
const positive=n=>Number.isSafeInteger(n)&&n>0;
const invalid=m=>Object.assign(Error(m),{safe:true,status:400});
export function validateEvidence(b){
 if(!b||!positive(b.id)||!positive(b.attempt)||!validSha(b.sha)||!Array.isArray(b.steps)||b.steps.length<1||b.steps.length>4||new Set(b.steps).size!==b.steps.length||b.steps.some(s=>!CHECKS.includes(s)))throw invalid('Choose an observed run, exact SHA and unique supported checks');
 if(b.steps.includes('archive')&&(typeof b.archiveId!=='string'||!/^[a-f0-9]{64}$/.test(b.archiveId)))throw invalid('Select an imported archive for integrity verification');
 return {id:b.id,attempt:b.attempt,sha:b.sha,steps:[...b.steps],archiveId:b.archiveId};
}
export async function executeEvidence(input,{read,verifyArchive,now=Date.now,dependencies={}}){
 const b=validateEvidence(input),rows=[];const result=(key,state,detail)=>rows.push({key,state,detail,observedAt:new Date(now()).toISOString()});
 const runPath=`repos/${REPO}/actions/runs/${b.id}`;
 const matches=r=>r?.id===b.id&&r.run_attempt===b.attempt&&r.head_sha===b.sha&&r.head_repository?.full_name===REPO&&[PATH,`${PATH}@refs/heads/expert`,`${PATH}@refs/heads/main`].includes(r.path);
 let first;try{first=await read(runPath);}catch{result('revision','unavailable','GitHub run could not be retrieved.');return {sha:b.sha,id:b.id,attempt:b.attempt,state:'incomplete',rows};}
 if(!matches(first)){result('revision','failed','Run, attempt, repository or workflow identity changed.');return {sha:b.sha,id:b.id,attempt:b.attempt,state:'failed',rows};}
 result('revision','passed','Exact observed run, attempt, commit and repository confirmed.');
 for(const step of b.steps){const unmet=(dependencies[step]||[]).filter(k=>!rows.some(r=>r.key===k&&r.state==='passed'));if(unmet.length){result(step,'blocked',`Prerequisites not passed: ${unmet.join(', ')}.`);continue;}try{
  if(step==='gates'){
   const data=await read(`${runPath}/attempts/${b.attempt}/jobs?per_page=100`);
   if(!Array.isArray(data?.jobs)||!Number.isSafeInteger(data.total_count)||data.total_count!==data.jobs.length||data.jobs.length!==1){result(step,'unavailable','Expected a complete inventory of one reviewed backend verification job.');continue;}
   const job=data.jobs[0],steps=job.steps;
   if(job.name!=='Structure, types, tests, build'||job.runner_name!=='repx-ci-vm'||!Array.isArray(steps)){result(step,'failed','Expected self-hosted verification job was not observed.');continue;}
   const required=[...REQUIRED_STEPS]; // Budget check was added after the initial migration; do not silently waive it.
   const missing=required.filter(n=>steps.filter(s=>s.name===n&&s.status==='completed'&&s.conclusion==='success').length!==1);
   const budget=steps.some(s=>/bundle budget|route budget|check:budgets/i.test(s.name)&&s.status==='completed'&&s.conclusion==='success');
   const nonpassing=steps.filter(s=>['failure','cancelled','timed_out','action_required','startup_failure'].includes(s.conclusion));
   const ok=first.status==='completed'&&first.conclusion==='success'&&job.status==='completed'&&job.conclusion==='success'&&!missing.length&&budget&&!nonpassing.length;
   result(step,ok?'passed':'failed',ok?'All named verification gates and bundle budget reported success.':`Gate evidence incomplete or failing. Missing/non-passing: ${missing.length}; bundle budget: ${budget?'observed':'not passed'}; failed steps: ${nonpassing.length}.`);
  }else if(step==='routing'){
   const data=await read(`repos/${REPO}/contents/${PATH}?ref=${b.sha}`);
   const ok=reviewedWorkflow(data);result(step,ok?'passed':'failed',ok?'Workflow bytes match the existing reviewed self-hosted allowlist.':'Workflow bytes not on the reviewed allowlist. No automatic trust expansion.');
  }else if(step==='runner'){
   const data=await read(`repos/${REPO}/actions/runners?per_page=100`);
   if(!Array.isArray(data?.runners)||!Number.isSafeInteger(data.total_count)||data.total_count!==data.runners.length){result(step,'unavailable','Runner inventory incomplete.');continue;}
   const ok=reviewedRunnerAvailable(data);
   result(step,ok?'passed':'failed',ok?'Named isolated runner currently online and idle.':'Named runner not confirmed online, idle and correctly labelled.');
  }else{
   if(!verifyArchive){result(step,'unavailable','Local release library unavailable.');continue;}
   const verified=await verifyArchive(b.archiveId,b.sha);result(step,'passed',`Stored SHA-256 reverified (${verified.bytes} bytes). Archive is not signed or proven to originate from CI.`);
  }
 }catch{result(step,'unavailable','Evidence could not be verified. Inspect source or local storage; no success inferred.');}}
 try{const final=await read(runPath);const stable=matches(final)&&first.status===final.status&&first.conclusion===final.conclusion&&first.updated_at===final.updated_at;result('fence',stable?'passed':'failed',stable?'Run identity and state remained stable during inspection.':'Run changed during inspection; repeat against fresh observations.');}catch{result('fence','unavailable','Final run identity check unavailable.');}
 return {id:b.id,attempt:b.attempt,sha:b.sha,state:rows.every(r=>r.state==='passed')?'checks_passed':rows.some(r=>r.state==='failed')?'failed':'incomplete',rows};
}
