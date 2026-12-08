// Pure, deterministic, read-only evidence interpretation. No execution, persistence or network.
const dxFailure = new Set(['failure','timed_out','startup_failure']);
const dxRules = [
 ['capacity','Storage or quota signal',/\bENOSPC\b|no space left on device|disk quota exceeded/i,'Inspect runner disk and quota evidence; do not delete active artifacts.'],
 ['memory','Memory exhaustion signal',/JavaScript heap out of memory|out of memory: killed process|\bOOMKilled\b/i,'Inspect memory limits and runner samples for this attempt.'],
 ['dependency','Dependency resolution signal',/\bERESOLVE\b|npm ERR! code E(?:404|LOCKVERIFY)|ERR_PNPM_OUTDATED_LOCKFILE|could not resolve dependency/i,'Review lockfile, registry configuration and dependency changes at this SHA.'],
 ['network','Connectivity signal',/\b(?:ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|ETIMEDOUT)\b|could not resolve host/i,'Inspect network or upstream availability before considering a retry.'],
 ['access','Permission or authentication signal',/permission denied|authentication failed|\bEACCES\b|resource not accessible by integration/i,'Inspect permissions and credential configuration locally; never paste credentials.'],
 ['typecheck','TypeScript compiler signal',/\berror TS\d{4,5}\s*:/i,'Inspect the compiler diagnostic and affected source at this commit.'],
 ['test','Test failure signal',/\b[1-9]\d* (?:tests? failed|failed tests?)\b|\bFAIL\s+\S+|AssertionError\b/i,'Inspect the failing test and assertion; reproduce at the exact revision.'],
 ['integrity','Integrity mismatch signal',/checksum (?:mismatch|failed)|sha256sum: WARNING: .*computed checksum did NOT match|hash mismatch/i,'Quarantine the suspect artifact and compare its expected digest and provenance.']
];
export function diagnoseAttempt({run,jobs,observedAt,truncated=false,stale=false,log=null,runs=[]}={}){
 const empty={state:'unavailable',findings:[],signals:[],related:[],failedJobs:null,failedSteps:null,logChecked:false};
 if(stale||!Number.isSafeInteger(run?.id)||run.id<=0||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<=0||!Array.isArray(jobs)||!Number.isFinite(Date.parse(observedAt)))return empty;
 const findings=[],signals=[];let failedJobs=0,failedSteps=0;
 const validJobs=jobs.filter(j=>Number.isSafeInteger(j?.id)&&j.id>0);
 for(const j of validJobs){
  const jobFailed=j.status==='completed'&&dxFailure.has(j.conclusion);
  const bad=Array.isArray(j.steps)?j.steps.filter(s=>s?.status==='completed'&&dxFailure.has(s.conclusion)):[];
  if(jobFailed)failedJobs++;failedSteps+=bad.length;
  const action=j.conclusion==='timed_out'?'Review the timeout boundary, elapsed time and runner availability.':j.conclusion==='startup_failure'?'Review job initialization and runner scheduling evidence.':'Inspect the completed job log and annotations at this exact attempt.';
  if(bad.length){for(const s of bad)findings.push({jobId:j.id,job:String(j.name||`Job #${j.id}`),step:String(s.name||'Unnamed step'),outcome:s.conclusion,action:s.conclusion==='timed_out'?'Inspect the step timeout and duration.':action});}
  else if(jobFailed)findings.push({jobId:j.id,job:String(j.name||`Job #${j.id}`),step:'No failing step reported',outcome:j.conclusion,action});
 }
 const logJob=validJobs.find(j=>j.id===log?.jobId&&j.status==='completed');
 const logChecked=!!logJob&&log.runId===run.id&&log.attempt===run.run_attempt&&typeof run.head_sha==='string'&&/^[a-f0-9]{40}$/i.test(run.head_sha)&&log.sha===run.head_sha&&Number.isFinite(Date.parse(log.observedAt))&&typeof log.text==='string';
 if(logChecked){
  // Match static labels only; never echo raw log snippets into the diagnosis or persist them.
  const lines=log.text.slice(-240000).split(/\r?\n/);
  for(const [key,title,pattern,action] of dxRules){const line=lines.findIndex(x=>pattern.test(x));if(line>=0)signals.push({key,title,action,line:line+1,jobId:logJob.id,job:String(logJob.name||`Job #${logJob.id}`)});}
 }
 // Stable workflow IDs take precedence. Missing IDs are explicitly label-only evidence.
 const dxId=r=>Number.isSafeInteger(r?.workflow_id)&&r.workflow_id>0?r.workflow_id:null;
 const workflowId=dxId(run),relatedBasis=workflowId!==null?'workflow-id':'label-only';
 const related=[];const seen=new Set([run.id]);
 if((workflowId!==null||run.name)&&run.head_branch&&run.event&&Array.isArray(runs))for(const r of runs){if(Number.isSafeInteger(r?.id)&&r.id>0&&!seen.has(r.id)&&(workflowId!==null?dxId(r)===workflowId:dxId(r)===null&&r.name===run.name)&&r.head_branch===run.head_branch&&r.event===run.event&&r.status==='completed'&&dxFailure.has(r.conclusion)){seen.add(r.id);related.push({id:r.id,attempt:r.run_attempt,outcome:r.conclusion});}}
 const runFailed=run.status==='completed'&&dxFailure.has(run.conclusion);
 const state=findings.length||runFailed?'failure':run.status==='completed'&&run.conclusion==='cancelled'?'cancelled':'no-failure-observed';
 return {state,findings,signals,related,relatedBasis,failedJobs,failedSteps,logChecked,logObservedAt:logChecked?log.observedAt:null,logJobId:logChecked?logJob.id:null,truncated:!!truncated,invalidJobs:validJobs.length!==jobs.length};
}
