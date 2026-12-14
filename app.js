// Generated from frontend/manifest.json. Edit source files, then run node tools/build-frontend.mjs.
// DOM-free request fencing. A token is valid only for the current selection and lane.
function createEvidenceCoordinator() {
  let selection = null;
  const current = { detail: null, log: null };
  const sources = { overview: 'idle', detail: 'idle', log: 'idle' };
  const identityOf = run => run == null ? null : JSON.stringify([run.id, run.run_attempt || 1, run.head_sha ?? null]);
  const invalidate = (lane, status = 'idle') => {
    if (!Object.hasOwn(current, lane)) throw new Error('Unknown evidence lane');
    current[lane] = null;
    sources[lane] = status;
  };
  function choose(run) {
    const next = identityOf(run);
    if (selection === next) return false;
    selection = next;
    invalidate('detail');
    invalidate('log');
    return true;
  }
  function begin(lane) {
    if (!Object.hasOwn(current, lane)) throw new Error('Unknown evidence lane');
    const token = Object.freeze({ lane, selection });
    current[lane] = token;
    sources[lane] = 'loading';
    return token;
  }
  const isCurrent = token => !!token && token.selection === selection && current[token.lane] === token;
  function finish(token, status) {
    if (!isCurrent(token)) return false;
    sources[token.lane] = status;
    return true;
  }
  function overview(status) {
    sources.overview = status;
    if (status === 'unavailable') {
      invalidate('detail', 'stale');
      invalidate('log', 'unavailable');
    }
  }
  return Object.freeze({choose, begin, finish, isCurrent, invalidate, overview,
    snapshot: () => Object.freeze({selection, ...sources})});
}

// A single promise shared by all callers, cleared on success or failure.
function createSingleFlight(task) {
  let pending = null;
  return function run(allowed = true) {
    if (pending) return pending;
    if (!allowed) return Promise.resolve();
    // Schedule after assigning pending: synchronous callers and reentrant tasks share it.
    pending = Promise.resolve().then(task).finally(() => { pending = null; });
    return pending;
  };
}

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
function diagnoseAttempt({run,jobs,observedAt,truncated=false,stale=false,log=null,runs=[]}={}){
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

// Topological analysis of supported local verification checks, not GitHub job scheduling.
const piChecks = ['gates','routing','runner','archive'];
function analyzePipeline(nodes){
 const invalid=reason=>({valid:false,reason,layers:[],chains:[],depth:null,links:null,impact:[]});
 if(!Array.isArray(nodes)||!nodes.length||nodes.length>piChecks.length)return invalid('Select one to four supported checks.');
 if(nodes.some(n=>!n||!piChecks.includes(n.key)||!Array.isArray(n.after)||n.after.length>3||new Set(n.after).size!==n.after.length||n.after.some(k=>!piChecks.includes(k)||k===n.key)))return invalid('Invalid stage or prerequisite.');
 const keys=nodes.map(n=>n.key),set=new Set(keys);
 if(set.size!==keys.length||nodes.some(n=>n.after.some(k=>!set.has(k))))return invalid('Duplicate stage or missing prerequisite.');
 const layers=[],done=new Set();
 while(done.size<keys.length){const layer=nodes.filter(n=>!done.has(n.key)&&n.after.every(k=>done.has(k))).map(n=>n.key);if(!layer.length)return invalid('Dependency cycle detected. Remove a cyclic prerequisite.');layers.push(layer);layer.forEach(k=>done.add(k));}
 const paths=new Map();for(const key of layers.flat()){const deps=nodes.find(n=>n.key===key).after;const candidates=deps.length?deps.flatMap(k=>paths.get(k).map(p=>[...p,key])):[[key]];const max=Math.max(...candidates.map(p=>p.length));paths.set(key,candidates.filter(p=>p.length===max));}
 const chains=[...paths.values()].flat().filter(p=>p.length===layers.length);
 const impact=keys.map(key=>{const upstream=new Set(),downstream=new Set();function visit(k,seen,next){for(const n of next(k)){if(!seen.has(n)){seen.add(n);visit(n,seen,next);}}}visit(key,upstream,k=>nodes.find(n=>n.key===k).after);visit(key,downstream,k=>nodes.filter(n=>n.after.includes(k)).map(n=>n.key));return {key,upstream:keys.filter(k=>upstream.has(k)),downstream:keys.filter(k=>downstream.has(k))};});
 return {valid:true,reason:null,layers,chains,depth:layers.length,links:nodes.reduce((s,n)=>s+n.after.length,0),impact};
}
function comparePipelineEvidence(nodes,execution){
 const plan=analyzePipeline(nodes);if(!plan.valid||!execution)return null;
 const keys=['revision',...nodes.map(n=>n.key),'fence'];const raw=Array.isArray(execution.report?.rows)?execution.report.rows:[];const rows=new Map();let unexpected=0;
 for(const row of raw){if(!row||!keys.includes(row.key)){unexpected++;continue;}if(!rows.has(row.key))rows.set(row.key,[]);rows.get(row.key).push(row);}
 const accepted=new Set(['passed','failed','blocked','unavailable']);const stages=keys.map(key=>{const entries=rows.get(key)||[];const state=entries.length===0?'not observed':entries.length!==1||!accepted.has(entries[0].state)?'ambiguous':entries[0].state;return {key,state};});
 const stateOf=k=>stages.find(s=>s.key===k).state;const checks=nodes.map(n=>({key:n.key,state:stateOf(n.key),unmet:n.after.filter(k=>stateOf(k)!=='passed'),upstreamNotPassed:plan.impact.find(x=>x.key===n.key).upstream.filter(k=>stateOf(k)!=='passed')}));
 const target=execution.target,report=execution.report;const hasIdentity=Number.isSafeInteger(target?.id)&&target.id>0&&Number.isSafeInteger(target.attempt)&&target.attempt>0&&typeof target.sha==='string'&&/^[a-f0-9]{40}$/.test(target.sha)&&Number.isSafeInteger(report?.id)&&Number.isSafeInteger(report?.attempt)&&typeof report?.sha==='string';
 const identity=hasIdentity?(target.id===report.id&&target.attempt===report.attempt&&target.sha===report.sha?'matched':'mismatch'):'not verified';
 const inconsistencies=checks.filter(c=>c.state==='passed'&&(c.upstreamNotPassed.length||stateOf('revision')!=='passed')).map(c=>c.key);
 const counts=Object.fromEntries([...accepted,'not observed','ambiguous'].map(s=>[s,stages.filter(x=>x.state===s).length]));
 const complete=identity==='matched'&&!unexpected&&!inconsistencies.length&&counts.passed===keys.length&&report?.state==='checks_passed'&&execution.state==='checks_passed';
 return {stages,checks,counts,expected:keys.length,unexpected,identity,inconsistencies,complete};
}
function pipelineReadiness({nodes,run,stale,observedAt,archiveId,archives=[],busy=false,loading=false}={}){
 const reasons=[];const plan=analyzePipeline(nodes);if(!plan.valid)reasons.push('Select a valid saved definition.');if(stale||!Number.isFinite(Date.parse(observedAt)))reasons.push('Refresh workflow observations.');
 const target=Number.isSafeInteger(run?.id)&&run.id>0&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0&&typeof run.head_sha==='string'&&/^[a-f0-9]{40}$/.test(run.head_sha);
 if(!target)reasons.push('Select an exact observed run and attempt.');
 if(plan.valid&&nodes.some(n=>n.key==='archive')&&(!target||typeof archiveId!=='string'||!/^[a-f0-9]{64}$/.test(archiveId)||!Array.isArray(archives)||!archives.some(a=>a?.id===archiveId&&a.commit_sha===run.head_sha)))reasons.push('Select an imported archive matching the commit.');
 if(busy||loading)reasons.push('Wait for the current local request to finish.');
 return {ready:reasons.length===0,reasons};
}

// Read-only recovery interpretation. These are advisory preconditions, not authorization.
function recoveryRetryIdentity(run,repository){
 if(typeof repository!=='string'||repository!=='muhammadmobeenuk/RepX-AI'||!Number.isSafeInteger(run?.id)||run.id<=0||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<=0||!(/^[a-f0-9]{40}$/.test(run.head_sha||''))||run.head_branch!=='expert'||run.event!=='push'||run.status!=='completed'||!['failure','timed_out','cancelled','startup_failure'].includes(run.conclusion))return null;
 return JSON.stringify([repository,run.id,run.run_attempt,run.head_sha,run.conclusion]);
}
function recoveryLocalAssessment({ledger,kind,target,controls=false}={}){
 const validId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const st=ledger?.staging,validPointer=x=>x===null||validId(x);
 const known=ledger?.available===true&&Number.isSafeInteger(st?.generation)&&st.generation>=0&&validPointer(st.current_id)&&validPointer(st.previous_id)&&typeof ledger.active==='boolean'&&typeof ledger.interrupted==='boolean'&&Array.isArray(ledger.releases)&&Array.isArray(ledger.jobs)&&Array.isArray(ledger.events);
 const checks=[],add=(label,ok,detail)=>checks.push({label,state:ok===null?'unknown':ok?'pass':'blocked',detail});
 add('Local ledger',known,'Current snapshot and staging generation required.');
 add('Control session',controls===true,'Read-only mode cannot request local operations.');
 if(!known)return {state:'unavailable',checks,preview:null,incidents:[]};
 add('No active operation',!ledger.active,'Wait for an observed terminal outcome.');
 add('Interruption gate',kind==='recover'?ledger.interrupted:!ledger.interrupted,kind==='recover'?'Confirm old server has stopped outside Studio before marking interruption.':'An interrupted operation must be reviewed first.');
 const matches=ledger.releases.filter(r=>r?.id===target);
 const archive=matches.length===1&&validId(target)&&validId(matches[0].digest)&&/^[a-f0-9]{40}$/.test(matches[0].commit_sha||'');
 const targetOK=kind==='import'?/^[a-f0-9]{40}$/.test(target||''):kind==='recover'?true:['promote','rollback'].includes(kind)&&archive&&target!==st.current_id&&(kind!=='rollback'||target===st.previous_id);
 add('Exact target',targetOK,'Import requires an exact commit; pointer changes require a unique listed archive and the recorded target.');
 add('Independent verification',null,kind==='recover'?'Studio cannot establish that another process has stopped.':kind==='import'?'Manifest, checksum and provenance are not established by this preview.':'Stored bytes must be rehashed by the server before a pointer changes.');
 const preview=['promote','rollback'].includes(kind)&&targetOK&&!ledger.active&&!ledger.interrupted?{current:target,previous:st.current_id,generation:st.generation+1}:null;
 const incidents=ledger.jobs.filter(j=>j&&(['failed','interrupted'].includes(j.status)||(ledger.interrupted&&j.status==='running'))).map(j=>({id:String(j.id||''),kind:String(j.kind||'Unknown'),status:j.status==='running'?'interruption observed':j.status,detail:String(j.detail||''),events:ledger.events.filter(e=>e?.job_id===j.id).slice(-10)}));
 return {state:checks.some(c=>c.state==='blocked')?'blocked':'review',checks,preview,incidents};
}
function recoveryRetryAssessment({run,repository,controls,reviewedReruns,stale,observedAt}={}){
 const identity=recoveryRetryIdentity(run,repository);const fresh=!stale&&Number.isFinite(Date.parse(observedAt));
 return {identity,ready:!!identity&&fresh&&controls===true&&reviewedReruns===true,reason:!identity?'No eligible observed exact attempt.':!fresh?'Refresh current run evidence.':!controls||!reviewedReruns?'Reviewed retry mode is disabled.':'Candidate only: server must check exact workflow blob, idle reviewed runner, current attempt and action claim.'};
}
function recoveryReconcile(request,ledger){
 if(!request)return 'No request submitted in this browser session.';
 if(ledger?.available!==true)return 'Current ledger unavailable; request outcome not established.';
 if(request.kind==='recover')return ledger.interrupted===false&&ledger.active===false?'Recovery acknowledged and no interruption currently reported; verify files and old process independently.':'Recovery acknowledged; interruption or active operation remains reported.';
 const matches=Array.isArray(ledger.jobs)?ledger.jobs.filter(j=>j?.id===request.id):[];
 if(matches.length!==1)return 'Accepted operation is not uniquely present in the returned job sample; outcome not established.';
 const j=matches[0];if(j.kind!==request.kind||j.target!==request.target)return 'Returned operation identity conflicts with accepted request; inspect the ledger.';
 if(j.status!=='passed')return `Recorded operation status: ${String(j.status||'unknown')}. Do not infer completion.`;
 if(request.kind==='import')return 'Exact operation reports passed; independently inspect imported archive and provenance.';
 const st=ledger.staging;if(st?.generation===request.generation+1&&st.current_id===request.target&&st.previous_id===request.previous)return 'Recorded pass and expected current staging pointers agree; this is not service health or deployment evidence.';
 return 'Recorded pass, but current staging pointers differ from the request preview. Inspect subsequent operations; do not infer current staging consistency.';
}

// Bounded observational statistics. No external calls, inferred missing values, or control decisions.
const aiMedian=values=>{const v=[...values].sort((a,b)=>a-b);return v.length?(v[Math.floor((v.length-1)/2)]+v[Math.ceil((v.length-1)/2)])/2:null;};
const aiTime=v=>typeof v==='string'&&v.trim()?Date.parse(v):NaN;
const aiOutcomes=new Set(['success','failure','timed_out','startup_failure','cancelled','skipped','neutral','action_required','stale']);
const aiFailures=new Set(['failure','timed_out','startup_failure']);
const aiDuration=r=>{const start=aiTime(r.run_started_at),end=aiTime(r.updated_at);return Number.isFinite(start)&&Number.isFinite(end)&&end>=start?(end-start)/1000:null;};
function analyticsComparisons(rows, observedAt){
 const anchor=aiTime(observedAt),groups=new Map(),identities=new Map(),conflicts=new Set();
 if(!Number.isFinite(anchor))return {groups:[],excluded:0,conflicts:0};
 for(const r of Array.isArray(rows)?rows:[]){if(!r||!Number.isSafeInteger(r.id)||r.id<=0||!Number.isSafeInteger(r.run_attempt)||(r.run_attempt)<=0)continue;const key=`${r.id}:${r.run_attempt}`,sig=JSON.stringify([r.workflow_id,r.name,r.head_branch,r.head_sha,r.status,r.conclusion,r.updated_at,r.run_started_at]);if(identities.has(key)&&identities.get(key).sig!==sig)conflicts.add(key);else identities.set(key,{sig,r});}
 const latest=new Map();for(const [key,{r}] of identities){const old=latest.get(r.id);if(!old||(r.run_attempt)>(old.r.run_attempt))latest.set(r.id,{key,r});}
 let excluded=0;for(const {key,r} of latest.values()){
  const t=aiTime(r.updated_at),name=typeof r.name==='string'&&r.name.trim()?r.name:null,branch=typeof r.head_branch==='string'&&r.head_branch.trim()?r.head_branch:null,id=Number.isSafeInteger(r.workflow_id)&&r.workflow_id>0?r.workflow_id:null;
  if(conflicts.has(key)||r.status!=='completed'||!aiOutcomes.has(r.conclusion)||!Number.isFinite(t)||t>anchor||!branch||(!id&&!name)){excluded++;continue;}
  const k=JSON.stringify([id===null?'label':'id',id??name,branch]);if(!groups.has(k))groups.set(k,{name:name??`Workflow ${id}`,id,branch,rows:[]});groups.get(k).rows.push({...r,t});
 }
 const results=[...groups.values()].map(g=>{
  const sorted=g.rows.sort((a,b)=>a.t-b.t||a.id-b.id),n=Math.floor(sorted.length/2),earlier=sorted.slice(sorted.length-2*n,sorted.length-n),recent=sorted.slice(-n),stats=rr=>{const timed=rr.filter(r=>r.conclusion==='success').map(aiDuration).filter(Number.isFinite);return {n:rr.length,success:rr.filter(r=>r.conclusion==='success').length,failed:rr.filter(r=>aiFailures.has(r.conclusion)).length,other:rr.filter(r=>r.conclusion!=='success'&&!aiFailures.has(r.conclusion)).length,timed:timed.length,median:aiMedian(timed),first:rr[0]?.updated_at??null,last:rr.at(-1)?.updated_at??null};};
  const a=stats(earlier),b=stats(n?recent:[]),comparable=n>=4&&earlier.at(-1).t<recent[0].t,delta=comparable?100*(b.success-a.success)/n:null,durationDelta=comparable&&a.timed>=3&&b.timed>=3&&a.median>0?100*(b.median-a.median)/a.median:null;
  const candidate=sorted.at(-1),prior=sorted.slice(0,-1).filter(r=>r.conclusion==='success'&&r.t<candidate.t).map(aiDuration).filter(Number.isFinite),m=aiMedian(prior),mad=m===null?null:aiMedian(prior.map(x=>Math.abs(x-m))),actual=candidate.conclusion==='success'?aiDuration(candidate):null;
  const anomaly=prior.length>=6&&mad>0&&actual!==null?{runId:candidate.id,attempt:candidate.run_attempt,n:prior.length,actual,median:m,score:(actual-m)/(1.4826*mad),slow:(actual-m)/(1.4826*mad)>3.5&&actual>=m*1.2}:null;
  return {name:g.name,id:g.id,branch:g.branch,total:sorted.length,earlier:a,recent:b,comparable,delta,durationDelta,anomaly};
 }).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)||a.branch.localeCompare(b.branch));
 return {groups:results,excluded,conflicts:conflicts.size};
}
function analyticsResourceTrend(points,key,observedAt){
 const threshold=85,anchor=aiTime(observedAt),unavailable=(reason,n=0,span=0)=>({state:'unavailable',reason,n,span,threshold});
 if(!['cpu','memory','vmCpu'].includes(key)||!Number.isFinite(anchor))return unavailable('Observation unavailable.');
 const rows=(Array.isArray(points)?points:[]).slice(-60);if(!rows.length)return unavailable('No measured samples.');
 const map=new Map();for(const p of rows){const t=aiTime(p?.at),v=p?.[key];if(!Number.isFinite(t)||t>anchor)return unavailable('Invalid or future sample timestamp.');if(map.has(t)&&!Object.is(map.get(t),v))return unavailable('Conflicting duplicate timestamps.');map.set(t,v);}
 const ordered=[...map].sort((a,b)=>a[0]-b[0]),valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100;
 const latest=ordered.at(-1);if(anchor-latest[0]>45000||!valid(latest[1]))return unavailable('Latest sample is missing or too old.');
 // Use only the continuous valid tail; never bridge unavailable observations or collector gaps.
 const tail=[latest];for(let i=ordered.length-2;i>=0;i--){const p=ordered[i];if(!valid(p[1])||tail[0][0]-p[0]>45000)break;tail.unshift(p);}
 const n=tail.length,span=(latest[0]-tail[0][0])/60000,current=latest[1];if(n<8||span<2)return {...unavailable(current>=threshold?'Latest measurement at or above advisory threshold; insufficient trend evidence.':'Need at least 8 continuous samples spanning 2 minutes.',n,span),current,at:new Date(latest[0]).toISOString()};
 const xs=tail.map(p=>(p[0]-latest[0])/60000),ys=tail.map(p=>p[1]),mx=xs.reduce((a,b)=>a+b,0)/n,my=ys.reduce((a,b)=>a+b,0)/n,sxx=xs.reduce((a,x)=>a+(x-mx)**2,0),syy=ys.reduce((a,y)=>a+(y-my)**2,0),sxy=xs.reduce((a,x,i)=>a+(x-mx)*(ys[i]-my),0),slope=sxy/sxx,intercept=my-slope*mx,sse=ys.reduce((a,y,i)=>a+(y-intercept-slope*xs[i])**2,0),r2=syy===0?null:Math.max(0,Math.min(1,1-sse/syy)),rmse=Math.sqrt(sse/n),horizon=Math.min(5,span),projection=current+slope*horizon;
 const base={n,span,current,slope,r2,rmse,horizon,threshold,at:new Date(latest[0]).toISOString()};
 if(current>=threshold)return {...base,state:'above',reason:'Latest measured value is at or above the advisory threshold.'};
 if(r2===null||r2<.6||Math.abs(slope)<.1||Math.abs(current-intercept)>Math.max(2,2*rmse)||projection<0||projection>100)return {...base,state:'weak',reason:'No defensible short-horizon projection from this sample.'};
 const crossing=slope>0?(threshold-current)/slope:null;
 return {...base,state:'scenario',projection,crossing:crossing!==null&&crossing<=horizon?crossing:null,reason:'Conditional linear continuation; not a probability or capacity guarantee.'};
}

// Injectable timing primitives; neither changes evidence freshness nor authorizes operations.
function createForegroundTimer({run,interval,isHidden,subscribe,setTimer,clearTimer}){
 let handle=null,disposed=false;
 const cancel=()=>{if(handle!==null){clearTimer(handle);handle=null;}};
 const schedule=()=>{if(!disposed&&!isHidden()&&handle===null)handle=setTimer(()=>{handle=null;if(disposed||isHidden())return;try{run();}finally{schedule();}},interval);};
 const visibility=()=>{cancel();if(disposed||isHidden())return;try{run();}finally{schedule();}};
 const unsubscribe=subscribe(visibility);schedule();
 return ()=>{disposed=true;cancel();unsubscribe();};
}
function createFrameBatch({render,request,cancel}){
 let handle=null;
 const flush=()=>{if(handle===null)return;cancel(handle);handle=null;render();};
 return {schedule(){if(handle!==null)return;handle=request(()=>{handle=null;render();});},flush,dispose(){if(handle!==null)cancel(handle);handle=null;}};
}

// SOURCE: frontend/01-shell-and-live-core.js

const icons={workflow:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M6.5 10v4a3.5 3.5 0 0 0 3.5 3.5h4M10 6.5h4a3.5 3.5 0 0 1 3.5 3.5v4"/>',grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',history:'<path d="M3 12a9 9 0 1 1 2.5 6.3M3 4v8h8M12 7v5l3 2"/>',server:'<rect x="3" y="3" width="18" height="8" rx="2"/><rect x="3" y="13" width="18" height="8" rx="2"/><path d="M7 7h.1M7 17h.1M11 7h6M11 17h6"/>',external:'<path d="M13 5h6v6M19 5l-9 9M19 14v5H5V5h5"/>',git:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10M18 8c0 5-12 5-12 9"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 9h18c0-1-3-2-3-9M10 21h4"/>',refresh:'<path d="M20 7a9 9 0 0 0-15-2L3 8m0-5v5h5m-4 9a9 9 0 0 0 15 2l2-3m0 5v-5h-5"/>',activity:'<path d="M2 12h5l3-8 4 16 3-8h5"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',checkcircle:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',shield:'<path d="m12 3 8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',fail:'<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',pending:'<circle cx="12" cy="12" r="9" stroke-dasharray="3 4"/>',skip:'<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>'};Object.assign(icons,{search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',chart:'<path d="M3 3v18h18M8 16v-5m5 5V7m5 9V4"/>',terminal:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>',layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',chevron:'<path d="m9 18 6-6-6-6"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',github:'<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 6v-3.9a3.4 3.4 0 0 0-.9-2.6c3-.3 6.2-1.5 6.2-6.8a5.3 5.3 0 0 0-1.4-3.7 4.9 4.9 0 0 0-.1-3.7S17.7 1 15 2.7a13.4 13.4 0 0 0-6 0C6.3 1 5.2 1.3 5.2 1.3a4.9 4.9 0 0 0-.1 3.7 5.3 5.3 0 0 0-1.4 3.7c0 5.3 3.2 6.5 6.2 6.8A3.4 3.4 0 0 0 9 18.1V22"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>'});Object.assign(icons,{cpu:'<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3"/>',memory:'<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 10v4m5-4v4m5-4v4M6 17v3m4-3v3m4-3v3m4-3v3"/>',disk:'<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="12" cy="11" r="4"/><path d="M16 17h2M12 11l3-3"/>'});Object.assign(icons,{play:'<path d="m8 5 12 7-12 7Z"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>'});const ico=(n,cls='')=>`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${icons[n]||icons.pending}</svg>`;document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=ico(e.dataset.icon));const $=id=>document.getElementById(id);const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const activeRepository=document.documentElement.dataset.repository||'muhammadmobeenuk/RepX-AI';const repo='https://github.com/'+activeRepository;const primaryScope=activeRepository==='muhammadmobeenuk/RepX-AI';const restrictedViews=new Set(['infrastructure','security','orchestration','assurance','designer','delivery','deployment']);let currentView='overview',runs=[],runners=null,selected=null,jobs=[],busy=false,stale=false,lastSeen=new Map(),notified=false,detailError='',detailObservedAt=null,detailTruncated=false,selectedAttempt=null,lastOverviewAt=null,runnerObservedAt=null,failedPolls=0,nextPollAt=0;const code=r=>r.status==='completed'?(r.conclusion||'unknown'):r.status;
const validAttempt=r=>Number.isSafeInteger(r?.run_attempt)&&r.run_attempt>0?r.run_attempt:null;
const attemptLabel=r=>{const a=validAttempt(r);return a!==null?`attempt ${a}`:'attempt unknown';};
async function safeJson(r){if(typeof r?.text==='function'){const text=await r.text();if(!text.trim())return {};try{return JSON.parse(text);}catch{return {error:r.statusText||`HTTP ${r.status}`};}}if(typeof r?.json==='function'){try{return (await r.json())??{};}catch{return {error:r?.statusText||`HTTP ${r?.status||0}`};}}return {};}
let activeActionDialog=null;
function openActionDialog({title='Confirm action',message='',expectedPhrase='',extraLabel='',extraPlaceholder='',confirmLabel='Confirm',danger=false,infoOnly=false}={}){
 const dlg=$('confirmDialog');if(!dlg||dlg.open)return Promise.resolve(null);
 if(activeActionDialog)activeActionDialog(null);
 const opener=document.activeElement;
 set('confirmTitle',title);set('confirmMessage',message);
 const wrap=$('confirmPhraseWrap'),inp=$('confirmInput'),exWrap=$('confirmExtraWrap'),exInp=$('confirmExtraInput'),err=$('confirmError'),ok=$('confirmOk'),cancel=$('confirmCancel'),closeX=$('confirmCancelX');
 wrap.hidden=!expectedPhrase||infoOnly;inp.value='';err.hidden=true;err.textContent='';
 if(exWrap&&exInp){exWrap.hidden=!extraLabel||infoOnly;exInp.value='';if(extraLabel){set('confirmExtraLabel',extraLabel);exInp.placeholder=extraPlaceholder||'';}}
 if(expectedPhrase)set('confirmPhraseHint',`Type exact confirmation: ${expectedPhrase}`);
 ok.textContent=infoOnly?'OK':confirmLabel;ok.classList.toggle('v15-btn-danger',!!danger);ok.classList.toggle('primary',!danger);
 cancel.hidden=!!infoOnly;
 return new Promise(resolve=>{
  const done=val=>{cleanup();activeActionDialog=null;if(dlg.open)dlg.close();opener?.focus?.({preventScroll:true});resolve(val);};
  activeActionDialog=done;
  const onOk=()=>{if(infoOnly)return done(true);if(extraLabel&&exInp&&!exInp.value.trim()){err.textContent=`${extraLabel} is required.`;err.hidden=false;exInp.focus();return;}if(expectedPhrase&&inp.value!==expectedPhrase){err.textContent=`Input must exactly match "${expectedPhrase}".`;err.hidden=false;inp.focus();return;}if(extraLabel&&exInp)return done({confirm:expectedPhrase?inp.value:true,extra:exInp.value.trim()});done(expectedPhrase?inp.value:true);};
  const onCancel=()=>done(null);
  const onKey=e=>{if(e.key==='Enter'&&(document.activeElement===inp||document.activeElement===exInp)){e.preventDefault();onOk();}};
  const cleanup=()=>{ok.removeEventListener('click',onOk);cancel.removeEventListener('click',onCancel);closeX.removeEventListener('click',onCancel);dlg.removeEventListener('cancel',onCancel);inp.removeEventListener('keydown',onKey);exInp?.removeEventListener('keydown',onKey);};
  ok.addEventListener('click',onOk);cancel.addEventListener('click',onCancel);closeX.addEventListener('click',onCancel);dlg.addEventListener('cancel',e=>{e.preventDefault();onCancel();});inp.addEventListener('keydown',onKey);exInp?.addEventListener('keydown',onKey);
  dlg.showModal();(extraLabel&&exInp&&!infoOnly?exInp:expectedPhrase&&!infoOnly?inp:ok).focus();
 });
}const queuedCodes=['queued','waiting','requested','pending'];const statusMap={success:['green','checkcircle','Passed'],failure:['red','fail','Failed'],in_progress:['blue','refresh','Running'],queued:['amber','clock','Queued'],waiting:['amber','clock','Waiting'],requested:['amber','clock','Requested'],pending:['amber','clock','Pending'],cancelled:['muted','skip','Cancelled'],skipped:['muted','skip','Skipped'],timed_out:['red','fail','Timed out'],action_required:['amber','clock','Action required'],neutral:['muted','skip','Neutral']};const sm=s=>Object.hasOwn(statusMap,s)?statusMap[s]:['muted','pending',String(s||'Unknown').replaceAll('_',' ')];const badge=s=>{const [c,i,t]=sm(s);return `<span class="status ${c}">${ico(i,s==='in_progress'?'spin':'')}${esc(t)}</span>`};const d=(a,b)=>{if(!a)return null;const start=Date.parse(a),end=b?Date.parse(b):Date.now();return Number.isFinite(start)&&Number.isFinite(end)&&end>=start?(end-start)/1000:null;};function fmt(s){if(s===null||!Number.isFinite(s))return '—';s=Math.floor(s);return s>=3600?`${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m`:`${Math.floor(s/60)}m ${String(s%60).padStart(2,'0')}s`;}const duration=r=>queuedCodes.includes(code(r))||r.status==='completed'&&!r.updated_at?null:d(r.run_started_at,r.status==='completed'?r.updated_at:(stale?lastOverviewAt:null));const date=t=>t&&Number.isFinite(Date.parse(t))?new Date(t).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';function set(id,v){const el=$(id),text=String(v??'');if(el.textContent!==text)el.textContent=text;}function summary(){
 const unknown=!lastOverviewAt;const completed=runs.filter(r=>r.status==='completed'),good=completed.filter(r=>r.conclusion==='success'),bad=completed.filter(r=>['failure','timed_out','startup_failure'].includes(r.conclusion)),running=runs.filter(r=>code(r)==='in_progress'),queued=runs.filter(r=>queuedCodes.includes(code(r))),pct=completed.length?Math.round(good.length/completed.length*100):0;
 set('running',unknown?'—':running.length);set('queued',unknown?'—':queued.length);set('rate',completed.length?pct+'%':'—');set('rateNote',unknown?'Awaiting live data':`${good.length} of ${completed.length} completed`);set('passed',unknown?'—':`${good.length}/${completed.length}`);set('failed',unknown?'—':bad.length);set('rateArc',completed.length?pct+'%':'—');$('donut').style.setProperty('--p',pct+'%');set('otherCount',unknown?'—':completed.length-good.length-bad.length);set('runCount',unknown?'—':runs.length);set('navCount',unknown?'—':running.length+queued.length);set('activeCount',unknown?'Awaiting live data':`${running.length} running · ${queued.length} queued`);
 const ds=completed.map(duration).filter(x=>x!==null&&Number.isFinite(x));set('latest',ds.length?fmt(ds.reduce((a,b)=>a+b,0)/ds.length):'—');set('latestNote',unknown?'Awaiting live data':`Mean of ${ds.length} completed runs`);
 const rs=primaryScope?runners?.find(r=>r.name==='repx-ci-vm'):runners?.[0];set('sideRunner',rs?rs.name:'Runner unavailable');set('sideDetail',rs?`${rs.status==='online'?(rs.busy?'Busy · executing':'Online · idle'):rs.status} · ${rs.os||'Unknown OS'}`:'Status not available');$('runnerDot').className='dot '+(rs?.status==='online'?'green':'muted');
 $('runnerList').innerHTML=runners===null?'<div class="empty">Runner status unavailable. Check repository permissions.</div>':runners.length?runners.map(r=>`<div class="runnerrow"><div class="runnericon">${ico('server')}</div><div class="runnertext"><b>${esc(r.name)}</b><div class="small">${esc(r.os||'Unknown OS')} · ${r.labels?.includes('self-hosted')?'Self-hosted':'Runner'}</div></div><span class="status ${r.status==='online'?(r.busy?'blue':'green'):'muted'}"><span class="dot"></span>${r.status==='online'?(r.busy?'Busy':'Online'):r.status==='offline'?'Offline':'Unknown'}</span></div><div class="runnerlabels">${(r.labels||[]).map(l=>`<span class="chip">${esc(l)}</span>`).join('')}</div>`).join(''):'<div class="empty">No registered runners returned.</div>';
 const chartRuns=runs.filter(r=>Number.isFinite(duration(r))).slice(0,Number($('chartRange').value)).reverse(),max=Math.max(60,...chartRuns.map(duration)),ceil=Math.ceil(max/60)*60;
 const focusedChart=document.activeElement?.closest('#chart [data-run]')?.dataset.run;$('chart').innerHTML=chartRuns.length?chartRuns.map((r,i)=>`<button class="barwrap" type="button" data-run="${Number(r.id)}" title="${esc(r.display_title||r.name)} · ${fmt(duration(r))}" aria-label="Inspect run ${Number(r.id)}, ${fmt(duration(r))}"><span class="bar ${sm(code(r))[0]}" style="height:${Math.max(2,duration(r)/ceil*100)}%"></span></button>`).join(''):'<div class="empty">No duration data yet</div>';
 $('chart').querySelectorAll('[data-run]').forEach(b=>b.onclick=()=>{selectRun(Number(b.dataset.run),true);changeView('pipeline')});if(focusedChart&&/^\d+$/.test(focusedChart))$('chart').querySelector(`[data-run="${focusedChart}"]`)?.focus({preventScroll:true});set('axisMax',Math.round(ceil/60)+'m');set('axisMid',(ceil/120).toFixed(ceil%120?1:0)+'m');set('chartMax',`${chartRuns.length} observed runs`);uxRenderMission();anRender();rfRender();
}
function table(){if(currentView==='history'){rhRender();updatePicker();return;}const focused=document.activeElement?.closest('tr[data-id]');const focusedId=focused?.dataset.id;const focusType=document.activeElement?.matches('a')?'a':'.rowButton';const q=$('search').value.trim().toLowerCase(),f=$('filter').value;let data=runs.filter(r=>`${r.display_title} ${r.head_branch} ${r.head_sha} ${r.id} ${r.pull_requests?.map(p=>p.number).join(' ')}`.toLowerCase().includes(q)).filter(r=>f==='all'||(f==='queued'?queuedCodes.includes(code(r)):f==='failure'?['failure','timed_out','startup_failure'].includes(code(r)):f==='other'?!['success','failure','timed_out','startup_failure','in_progress',...queuedCodes].includes(code(r)):code(r)===f));if($('sort').value==='duration')data.sort((a,b)=>(duration(b)??-1)-(duration(a)??-1));else if($('sort').value==='oldest')data.reverse();set('visibleCount',lastOverviewAt?`${data.length} of ${runs.length} runs`:'Awaiting live data');updatePicker();const visible=currentView==='overview'&&!q&&f==='all'?[...data].sort((a,b)=>(a.status==='in_progress'?0:['queued','waiting','pending','requested'].includes(a.status)?1:2)-(b.status==='in_progress'?0:['queued','waiting','pending','requested'].includes(b.status)?1:2)).slice(0,6):data;$('rows').innerHTML=visible.map(r=>`<tr data-id="${Number(r.id)}" class="${selected===r.id?'selected':''}"><td><div class="workflowcell"><span class="workflowicon ${sm(code(r))[0]}">${ico('workflow')}</span><div><button type="button" class="rowButton" aria-label="Inspect run ${Number(r.id)}"><span class="title">${esc(r.display_title||r.name)}</span></button><span class="small">#${Number(r.id)} · ${attemptLabel(r)} · ${esc(r.event)}${r.pull_requests?.[0]?' · PR #'+Number(r.pull_requests[0].number):''}</span></div></div></td><td><span class="branch">${ico('git')} ${esc(r.head_branch)}</span><div class="small mono">${esc(r.head_sha?.slice(0,8))}</div></td><td>${badge(code(r))}</td><td class="mono">${fmt(duration(r))}</td><td>${esc(date(r.updated_at))}</td><td><a class="iconbtn" href="${repo+'/actions/runs/'+Number(r.id)}" target="_blank" rel="noopener noreferrer" aria-label="Open run logs in GitHub">${ico('external')}</a></td></tr>`).join('')||'<tr><td colspan="6" class="empty">No matching runs.</td></tr>';set('shownCount',lastOverviewAt?`Showing ${visible.length} of ${data.length}`:'Awaiting data');if(focusedId&&/^\d+$/.test(focusedId))$('rows').querySelector(`tr[data-id="${focusedId}"] ${focusType}`)?.focus({preventScroll:true});document.querySelectorAll('tr[data-id]').forEach(e=>{const choose=()=>{selectRun(Number(e.dataset.id),true);if(currentView==='history')changeView('pipeline');else if(currentView==='overview')changeView('pipeline');else if(innerWidth<900)$('pipeline').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});};e.onclick=ev=>{if(!ev.target.closest('a'))choose()};});}
function updatePicker(){const el=$('runPicker');if(document.activeElement===el&&el.options.length&&runs.some(r=>String(r.id)===el.value))return;el.innerHTML=runs.length?runs.map(r=>`<option value="${Number(r.id)}">${esc(sm(code(r))[2])} · #${Number(r.id)} · ${esc(r.display_title||r.name)}</option>`).join(''):'<option value="">No runs available</option>';el.disabled=!runs.length;el.value=selected===null?'':String(selected);set('pickerNote',runs.length?'Latest '+runs.length+' observed runs · select a run to pin it.':'Awaiting GitHub data.');}
function detail(error=detailError){uxRenderMission();renderDiagnostics(error);renderSecurity();renderTimeline();renderLiveWorkspace();rfRenderJobs();const r=runs.find(x=>x.id===selected);if(!r){syncControls();set('inspectorMode','Select a run');$('detail').innerHTML='<div class="empty">No run selected. Workflow details will appear here.</div>';return;}const steps=jobs.flatMap(j=>(j.steps||[]).map(s=>({...s,job:j.name}))),done=steps.filter(s=>s.status==='completed'),good=done.filter(s=>s.conclusion==='success').length,failed=done.filter(s=>['failure','timed_out','startup_failure'].includes(s.conclusion)).length,other=done.length-good-failed,active=steps.find(s=>code(s)==='in_progress');set('inspectorMode',r.status==='in_progress'?'Executing now':r.status==='completed'?'Run details':'Awaiting runner');const pct=steps.length?Math.round(done.length/steps.length*100):0;const expanded=$('stepList')?.open??true;const scroll=$('detail').querySelector('.stepList')?.scrollTop??0;$('detail').innerHTML=`<div class="runheading"><div class="runlogo ${sm(code(r))[0]}">${ico('workflow')}</div><div class="runheadingtext"><div class="eyebrow">WORKFLOW #${Number(r.id)} · ${esc(attemptLabel(r).toUpperCase())}</div><div class="runTitle">${esc(r.display_title||r.name)}</div></div>${badge(code(r))}</div><div class="runmeta"><span class="chip">${ico('git')} ${esc(r.head_branch)}</span><span class="chip mono">${esc(r.head_sha?.slice(0,8))}</span><span class="chip">${ico('clock')} ${fmt(duration(r))}</span><span class="chip">${ico('server')} ${esc(jobs[0]?.runner_name||'Runner unassigned')}</span></div><div class="execution"><div class="progresshead"><div><div class="eyebrow">REPORTED STEP PROGRESS</div><strong>${steps.length?`${done.length} / ${steps.length} steps · ${steps.length-done.length} remaining`:'Awaiting job data'}</strong></div><b class="percentage">${steps.length?pct+'%':'—'}</b></div><div class="track" role="progressbar" aria-label="Reported step completion" aria-valuemin="0" aria-valuemax="100" ${steps.length?`aria-valuenow="${pct}"`:''}><span class="done" style="width:${steps.length?good/steps.length*100:0}%"></span><span class="fail" style="width:${steps.length?failed/steps.length*100:0}%"></span><span style="background:#69778e;width:${steps.length?other/steps.length*100:0}%"></span></div><div class="segments" aria-label="Step states">${steps.map(s=>`<span class="segment ${sm(code(s))[0]} ${code(s)==='in_progress'?'pulsing':''}" title="${esc(s.name)} · ${esc(sm(code(s))[2])}"></span>`).join('')}</div><div class="currentstep">${ico(active?'activity':'info')}<span>${error?esc(error):stale?'Disconnected · last observed job data':active?'Current step · '+esc(active.name):'Step completion is not a time estimate.'}</span></div></div><div class="stepstats"><div><span class="dot green"></span><b>${good}</b> Passed</div><div><span class="dot red"></span><b>${failed}</b> Failed</div><div><span class="dot muted"></span><b>${other}</b> Other completed</div></div><details id="stepList" ${expanded?'open':''}><summary>Pipeline steps <span>${steps.length} reported ${ico('chevron')}</span></summary><div class="stepList">${jobs.map(j=>`<div class="jobtitle">${esc(j.name)} ${badge(code(j))}</div>${(j.steps||[]).map(s=>{const [c,i]=sm(code(s));return `<div class="step ${code(s)==='in_progress'?'active':''}"><span class="${c}">${ico(i,code(s)==='in_progress'?'spin':'')}</span><span class="stepname">${esc(s.name)}<small>${esc(sm(code(s))[2])}</small></span><span class="elapsed mono">${fmt(s.started_at&&(s.status!=='completed'||s.completed_at)?d(s.started_at,s.status==='completed'?s.completed_at:(stale||detailError?detailObservedAt:null)):null)}</span></div>`}).join('')}`).join('')||'<div class="empty">No job steps available yet.</div>'}</div></details><div class="runfooter"><span class="small">${detailObservedAt?'Jobs observed '+esc(date(detailObservedAt)):'Awaiting GitHub response'}${detailTruncated?' · partial job list':''}</span><a class="btn" href="${repo+'/actions/runs/'+Number(r.id)}" target="_blank" rel="noopener noreferrer">${ico('terminal')} Open GitHub logs ${ico('external')}</a></div>`;const list=$('detail').querySelector('.stepList');if(list)list.scrollTop=scroll;syncControls();}
async function get(path,force=false){const headers={'X-RepX-Monitor':'1'};if(force)headers['X-RepX-Refresh']='1';const r=await fetch(path,{cache:'no-store',headers,signal:AbortSignal.timeout(45000)}),v=await safeJson(r);if(!r.ok)throw Error(v.error||'Request failed');return v;}
async function selectRun(id,manual=false){if(manual)$('followActive').checked=false;const run=runs.find(r=>r.id===id);if(!run)return;const attempt=validAttempt(run);if(evidenceState.choose(run)){resetLog();set('logOutput','No log loaded.');set('logNote','Logs fetched only on demand.');jobs=[];detailError='';detailObservedAt=null;detailTruncated=false;selected=id;selectedAttempt=attempt;table();detail();}if(stale||attempt===null)return;const n=evidenceState.begin('detail');try{const result=await get(`/api/runs/${id}/jobs`);if(evidenceState.isCurrent(n)&&selected===id&&selectedAttempt===attempt){if(result.attempt!==attempt||!Array.isArray(result.jobs)||!Number.isFinite(Date.parse(result.observedAt)))throw Error('Invalid job evidence');jobs=result.jobs;detailObservedAt=result.observedAt;detailTruncated=!!result.truncated;detailError='';evidenceState.finish(n,'observed');if($('logJob').value&&!jobs.some(j=>String(j.id)===$('logJob').value&&j.status==='completed')){evidenceState.invalidate('log');resetLog();set('logOutput','Log cleared: job no longer observed.');set('logNote','Select a currently observed completed job.');}detail();}}catch(e){if(evidenceState.isCurrent(n)){evidenceState.finish(n,'unavailable');evidenceState.invalidate('log','unavailable');resetLog();set('logOutput','Log cleared: fresh job evidence unavailable.');set('logNote','Refresh the selected attempt before loading logs.');detailError='Step data unavailable; displayed data may be stale.';detail();}}}
let pendingManualRefresh=false;const evidenceState=createEvidenceCoordinator();const runOverview=createSingleFlight(refreshOverview);function update(manual=false){if(manual)pendingManualRefresh=true;return runOverview(manual||Date.now()>=nextPollAt);}
async function refreshOverview(){const manual=pendingManualRefresh;pendingManualRefresh=false;const wasStale=stale;evidenceState.overview('loading');busy=true;$('refresh').disabled=true;try{const data=await get('/api/overview',manual);if(!Array.isArray(data.runs)||!(data.runners===null||Array.isArray(data.runners))||!Number.isFinite(Date.parse(data.observedAt)))throw Error("Invalid overview evidence");runs=data.runs;runners=data.runners;runnerObservedAt=data.runnersObservedAt||null;stale=false;failedPolls=0;nextPollAt=0;lastOverviewAt=data.observedAt;evidenceState.overview('observed');if(wasStale||!session){void sessionInit().then(syncControls);if(primaryScope&&typeof v15LoadState==='function')void v15LoadState(v15SelectedTaskId);}{$('mode').className='tag green';set('mode','LIVE CONNECTION');$('banner').hidden=true;set('sync','Runs observed: '+new Date(lastOverviewAt).toLocaleTimeString()+(data.excludedAmbiguousRuns>0?' · '+data.excludedAmbiguousRuns+' ambiguous rows excluded':''));set('runnerSync',data.runnersObservedAt?'Observed '+new Date(data.runnersObservedAt).toLocaleTimeString():'Unavailable');if(notified&&'Notification'in window&&Notification.permission==='granted')for(const r of runs){const att=validAttempt(r);if(att===null)continue;const k=r.id+':'+att;if(r.status==='completed'&&lastSeen.has(k)&&lastSeen.get(k)!=='completed'){try{new Notification('RepX CI · '+sm(code(r))[2],{body:r.display_title||r.name});}catch{}}}lastSeen=new Map(runs.filter(r=>validAttempt(r)!==null).map(r=>[r.id+':'+validAttempt(r),r.status]));}summary();rhPopulateCompare?.();if(opsData)renderOps();if(!runs.some(r=>r.id===selected)){evidenceState.choose(null);resetLog();set('logOutput','No log loaded.');set('logNote','Logs fetched only on demand.');selected=null;selectedAttempt=null;jobs=[];detailError='';detailObservedAt=null;detailTruncated=false;}table();const active=runs.find(r=>r.status==='in_progress');const target=($('followActive').checked?active?.id:null)??selected??active?.id??runs[0]?.id??null;if(target!==null)await selectRun(target);else{jobs=[];detail();}}catch(e){stale=true;evidenceState.overview('unavailable');if(selected!==null)detailError='Connection unavailable; job evidence must be refreshed.';resetLog();set('logOutput','Log cleared: connection unavailable.');set('logNote','Refresh before loading logs.');failedPolls++;nextPollAt=Date.now()+Math.min(120000,20000*2**Math.min(failedPolls-1,3));$('mode').className='tag red';set('mode','DISCONNECTED');$('banner').hidden=false;$('banner').textContent=e.message+' · Previous data, if shown, is stale.';set('sync',lastOverviewAt?'Last observed: '+new Date(lastOverviewAt).toLocaleTimeString()+' · stale':'No successful sync');set('runnerSync','Stale or unavailable');summary();if(opsData)renderOps();table();detail();}finally{busy=false;$('refresh').disabled=false;}}
$('search').oninput=table;$('filter').onchange=table;$('refresh').onclick=()=>update(true);$('runPicker').onchange=e=>selectRun(Number(e.target.value),true);$('followActive').onchange=()=>{if($('followActive').checked){const active=runs.find(r=>r.status==='in_progress');if(active)selectRun(active.id);}};$('notify').onclick=async()=>{if(!('Notification'in window)){await openActionDialog({title:'Notifications unavailable',message:'This browser environment does not expose the Notifications API.',infoOnly:true});return;}if(notified){notified=false;$('notify').innerHTML=ico('bell')+'<span class="buttontext"> Alerts</span>';$('notify').setAttribute('aria-pressed','false');return;}try{const p=await Notification.requestPermission();notified=p==='granted';$('notify').innerHTML=ico('bell')+`<span class="buttontext">${notified?' Alerts on':' Alerts blocked'}</span>`;$('notify').setAttribute('aria-pressed',String(notified));}catch{await openActionDialog({title:'Notifications unavailable',message:'Unable to enable browser completion alerts.',infoOnly:true});}};function changeView(view){if(!primaryScope&&restrictedViews.has(view))return;currentView=view;if(typeof uxSaveLastView==='function')uxSaveLastView(view);const title={overview:'Mission Control',pipeline:'Live pipeline',history:'Run history',runners:'Runner fleet',analytics:'Analytics',operations:'CI/CD operations',delivery:'Delivery & releases',archive:'Activity archive',infrastructure:'Infrastructure',security:'Security evidence',orchestration:'Orchestration',assurance:'Assurance lab',designer:'Pipeline Studio',deployment:'Deployment control'}[view];set('pageTitle',title);set('crumbView',title);document.querySelectorAll('a[data-view]').forEach(a=>{const active=a.dataset.view===view;a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});document.querySelectorAll('[data-section]').forEach(el=>el.hidden=!el.dataset.section.split(' ').includes(view));$('dashboardGrid').classList.toggle('single',view!=='overview');$('main').dataset.view=view;table();if(view==='runners')rfRender();if(view==='analytics'){anRender();if(primaryScope)loadInfra();}if(view==='pipeline'){const el=$('stepList');if(el)el.open=true;renderLiveWorkspace();}window.scrollTo(0,0);closeNav(false);if(view==='delivery')dlRender();if(['operations','delivery'].includes(view))loadOps();if(view==='archive')loadArchive();if(view==='infrastructure'||(view==='overview'&&primaryScope))loadInfra();if(view==='security'){renderSecurity();loadInfra();}if(view==='orchestration'){loadRelease();window.dispatchEvent(new Event('studio-queue-view'));}if(view==='assurance')loadEvidenceSources();if(view==='designer')loadStudio();if(view==='deployment')loadDeployment();if(typeof v15OnViewChange==='function')v15OnViewChange(view);}
document.querySelectorAll('a[data-view]').forEach(a=>a.onclick=e=>{e.preventDefault();changeView(a.dataset.view);$('pageTitle').focus({preventScroll:true});});$('allRuns').onclick=()=>{changeView('history');$('pageTitle').focus({preventScroll:true});};$('chartRange').onchange=summary;$('sort').onchange=table;
function syncNavInert(){const mobile=innerWidth<=820,open=document.body.classList.contains('navopen'),focused=$('sideNav').contains(document.activeElement);$('sideNav').inert=mobile&&!open;if(mobile&&!open&&focused)$('menu').focus({preventScroll:true});}
function closeNav(restore=true){const wasOpen=document.body.classList.contains('navopen');document.body.classList.remove('navopen');$('menu').setAttribute('aria-expanded','false');$('menu').setAttribute('aria-label','Open navigation');$('main').inert=false;document.querySelector('.topright').inert=false;document.querySelector('.skiplink').inert=false;syncNavInert();if(wasOpen&&restore)$('menu').focus();}
$('menu').onclick=()=>{if(document.body.classList.contains('navopen'))return closeNav();document.body.classList.add('navopen');$('menu').setAttribute('aria-expanded','true');$('menu').setAttribute('aria-label','Close navigation');$('main').inert=true;document.querySelector('.topright').inert=true;document.querySelector('.skiplink').inert=true;syncNavInert();document.querySelector('.nav a.active')?.focus();};$('overlay').onclick=()=>closeNav();
document.addEventListener('keydown',e=>{if(!document.body.classList.contains('navopen'))return;if(e.key==='Escape'){e.preventDefault();closeNav();}else if(e.key==='Tab'){const els=[...$('sideNav').querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex="0"]'),$('menu')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&el.tabIndex>=0);const i=els.indexOf(document.activeElement);if(i<0||(e.shiftKey?i===0:i===els.length-1)){e.preventDefault();(e.shiftKey?els.at(-1):els[0])?.focus();}else{e.preventDefault();els[i+(e.shiftKey?-1:1)]?.focus();}}});window.addEventListener('resize',()=>{if(innerWidth>820)closeNav(false);else syncNavInert();});syncNavInert();
let opsBusy=false,session=null,cancelPending=false;
const ghLink=(path,label)=>`<a class="btn" href="${repo}/${path}" target="_blank" rel="noopener noreferrer">${esc(label)} ${ico('external')}</a>`;
const inventory=(key,title,headers,row)=>{const a=opsData?.[key];return `<section class="card inventory"><div class="panelhead"><div><h2>${title}</h2><p class="small">${a?.observedAt?'Observed '+esc(date(a.observedAt))+' · up to '+a.limit:'Not synchronized'}</p></div></div>${a?.rows===null||!a?'<p class="empty">Data unavailable. Refresh to retry.</p>':a.rows.length?`<div class="tablewrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${a.rows.map(row).join('')}</tbody></table></div>`:'<p class="empty">No records returned by GitHub.</p>'}</section>`;};let opsData=null;
function renderOps(){
 opRender();
 dlRender();
}
async function loadOps(){if(opsBusy)return;opsBusy=true;$('opsRefresh').disabled=$('deliveryRefresh').disabled=true;set('opsStatus','Synchronizing GitHub inventories…');set('deliveryStatus','Synchronizing GitHub inventories…');try{opsData=await get('/api/operations');renderOps();const partial=Object.values(opsData).some(x=>x.rows===null);set('opsStatus',partial?'Partial inventory · some sources unavailable':'Observed inventory · bounded pages');set('deliveryStatus',partial?'Partial inventory · some sources unavailable':'Observed inventory · no deployment triggered');}catch{opsData=null;renderOps();set('opsStatus','Inventory sync failed. Observations cleared.');set('deliveryStatus','Inventory sync failed. Observations cleared.');}finally{opsBusy=false;$('opsRefresh').disabled=$('deliveryRefresh').disabled=false;}}
$('opsRefresh').onclick=$('deliveryRefresh').onclick=loadOps;
function renderPortfolio(){const list=session?.workspaces;if(!Array.isArray(list)||list.length<2)return;const nav=$('portfolioLinks');nav.replaceChildren();for(const p of list){if(!Number.isInteger(p.port)||p.port<8787||p.port>8790||typeof p.repository!=='string'||!/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(p.repository))continue;const a=document.createElement('a');a.href='http://127.0.0.1:'+p.port+'/';a.innerHTML=ico('git');a.append(document.createTextNode(p.repository));if(p.repository===activeRepository)a.setAttribute('aria-current','true');nav.append(a);} $('portfolioBox').hidden=false;}
if(!primaryScope){document.querySelectorAll('a[data-view]').forEach(a=>{if(restrictedViews.has(a.dataset.view))a.hidden=true;});set('workspaceScope','Read-only project');}
async function sessionInit(){try{session=await get('/api/session');if(session.repository&&session.repository!==activeRepository){session=null;throw Error('Repository mismatch');}renderPortfolio();if(primaryScope)set('workspaceScope',session.controls?'Remote controls enabled · guarded':'Remote read-only · local workspace edits');set('controlState',session.controls?'Cancellation enabled · explicit confirmation required':'Remote controls disabled · local workspace edits may be available');}catch{set('controlState','Local connection unavailable');}}
$('cancelRun').onclick=async()=>{const r=runs.find(x=>x.id===selected);const att=validAttempt(r);if(!session?.controls||!r||att===null||stale||!['in_progress',...queuedCodes].includes(r.status))return;const phrase=await openActionDialog({title:`Cancel workflow #${r.id}`,message:`Cancel workflow #${r.id}, attempt ${att}? This stops the remote GitHub Actions run.`,expectedPhrase:`CANCEL ${r.id}`,confirmLabel:'Cancel run',danger:true});if(phrase!==`CANCEL ${r.id}`)return;cancelPending=true;$('cancelRun').disabled=true;try{const res=await fetch('/api/cancel',{method:'POST',headers:{'X-RepX-Monitor':'1','X-RepX-Session':session.nonce,'Content-Type':'application/json'},body:JSON.stringify({id:r.id,attempt:att,confirm:phrase}),signal:AbortSignal.timeout(45000)});const j=await safeJson(res);set('actionStatus',j.message||j.error||'Request outcome unknown');await update(true);}catch{set('actionStatus','Outcome unknown — inspect GitHub before retrying.');}finally{cancelPending=false;syncControls();}};
function syncControls(){updateRetry();set('securityControl',session?.controls?'Cancellation enabled':session?'Read-only session':'Unavailable');const r=runs.find(x=>x.id===selected);$('cancelRun').disabled=cancelPending||!session?.controls||!r||stale||!['in_progress',...queuedCodes].includes(r.status);const old=$('logJob').value;const completed=jobs.filter(j=>j.status==='completed'&&Number.isSafeInteger(j.id));const logOptions='<option value="">Select completed job</option>'+completed.map(j=>`<option value="${j.id}">${esc(j.name)}</option>`).join('');if($('logJob').innerHTML!==logOptions){$('logJob').innerHTML=logOptions;if(completed.some(j=>String(j.id)===old))$('logJob').value=old;}$('loadLog').disabled=!$('logJob').value||stale||!!detailError||!detailObservedAt;}
$('logJob').onchange=()=>{evidenceState.invalidate('log');resetLog();set('logOutput','No log loaded for this job.');$('loadLog').disabled=!$('logJob').value||stale||!!detailError||!detailObservedAt;};$('loadLog').onclick=async()=>{const id=selected,attempt=selectedAttempt,job=Number($('logJob').value);if(!job||!id||stale||detailError||!detailObservedAt||!jobs.some(j=>j.id===job&&j.status==='completed'))return;const gen=evidenceState.begin('log');resetLog();set('logOutput','Retrieving completed job log…');set('logNote','Awaiting current job log evidence.');try{const x=await get(`/api/runs/${id}/logs/${job}`);if(evidenceState.isCurrent(gen)&&id===selected&&attempt===selectedAttempt&&!stale&&!detailError&&String(job)===$('logJob').value&&jobs.some(j=>j.id===job&&j.status==='completed')){if(typeof x.text!=='string'||!Number.isFinite(Date.parse(x.observedAt)))throw Error('Invalid log evidence');evidenceState.finish(gen,'observed');loadedLog=x.text;diagnosticLog={runId:id,attempt,jobId:job,sha:runs.find(r=>r.id===id)?.head_sha,observedAt:x.observedAt};renderLog();renderDiagnostics();set('logNote','Observed '+date(x.observedAt)+' · last up to 240,000 characters · may contain sensitive content');}}catch{if(evidenceState.finish(gen,'unavailable')){resetLog();set('logOutput','Log unavailable. GitHub may not have published it yet, or it exceeds the local limit. Open the run on GitHub.');set('logNote','No current log evidence.');}}};$('clearLog').onclick=()=>{evidenceState.invalidate('log');resetLog();set('logOutput','No log loaded.');set('logNote','Logs fetched only on demand.');};
set('mode','CONNECTING');$('banner').textContent='Connecting to local GitHub CLI…';sessionInit().then(syncControls);update();function foregroundPoll(run,interval){return createForegroundTimer({run,interval,isHidden:()=>document.hidden,subscribe:fn=>{document.addEventListener('visibilitychange',fn);return ()=>document.removeEventListener('visibilitychange',fn);},setTimer:(fn,ms)=>setTimeout(fn,ms),clearTimer:id=>clearTimeout(id)});}
let pollTick=0;foregroundPoll(()=>{const hasActive=runs.some(r=>['in_progress','queued','waiting','pending','requested'].includes(r.status));const idleSkip=!hasActive&&(pollTick%2===1);pollTick++;if(primaryScope&&['overview','orchestration','assurance','security','deployment'].includes(currentView)&&typeof v15PollTick==='function')v15PollTick();if(idleSkip)return;update();if(['operations','delivery'].includes(currentView))loadOps();if(currentView==='archive')loadArchive();if(primaryScope&&['overview','infrastructure','analytics','security'].includes(currentView))loadInfra();},10000);

let archiveGen=0;function archiveChanged(){archiveGen++;set('archiveResult','Inputs changed · verify again.');} $('archiveFile').onchange=$('digestInput').oninput=archiveChanged;
$('verifyArchive').onclick=async()=>{const f=$('archiveFile').files[0],expected=$('digestInput').value.trim().toLowerCase(),n=++archiveGen;if(!f||!/^[0-9a-f]{64}$/.test(expected)){set('archiveResult','Choose an archive and enter its 64-character SHA-256 digest.');return;}if(f.size>250*1024*1024){set('archiveResult','Archive exceeds the 250 MiB browser limit. Use sha256sum -c SHA256SUMS in the guest.');return;} $('verifyArchive').disabled=true;set('archiveResult','Computing SHA-256 locally…');try{const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');if(n===archiveGen)set('archiveResult',digest===expected?'SHA-256 MATCH · bytes match supplied digest; source authenticity not established.':'SHA-256 MISMATCH · do not use this archive.');}catch{if(n===archiveGen)set('archiveResult','Unable to compute digest. Use the local checksum tool.');}finally{$('verifyArchive').disabled=false;}};

let prGen=0,opSelection='',opChecking=false;
$('prPicker').onchange=()=>opSelect();
$('prChecks').onclick=async()=>{const n=Number($('prPicker').value),p=opRows('pulls')?.find(x=>x.number===n),g=++prGen;if(!p||!opValidSha(p.sha))return;opChecking=true;$('prChecks').disabled=true;set('prResult','Retrieving commit checks…');try{const v=await get(`/api/pulls/${n}/checks`);if(g!==prGen)return;const current=opRows('pulls')?.find(x=>x.number===n);if(!current||current.sha!==p.sha||v.sha!==p.sha||!Array.isArray(v.checks)||!Array.isArray(v.statuses)||!Number.isFinite(Date.parse(v.observedAt)))throw Error('HEAD or evidence changed. Refresh inventory and inspect again.');const rows=[...v.checks.map(c=>({name:c.name,state:code(c),source:'Check run'})),...v.statuses.map(c=>({name:c.name,state:c.state,source:'Commit status'}))];$('prResult').innerHTML=`<div class="op-checks"><div class="eyebrow">OBSERVED HEAD</div><code>${esc(v.sha)}</code><p>Mergeability: ${v.mergeable===true?'Mergeable':v.mergeable===false?'Not mergeable':'Unknown'} · ${esc(v.mergeable_state||'Unknown')}${v.draft?' · Draft':''}</p><p>Observed ${esc(date(v.observedAt))}${v.truncated?' · partial result':''}. Not an approval or complete branch-protection assessment.</p><div class="tablewrap"><table><thead><tr><th>Check / context</th><th>Source</th><th>Result</th></tr></thead><tbody>${rows.map(c=>`<tr><td>${esc(c.name)}</td><td>${c.source}</td><td>${badge(c.state)}</td></tr>`).join('')||'<tr><td colspan="3">No checks returned for this commit.</td></tr>'}</tbody></table></div><div>${ghLink('pull/'+n,'Review on GitHub')}</div></div>`;}catch(e){if(g===prGen)set('prResult',e.message);}finally{if(g===prGen){opChecking=false;$('prChecks').disabled=!$('prPicker').value;}}};


// SOURCE: frontend/02-activity-archive.js
// V5: observed-only archive, bounded filtering and evidence-based failure diagnostics.
let archiveData=null,archiveBusy=false,archivePage=0,loadedLog='';
const failures=new Set(['failure','timed_out','startup_failure']);
function renderDiagnostics(error=detailError){
 const root=$('diagnostics'),r=runs.find(x=>x.id===selected);
 const report=diagnoseAttempt({run:r&&{...r,run_attempt:r.run_attempt||1},jobs,observedAt:detailObservedAt,truncated:detailTruncated,stale:!!error||stale,log:diagnosticLog&&{...diagnosticLog,text:loadedLog},runs});
 if(report.state==='unavailable'){root.innerHTML='<div class="empty">'+(error||stale?'Fresh job evidence unavailable. Refresh before making a decision.':'Awaiting selected attempt job evidence.')+'</div>';return;}
 const headline=report.state==='failure'?'Failure observed':report.state==='cancelled'?'Cancellation observed':'No failure observed in returned evidence';
 const bounded=report.truncated||report.invalidJobs?' · partial or invalid job records':'';
 const rows=report.findings.map(f=>`<div class="diagrow"><span class="red">${ico('fail')}</span><div><b>${esc(f.step)}</b><p class="small">${esc(f.job)} · job #${f.jobId} · ${esc(sm(f.outcome)[2])} · reported outcome</p><p class="small">${esc(f.action)}</p></div></div>`).join('');
 const signals=report.signals.map(s=>`<div class="diagrow"><span class="amber">${ico('info')}</span><div><b>${esc(s.title)}</b><p class="small">Possible contributor · loaded job #${s.jobId}, line ${s.line} · pattern match, not proven cause</p><p class="small">${esc(s.action)}</p></div></div>`).join('');
 const related=report.related.slice(0,5).map(x=>`<li>${ghLink('actions/runs/'+x.id,'Run #'+x.id)} <span class="small">${esc(sm(x.outcome)[2])} · attempt ${esc(x.attempt??'unknown')}</span></li>`).join('');
 root.innerHTML=`<div class="dx-summary"><div class="eyebrow">EXACT ATTEMPT · READ ONLY</div><h3 class="${report.state==='failure'?'red':report.state==='cancelled'?'amber':'muted'}">${headline}</h3><p class="small">Run #${r.id} · attempt ${selectedAttempt} · <span class="mono dx-sha">${esc(r.head_sha||'SHA unavailable')}</span></p><p class="small">Jobs observed ${esc(date(detailObservedAt))}${bounded}. Not a release decision.</p></div><div class="dx-metrics"><div><small>Failed jobs</small><strong>${report.failedJobs}</strong></div><div><small>Failed steps</small><strong>${report.failedSteps}</strong></div><div><small>Log signals</small><strong>${report.logChecked?report.signals.length:'—'}</strong></div></div><h3>Reported failures</h3><div class="diaglist">${rows||`<p class="small">${report.state==='failure'?'Run failed without a reported failed step. Review annotations, scheduling or initialization. No root cause inferred.':'No failed gates in the observed job list. This is not a prediction of the final outcome.'}</p>`}</div><h3>Possible contributors</h3><p class="small">${report.logChecked?`Loaded log for job #${report.logJobId} · observed ${esc(date(report.logObservedAt))} · bounded text, not a complete log.`:'Load a completed job log below to inspect bounded error patterns. No log has been analyzed.'}</p><div class="diaglist">${signals||(report.logChecked?'<p class="small">No supported error patterns matched. Cause remains unknown.</p>':'')}</div><h3>Related failed runs</h3><p class="small">${report.related.length} other completed failed runs with ${report.relatedBasis==='workflow-id'?'the same workflow ID, branch and event':'matching workflow name, branch and event (label only)'} in the current overview sample. Common cause not established.</p>${related?`<ul class="dx-related">${related}</ul>`:''}<p class="small">Review exact evidence before any retry. Retries can run historical hosted workflows; diagnostics grant no execution permission.</p>${ghLink('actions/runs/'+Number(r.id),'Review run in GitHub')}`;
}
let diagnosticLog=null;
function resetLog(){loadedLog='';diagnosticLog=null;$('logSearch').value='';set('logMatches','');if($('liveJumpError'))$('liveJumpError').disabled=true;if($('liveCopyLog'))$('liveCopyLog').disabled=true;if($('diagnostics'))renderDiagnostics();}
function renderLog(){const q=$('logSearch').value.trim().toLowerCase();const lines=loadedLog.split('\n');const matched=q?lines.filter(l=>l.toLowerCase().includes(q)):lines;set('logOutput',loadedLog?matched.join('\n')||'No matching lines.':'No log loaded.');set('logMatches',loadedLog?`${matched.length} of ${lines.length} loaded lines`: '');if($('liveJumpError'))$('liveJumpError').disabled=!loadedLog;if($('liveCopyLog'))$('liveCopyLog').disabled=!loadedLog;}
$('logSearch').oninput=()=>{if(loadedLog)renderLog();};
async function loadArchive(){if(archiveBusy)return;archiveBusy=true;$('archiveRefresh').disabled=true;try{const a=await get('/api/archive');if(!Array.isArray(a.attempts)||!Array.isArray(a.events))throw Error('Invalid local ledger');archiveData=a;renderArchive();set('archiveStatus',a.historyError?'Local history write failed; records may be incomplete.':'Local ledger · historical observations only · no raw logs or credentials saved.');}catch{archiveData=null;renderArchive();set('archiveStatus','Local ledger unavailable. Refresh to retry.');}finally{archiveBusy=false;$('archiveRefresh').disabled=false;}}
let arDay='',arKey='',arEventPage=0;
const arValid=x=>Number.isSafeInteger(x?.id)&&x.id>0&&Number.isSafeInteger(x.attempt)&&x.attempt>0;
const arIdentity=x=>`${x.id}:${x.attempt}`;
const arDate=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?new Date(x).toISOString().slice(0,10):'';
const arKind=e=>e.kind==='first_observed'?'first':e.kind==='transition'?'transition':/^(cancel|retry)_(requested|accepted|uncertain)$/.test(e.kind)?'control':'other';
const arLabels={first_observed:'First observed',transition:'State changed',cancel_requested:'Cancellation requested locally',cancel_accepted:'GitHub accepted cancellation request',cancel_uncertain:'Cancellation outcome unknown',retry_requested:'Retry requested locally',retry_accepted:'GitHub accepted retry request',retry_uncertain:'Retry outcome unknown'};
const arOutcome=x=>x.status==='completed'?(failures.has(x.conclusion)?'failure':x.conclusion==='success'?'success':'other'):x.status==='in_progress'?'in_progress':queuedCodes.includes(x.status)?'queued':'other';
function arAttempts(){return (archiveData?.attempts||[]).filter(arValid);}
function arEvents(){return (archiveData?.events||[]).filter(arValid);}
function arRenderEvents(){const q=$('arEventSearch').value.trim().toLowerCase(),kind=$('arEventKind').value;const rows=arEvents().filter(e=>(!arDay||arDate(e.observed)===arDay)&&(!arKey||arIdentity(e)===arKey)&&(kind==='all'||arKind(e)===kind)&&`${e.id} ${e.attempt} ${e.kind} ${arLabels[e.kind]||''} ${e.conclusion||e.status||''}`.toLowerCase().includes(q)).sort((a,b)=>(Number(b.seq)||0)-(Number(a.seq)||0));const max=Math.max(0,Math.ceil(rows.length/12)-1);arEventPage=Math.min(max,Math.max(0,arEventPage));set('arEventScope',`${arKey?'Run #'+arKey.replace(':',' · attempt '):'All attempts'} · ${arDay||'All dates'}${arDay?' UTC':''}`);set('arEventCount',archiveData?`${rows.length} matching events · page ${arEventPage+1} of ${max+1}`:'—');$('arEventPrev').disabled=!archiveData||arEventPage===0;$('arEventNext').disabled=!archiveData||arEventPage>=max;$('eventFeed').innerHTML=rows.slice(arEventPage*12,arEventPage*12+12).map(e=>`<div class="ar-event"><span class="eventicon ${arKind(e)==='control'?'amber':sm(e.conclusion||e.status)[0]}">${ico(arKind(e)==='control'?'shield':'activity')}</span><div><b>${esc(Object.hasOwn(arLabels,e.kind)?arLabels[e.kind]:e.kind||'Unknown event')}</b><div class="small">Run #${e.id} · attempt ${e.attempt} · ${esc(e.conclusion||e.status||'Unknown')} · seq ${esc(e.seq??'—')}</div></div><time>${esc(date(e.observed))}</time><button class="btn" data-ar-focus="${arIdentity(e)}" aria-label="Filter events to run ${e.id} attempt ${e.attempt}">${ico('search')}</button></div>`).join('')||`<div class="empty">${archiveData?'No matching local events.':'Local ledger unavailable.'}</div>`;}
function arRenderCharts(){const events=arEvents(),attempts=arAttempts(),kinds=['first','transition','control','other'];const days=Array.from({length:14},(_,i)=>{const d=new Date();d.setUTCDate(d.getUTCDate()-13+i);return d.toISOString().slice(0,10);});const data=days.map(day=>({day,counts:kinds.map(k=>events.filter(e=>arDate(e.observed)===day&&arKind(e)===k).length)}));const peak=Math.max(1,...data.map(d=>d.counts.reduce((a,b)=>a+b,0)));$('arCalendar').innerHTML=data.map(d=>{const total=d.counts.reduce((a,b)=>a+b,0);return `<button class="ar-day" data-ar-day="${d.day}" aria-pressed="${arDay===d.day}" aria-label="${d.day}: ${archiveData?total+' returned events':'unavailable'}" ${archiveData?'':'disabled'}><b>${archiveData&&total?total:'—'}</b><span class="ar-col">${d.counts.map((n,i)=>`<i class="${kinds[i]}" style="height:${n/peak*100}%"></i>`).join('')}</span><span>${d.day.slice(5)}</span></button>`;}).join('');set('arDayNote',archiveData?'Em dash means no returned event on that day, not proof of no activity. Select a day to filter the journal.':'Local ledger unavailable.');const statuses=[['success','Passed','var(--green)'],['failure','Failed','var(--red)'],['in_progress','Running','var(--blue)'],['queued','Queued','var(--amber)'],['other','Other','var(--muted)']];$('arDistribution').innerHTML=`<div class="ar-distribution">${statuses.map(([key,label,color])=>{const n=attempts.filter(x=>arOutcome(x)===key).length;return `<div class="ar-dist-row"><span>${label}</span><div class="ar-dist-track" aria-hidden="true"><i style="width:${attempts.length?n/attempts.length*100:0}%;background:${color}"></i></div><b>${archiveData?n:'—'}</b></div>`;}).join('')}</div><p class="small">${archiveData?attempts.length+' returned attempts · bounded local history':'No local evidence available'}</p>`;}
function renderArchive(){const a=archiveData,attempts=arAttempts();set('archiveTotal',a?attempts.length:'—');set('archiveFailed',a?attempts.filter(x=>arOutcome(x)==='failure').length:'—');set('arEvents',a?arEvents().length:'—');set('backgroundState',a?({connected:'Connected',unavailable:'Unavailable',waiting:'Waiting',disabled:'Disabled'})[a.backgroundState]||'Unknown':'—');set('backgroundNote',a?(a.lastBackgroundAt?'Last successful poll '+date(a.lastBackgroundAt):`Server-side polling every ${Number(a.backgroundIntervalSeconds)||60}s while enabled`):'Local server unavailable');const q=$('archiveSearch').value.trim().toLowerCase(),f=$('archiveFilter').value,t=$('arAttempt').value,sort=$('arSort').value;const filtered=attempts.filter(x=>`${x.id} ${x.attempt} ${x.title} ${x.branch} ${x.sha}`.toLowerCase().includes(q)&&(f==='all'||arOutcome(x)===f)&&(t==='all'||(t==='retry'?x.attempt>1:x.attempt===1))).sort((x,y)=>sort==='attempt'?y.attempt-x.attempt:sort==='oldest'?(Date.parse(x.observed)||0)-(Date.parse(y.observed)||0):(Date.parse(y.observed)||0)-(Date.parse(x.observed)||0));const max=Math.max(0,Math.ceil(filtered.length/20)-1);archivePage=Math.min(max,Math.max(0,archivePage));$('archiveRows').innerHTML=filtered.slice(archivePage*20,archivePage*20+20).map(x=>`<tr><td><span class="title">${esc(x.title||'Workflow')}</span><div class="small mono">#${x.id} · attempt ${x.attempt}</div></td><td>${esc(x.branch||'—')}<details><summary>${esc(x.sha?.slice(0,12)||'No commit')}</summary><code>${esc(x.sha||'Unavailable')}</code></details></td><td>${badge(code(x))}</td><td class="small">${esc(date(x.observed))}</td><td><div class="ar-evidence"><button class="btn" data-ar-focus="${arIdentity(x)}">Events</button>${ghLink('actions/runs/'+x.id+'/attempts/'+x.attempt,'Open')}</div></td></tr>`).join('')||`<tr><td colspan="5" class="empty">${a?'No matching archived observations.':'Local ledger unavailable.'}</td></tr>`;set('archiveCount',a?`${filtered.length} matching attempts · page ${archivePage+1} of ${max+1}`:'—');$('archivePrev').disabled=!a||archivePage===0;$('archiveNext').disabled=!a||archivePage>=max;arRenderCharts();arRenderEvents();}
$('archiveRefresh').onclick=loadArchive;$('archiveSearch').oninput=$('archiveFilter').onchange=$('arAttempt').onchange=$('arSort').onchange=()=>{archivePage=0;renderArchive();};$('archivePrev').onclick=()=>{archivePage--;renderArchive();};$('archiveNext').onclick=()=>{archivePage++;renderArchive();};
$('arCalendar').onclick=e=>{const b=e.target.closest('[data-ar-day]');if(!b||!archiveData)return;arDay=arDay===b.dataset.arDay?'':b.dataset.arDay;arEventPage=0;arRenderCharts();$('arCalendar').querySelector(`[data-ar-day="${b.dataset.arDay}"]`)?.focus();arRenderEvents();};$('arClearDay').onclick=()=>{arDay='';arEventPage=0;arRenderCharts();arRenderEvents();};$('arEventSearch').oninput=$('arEventKind').onchange=()=>{arEventPage=0;arRenderEvents();};$('arResetEvents').onclick=()=>{arKey=arDay='';arEventPage=0;$('arEventSearch').value='';$('arEventKind').value='all';arRenderCharts();arRenderEvents();};$('arEventPrev').onclick=()=>{arEventPage--;arRenderEvents();};$('arEventNext').onclick=()=>{arEventPage++;arRenderEvents();};function arFocus(e){const b=e.target.closest('[data-ar-focus]');if(!b||!archiveData)return;arKey=b.dataset.arFocus;arDay='';arEventPage=0;$('arEventKind').value='all';$('arEventSearch').value='';arRenderCharts();arRenderEvents();$('arEventScope').scrollIntoView({block:'nearest'});$('arEventSearch').focus();}$('archiveRows').onclick=$('eventFeed').onclick=arFocus;
const gateNames=['Lockfile install','Repository structure','TypeScript','Production build','Bundle budgets','Vitest regression','Public assets','Equipment assets','Chromium setup','Authenticated browser','Arena responsive','Arena multi-tab','Dependency audit','Build integrity','Tracked source integrity','Archive + SHA-256'];$('gateMap').innerHTML=gateNames.map((name,i)=>`<div class="gateitem"><div class="eyebrow">GATE ${String(i+1).padStart(2,'0')}</div><strong>${esc(name)}</strong><span class="small">Required · not executed</span></div>`).join('');
$('arOpenAudit').onclick=()=>{changeView('security');$('v15AuditSearch')?.focus();};
$('planSha').oninput=()=>set('planOutput','Inputs changed. Prepare the command again.');$('planBuild').onclick=()=>{const sha=$('planSha').value.trim();if(!/^[a-f0-9]{40}$/.test(sha)){set('planOutput','Enter an exact lowercase 40-character SHA.');return;}set('planOutput',`bash /path/to/verify-and-package.sh /home/ghrunner/repx-delivery-source ${sha}\n\nReview the trusted checkout and stop the idle runner before executing manually.`);};


// SOURCE: frontend/03-infrastructure-and-navigation.js
// V6: all metrics originate from the local collector or GitHub, never demo values.
let infraBusy=false;
const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const pct=v=>finite(v)&&v<=100?`${v.toFixed(1)}%`:'—';
const gib=v=>finite(v)?`${(v/1073741824).toFixed(1)} GiB`:'—';
const percentUsed=(total,free)=>finite(total)&&total>0&&finite(free)&&free<=total?100*(1-free/total):null;
function setBar(id,value){$(id).style.width=(finite(value)&&value<=100?value:0)+'%';}
function kv(id,pairs){$(id).innerHTML=pairs.map(([k,v])=>`<div class="kvrow"><dt>${esc(k)}</dt><dd>${esc(v??'—')}</dd></div>`).join('');}
function renderResourceChart(points){
 const root=$('resourceChart');const valid=(Array.isArray(points)?points:[]).slice(-60).filter(p=>Number.isFinite(Date.parse(p.at)));if(!valid.length||!valid.some(p=>['cpu','memory','vmCpu'].some(k=>finite(p[k])&&p[k]<=100))){root.innerHTML='<div class="empty">Not enough measured data yet.</div>';return;}
 const start=Date.parse(valid[0].at),end=Date.parse(valid.at(-1).at),x=p=>54+(end>start?(Date.parse(p.at)-start)/(end-start)*506:506),y=v=>154-v*1.34;
 let lines='';for(const [key,color] of [['cpu','#8dbdff'],['memory','#62e1b6'],['vmCpu','#c8a8ff']]){let segment=[];const flush=()=>{if(segment.length>1)lines+=`<polyline points="${segment.map(p=>`${x(p).toFixed(2)},${y(p[key]).toFixed(2)}`).join(' ')}" stroke="${color}" stroke-width="2.4"/>`;for(const p of segment)lines+=`<circle cx="${x(p).toFixed(2)}" cy="${y(p[key]).toFixed(2)}" r="2" fill="${color}" stroke="none"/>`;segment=[];};for(const p of valid){if(!finite(p[key])||p[key]>100){flush();continue;}if(segment.length&&Date.parse(p.at)-Date.parse(segment.at(-1).at)>45000)flush();segment.push(p);}flush();}
 const grid=[0,25,50,75,100].map(v=>`<line class="grid" x1="54" y1="${y(v)}" x2="560" y2="${y(v)}"/><text x="45" y="${y(v)+3}" text-anchor="end">${v}%</text>`).join('');root.innerHTML=`<svg viewBox="0 0 580 185" role="img" aria-label="Resource utilization over observed time; gaps indicate unavailable measurements">${grid}${lines}<text x="54" y="176">${esc(new Date(start).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}))}</text><text x="560" y="176" text-anchor="end">${esc(new Date(end).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}))}</text></svg>`;
}
function renderInfra(data){const h=data?.host||{},v=data?.vm||{},drive=data?.drive||{},net=data?.switchTraffic||{};
 set('infraSync',data?.observedAt?'Local telemetry observed '+date(data.observedAt)+' · '+(h.platform==='win32'?'Windows host':'Non-Windows host; Hyper-V unavailable'):'Local telemetry unavailable. Values cleared.');
 set('infraCpu',pct(h.cpuPercent));setBar('infraCpuBar',h.cpuPercent);set('infraCpuNote',finite(h.logicalCpus)?`${h.logicalCpus} logical processors · sampled CPU`:'No CPU sample');
 const used=percentUsed(h.totalBytes,h.freeBytes);set('infraMem',pct(used));setBar('infraMemBar',used);set('infraMemNote',finite(h.freeBytes)?`${gib(h.freeBytes)} available / ${gib(h.totalBytes)}`:'Memory unavailable');
 set('infraDisk',gib(drive.freeBytes));setBar('infraDiskBar',percentUsed(drive.totalBytes,drive.freeBytes));set('infraDiskNote',finite(drive.totalBytes)?`${gib(drive.totalBytes)} total · bar shows used`:'D: drive unavailable');
 const gt=data?.guestTelemetry,adm=data?.admission,sshOk=gt?.state==='available';
 set('infraVm',sshOk?(gt.runnerService==='active'?'Running (SSH)':gt.runnerService):v.state||'Unavailable');set('infraVmNote',sshOk?`Observed via local SSH (${gt.target}) · separate from GitHub`:(data?.vmState==='observed'?'Observed via Hyper-V':data?.vmState==='partial'?'Partial Hyper-V evidence':'Not observed · permissions or platform'));
 const runner=Array.isArray(runners)?runners.find(r=>r.name==='repx-ci-vm'):null;set('infraRunnerNote',runner&&!stale?`GitHub runner: ${runner.status}${runner.busy?' · busy':''}`:'GitHub runner: not freshly observed');
 kv('vmDetails',sshOk?[['Name','repx-ci-vm'],['Telemetry source','Local SSH (separate from GitHub)'],['RAM usage',`${gib(gt.ramUsedBytes)} / ${gib(gt.ramTotalBytes)}`],['Available RAM',gib(gt.ramAvailableBytes)],['Swap usage',`${gib(gt.swapUsedBytes)} / ${gib(gt.swapTotalBytes)}`],['CPU utilization',`${pct(gt.cpuPercent)}${finite(gt.cpuLoad1)?` (load1 ${gt.cpuLoad1.toFixed(2)} / ${gt.cpuCount||'—'} vCPU)`:''}`],['Disk capacity',`${gib(gt.diskFreeBytes)} free / ${gib(gt.diskTotalBytes)} total`],['Runner service health',gt.runnerService||'unknown'],['OOM events',`${gt.oomEvents??0} runner cgroup · ${gt.bootOomEvents??'—'} kernel boot`],['Cgroup peak RAM / swap',`${gib(gt.cgroupMemoryPeakBytes)} / ${gib(gt.cgroupSwapPeakBytes)}`],['Resource admission',`${adm?.status||'unknown'}${adm?.reasons?.length?' · '+adm.reasons.join('; '):''}`]]:[['Name','repx-ci-vm'],['CPU usage (Hyper-V)',pct(v.cpuPercent)],['Assigned memory',gib(v.assignedBytes)],['Memory demand',gib(v.demandBytes)],['Virtual processors',finite(v.processors)?v.processors:'—'],['Uptime',finite(v.uptimeSeconds)?fmt(v.uptimeSeconds):'—'],['D: attached disk file bytes',gib(v.diskFileBytes)]]);
 kv('networkDetails',[['Default Switch received',gib(net.receivedBytes)],['Default Switch sent',gib(net.sentBytes)],['Network evidence',data?.networkState||'unavailable']]);
 const notes=[];if(finite(h.freeBytes)&&h.freeBytes<2*1073741824)notes.push('Host available memory is below 2 GiB. Avoid starting additional work.');if(finite(drive.freeBytes)&&drive.freeBytes<10*1073741824)notes.push('D: free space is below 10 GiB. Review before additional builds.');if(sshOk){if(adm?.status==='constrained'&&adm.reasons?.length)notes.push(`Admission constrained: ${adm.reasons.join('; ')}.`);else if(adm?.status==='ready')notes.push('Local VM admission ready.');}else if(!data?.vm)notes.push('Hyper-V details unavailable. Do not elevate Studio to obtain metrics.');if(v.state==='Off'&&runner?.status==='online'&&!stale)notes.push('VM and GitHub state differ; refresh both sources.');set('infraHealth',notes.join(' ')||'No configured host resource threshold triggered in this sample. This is not a full health certification.');renderResourceChart(data?.points);uxRenderResources(data);infRender(data);
}
function renderHealth(h){const u=h?.upstream,c=h?.cache;const valid=(v,m)=>Number.isSafeInteger(v)&&Number.isSafeInteger(m)&&v>=0&&m>0&&v<=m;const metric=(id,bar,v,m,formatter)=>{const ok=valid(v,m);set(id,ok?formatter(v,m):'—');const p=$(bar);p.hidden=!ok;if(ok){p.max=m;p.value=v;}};metric('healthRequests','healthRequestsBar',u?.requestsLastMinute,u?.limitPerMinute,(a,b)=>`${a} / ${b}`);metric('healthActive','healthActiveBar',u?.active,u?.limit,(a,b)=>`${a} / ${b}`);metric('healthCache','healthCacheBar',c?.bytes,c?.limitBytes,(a,b)=>`${(a/1048576).toFixed(1)} / ${(b/1048576).toFixed(0)} MiB`);set('healthRequestsNote',u?.cooldownUntil?'Rate-limit cooldown active':'Shared upstream budget');set('healthCacheNote',Number.isSafeInteger(c?.entries)?`${c.entries} cached responses · serialized payload size`:'Bounded response cache');const sec=h?.security;const scopeText=Number.isSafeInteger(sec?.scopeMaxAgeSeconds)&&typeof sec?.runScopeFresh==='boolean'?`Server scope · ${sec.scopeMaxAgeSeconds}s maximum age · runs ${sec.runScopeFresh?sec.runScopeCount+' scoped':'unavailable'} · log snapshots ${sec.logScopeCount} · PR inventory ${sec.pullScopeFresh?'fresh':'unavailable'}. Not a security certification.`:'Request scope evidence unavailable.';set('securityScope',scopeText);set('securityScopeCard',scopeText);set('healthRuntime',h?.version===12&&h.observedAt?`Observed ${date(h.observedAt)} · ${h.mode} · background ${h.backgroundState}${h.historyError?' · history write issue':''}`:'Runtime diagnostics unavailable.');
if($('v15ProcessHealth')){
 set('v15ProcPid',h?.pid?`PID ${h.pid}${h.instanceId?' · '+h.instanceId:''}`:'—');
 set('v15ProcUptime',h?.observedAt?`V${h.releaseVersion||'15.0.0'} · up ${fmt(h.uptimeSeconds)}`:'—');
 set('v15ProcMemory',h?.memory?`${(h.memory.rssBytes/1048576).toFixed(1)} MiB RSS · ${(h.memory.heapUsedBytes/1048576).toFixed(1)} MiB heap`:'—');
 const sv=h?.schemaVersions;
 set('v15ProcSchemas',sv?`hist v${sv.history??'—'} · pipe v${sv.pipelines??'—'} · orch v${sv.orchestration??'—'} · rel v${sv.release??'—'}`:'—');
 const oc=h?.orchestration;
 set('v15ProcOrch',oc?`${oc.activeTasks} active · ${oc.validatingCount} validating · ${oc.recoveryRequiredCount} recovery`:'—');
 if($('v15DeliveryLegacyNote'))set('v15DeliveryLegacyNote',h?.legacyDeliveryPending?'Legacy local-delivery data detected — run: node maintenance.mjs migrate-delivery':'Isolated runtime data active (node maintenance.mjs migrate-delivery)');
}
}
async function loadInfra(force=false){if(infraBusy)return;infraBusy=true;$('infraRefresh').disabled=true;try{const [a,b]=await Promise.allSettled([get('/api/infrastructure',force),get('/api/health')]);renderInfra(a.status==='fulfilled'?a.value:null);renderHealth(b.status==='fulfilled'?b.value:null);}finally{infraBusy=false;$('infraRefresh').disabled=false;}}
$('infraRefresh').onclick=()=>loadInfra(true);
function renderSecurity(){seRender();}
$('chooseSecurityRun').onclick=()=>changeView('pipeline');
function renderTimeline(){const root=$('timelineRows');if(!detailObservedAt||stale||detailError){set('timelineNote','Fresh timestamp evidence unavailable');root.innerHTML='<div class="empty">Fresh job timestamps unavailable.</div>';return;}const stop=Date.parse(detailObservedAt);const entries=jobs.flatMap(j=>(j.steps||[]).map(s=>{const a=Date.parse(s.started_at),b=s.status==='completed'?Date.parse(s.completed_at):s.status==='in_progress'?stop:NaN;return {s,j:j.name,a,b};})).filter(p=>Number.isFinite(p.a)&&Number.isFinite(p.b)&&p.b>=p.a).sort((a,b)=>a.a-b.a);if(!entries.length){set('timelineNote','No valid step timestamps reported');root.innerHTML='<div class="empty">No valid step timestamps reported.</div>';return;}const start=entries[0].a,end=Math.max(...entries.map(p=>p.b)),span=Math.max(1,end-start);set('timelineNote',`${entries.length} timestamped steps · ${fmt((end-start)/1000)} observed span · parallel jobs may overlap`);root.innerHTML=entries.slice(0,150).map(({s,j,a,b})=>`<div class="timelineRow"><div><div class="title" title="${esc(s.name)}">${esc(s.name)}</div><div class="small">${esc(j)}</div></div><div class="timelineTrack" role="img" aria-label="${esc(s.name)}: ${fmt((b-a)/1000)}"><span class="${s.conclusion==='success'?'passed':failures.has(s.conclusion)?'failed':''}" style="left:${(a-start)/span*100}%;width:${(b-a)/span*100}%"></span></div><span class="mono">${fmt((b-a)/1000)}</span></div>`).join('');}
const paletteAliases={overview:'dashboard mission control home orchestration status',pipeline:'live workflow jobs logs failures diagnostics root cause error analysis',history:'previous runs search compare diff',runners:'agents capacity queue fleet',analytics:'metrics trends charts',operations:'pull requests pr checks workflows',delivery:'artifacts releases checksum packaging clean staging',archive:'activity audit ledger events',infrastructure:'host vm cpu memory disk network pid sqlite schema',security:'hardening risks gates audit trail tokens',orchestration:'antigravity agent approval handoff repair state machine emergency stop import promotion rollback recovery' ,assurance:'verification evidence checks validation engine worktree gates',designer:'pipeline studio dag dependencies',deployment:'preview staging deployment'};
let paletteIndex=0,paletteReturn=null;
function paletteRender(){const q=$('paletteSearch').value.toLowerCase().trim().split(/\s+/).filter(Boolean);const choices=[...document.querySelectorAll('a[data-view]:not([hidden])')].map(a=>({v:a.dataset.view,name:(a.querySelector('.navtext')?.textContent||a.textContent).trim()})).filter(a=>q.every(t=>`${a.name} ${paletteAliases[a.v]||''}`.toLowerCase().includes(t)));$('paletteChoices').innerHTML=choices.map(a=>`<button type="button" class="btn" data-destination="${esc(a.v)}">${ico('arrow')} ${esc(a.name)}</button>`).join('')||'<p class="small">No matching workspace.</p>';paletteIndex=0;const buttons=$('paletteChoices').querySelectorAll('button');buttons.forEach(b=>b.onclick=()=>{const v=b.dataset.destination;$('commandPalette').close();changeView(v);$('pageTitle').setAttribute('tabindex','-1');$('pageTitle').focus({preventScroll:true});});paletteHighlight();}
function paletteHighlight(){const buttons=[...$('paletteChoices').querySelectorAll('button')];buttons.forEach((b,i)=>b.classList.toggle('palette-active',i===paletteIndex));buttons[paletteIndex]?.scrollIntoView({block:'nearest'});}
function openPalette(){if(document.body.classList.contains('navopen'))closeNav(false);if($('commandPalette').open)return;paletteReturn=document.activeElement;$('paletteSearch').value='';$('commandPalette').showModal();paletteRender();$('paletteSearch').focus();}
$('paletteOpen').onclick=openPalette;$('paletteClose').onclick=()=>$('commandPalette').close();$('commandPalette').addEventListener('close',()=>{if(document.activeElement===$('paletteSearch')||document.activeElement===document.body)paletteReturn?.focus({preventScroll:true});});$('paletteSearch').oninput=paletteRender;document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]:not(#commandPalette)')){e.preventDefault();openPalette();}else if(e.key==='?'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!document.querySelector('dialog[open]')&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)&&!document.activeElement?.isContentEditable){e.preventDefault();$('uxPreferences')?.click();}if(!$('commandPalette').open||document.activeElement!==$('paletteSearch'))return;const choices=$('paletteChoices').querySelectorAll('button');if(!choices.length)return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();paletteIndex=(paletteIndex+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length;paletteHighlight();}if(e.key==='Enter'){e.preventDefault();choices[paletteIndex]?.click();}});


// SOURCE: frontend/04-local-delivery-controls.js
// V7: fixed, executable delivery presets; no arbitrary shell execution.
let localLedger=null,releaseBusy=false,releaseSubmitting=false,retrySubmitting=false,releaseNotice='',retryIdentity=null,releaseNeedsReview=false,retryNeedsReview=false,recoveryAccepted=null;
// Browser-local reconciliation reminders, not an authorization mechanism. No credentials or target data stored.
const recoveryReviewKey='repx.recovery-review.v1:'+activeRepository;
let recoveryStorageAvailable=true,recoveryStorageDirty=false;
function recoveryReadReview(){if(recoveryStorageDirty)return;try{const raw=localStorage.getItem(recoveryReviewKey);if(raw===null){releaseNeedsReview=false;retryNeedsReview=false;}else{const v=JSON.parse(raw);if(typeof v?.release!=='boolean'||typeof v?.retry!=='boolean')throw Error('Invalid reminder');releaseNeedsReview=v.release;retryNeedsReview=v.retry;}recoveryStorageAvailable=true;}catch{recoveryStorageAvailable=false;}}
function recoveryWriteReview(kind,value){recoveryReadReview();if(kind==='release')releaseNeedsReview=value;else retryNeedsReview=value;try{localStorage.setItem(recoveryReviewKey,JSON.stringify({release:releaseNeedsReview,retry:retryNeedsReview}));recoveryStorageAvailable=true;recoveryStorageDirty=false;}catch{recoveryStorageAvailable=false;recoveryStorageDirty=true;}}
recoveryReadReview();
window.addEventListener('storage',e=>{if(e.key!==recoveryReviewKey&&e.key!==null)return;recoveryReadReview();$('releaseConfirm').value='';$('retryConfirm').value='';releaseConfirmState();updateRetry();});
const releasePlans={import:[['shield','Exact revision & manifest','Require passed marker and matching commit'],['checkcircle','SHA-256 verification','Stream archive bytes, bounded to 1 GiB'],['disk','Content-addressed library','Store verified archive without extraction'],['checkcircle','Persistent record','Commit release ledger']],promote:[['checkcircle','Reverify archive','Validate recorded checksum and size'],['git','Update staging pointer','Compare-and-swap staging generation'],['checkcircle','Record promotion','No service execution']],rollback:[['checkcircle','Reverify previous release','Validate stored checksum and size'],['history','Restore previous pointer','Compare-and-swap staging generation'],['checkcircle','Record rollback','No service execution']],recover:[['shield','Mark interrupted operation','Confirm old server is stopped; no files deleted']]};
function renderReleasePlan(){const kind=$('releaseKind').value;const active=localLedger?.jobs?.find(j=>j.status==='running');const current=active?.kind===kind?active.stage:null;$('releaseGraph').innerHTML=releasePlans[kind].map(([icon,title,description],i)=>`${i?'<div class="v7connector"></div>':''}<div class="v7node"><span class="iconbox" data-stage="${i}">${ico(icon)}</span><div><b>${title}</b><div class="small">${description}</div></div><span class="v7index">${String(i+1).padStart(2,'0')}</span></div>`).join('');$('releaseShaWrap').hidden=kind!=='import';$('releaseSelectWrap').hidden=!['promote','rollback'].includes(kind);if(kind==='rollback'&&localLedger?.staging?.previous_id)$('releaseSelect').value=localLedger.staging.previous_id;releaseConfirmState();if(currentView==='orchestration')orchPlanGraph();}
function releaseTarget(){const k=$('releaseKind').value;return k==='import'?$('releaseSha').value.trim():k==='recover'?'':$('releaseSelect').value;}
function releaseConfirmState(){recoveryReadReview();const k=$('releaseKind').value,t=releaseTarget();const valid=k==='recover'?localLedger?.interrupted:k==='import'?/^[a-f0-9]{40}$/.test(t):/^[a-f0-9]{64}$/.test(t)&&localLedger?.releases?.some(r=>r.id===t)&&(k==='rollback'?t===localLedger?.staging?.previous_id:t!==localLedger?.staging?.current_id);const advisory=recoveryLocalAssessment({ledger:localLedger,kind:k,target:t,controls:!!session?.controls});renderRecoveryLocal(advisory);const phrase=k==='recover'?'RECOVER LOCAL':`${k.toUpperCase()} ${t}`;set('releasePhrase',valid?phrase:'Select a valid target to generate confirmation.');$('releaseExecute').disabled=!valid||advisory.state!=='review'||releaseNeedsReview||!localLedger?.available||!session?.controls||localLedger?.active||(localLedger?.interrupted&&k!=='recover')||releaseSubmitting||$('releaseConfirm').value!==phrase;return {valid,phrase};}
function renderRelease(data){const before=orchFence(localLedger);localLedger=data;const good=data?.available;const rows=good?data.releases||[]:[];const current=rows.find(r=>r.id===data?.staging?.current_id);set('releaseCount',good?rows.length:'—');set('stageSha',good?(current?.commit_sha.slice(0,12)||'Not staged'):'—');set('stageNote',good?`Generation ${data.staging.generation} · local pointer only`:'Local ledger unavailable');set('releaseBytes',good?gib(rows.reduce((n,r)=>n+r.bytes,0)):'—');set('releaseInbox',good?`Copy the four VM delivery files into ${data.inbox} / <commit-sha> (no upload).`:'Local library unavailable.');const sel=$('releaseSelect'),old=sel.value;sel.innerHTML=rows.length?rows.map(r=>`<option value="${esc(r.id)}">${esc(r.commit_sha.slice(0,12))} · ${esc(r.digest.slice(0,12))}</option>`).join(''):'<option value="">No verified archives</option>';if(rows.some(r=>r.id===old))sel.value=old;if($('releaseKind').value==='rollback'&&data?.staging?.previous_id)sel.value=data.staging.previous_id;
orchLibrary();orchJournal();orchPointer();if(before!==orchFence(data)){$('releaseConfirm').value='';}
const j=good?data?.jobs?.[0]:null;$('releaseCurrent').innerHTML=j?`<div class="controlrow"><b>${esc(j.kind)} · ${esc(j.stage)}</b>${badge(j.status==='passed'?'success':j.status==='failed'?'failure':j.status==='running'?'in_progress':j.status)}</div><p class="small">${esc(j.detail)}</p>`:'<div class="empty">No operation observed.</div>';set('releaseEvents',good&&data?.events?.length?data.events.map(e=>`${date(e.at)}  ${e.stage.toUpperCase()}  ${e.detail}`).join('\n'):'No recorded events.');if(!releaseSubmitting)set('releaseResult',releaseNotice||(!good?'Local library unavailable.':data.interrupted?'Interrupted job: confirm old server stopped, then recover.':session?.controls?'Local controls enabled · exact confirmation required.':'Read-only. Launch Start-CI-Orchestrator.cmd to enable local operations.'));renderReleasePlan();}
async function loadRelease(){if(releaseBusy)return;releaseBusy=true;try{if(!session)await sessionInit();renderRelease(await get('/api/local-delivery'));}catch{renderRelease(null);}finally{releaseBusy=false;releaseConfirmState();updateRetry();}}
async function localPost(endpoint,b){const r=await fetch(endpoint,{method:'POST',headers:{'X-RepX-Monitor':'1','X-RepX-Session':session?.nonce||'','Content-Type':'application/json'},body:JSON.stringify(b),signal:AbortSignal.timeout(60000)});const v=await safeJson(r);if(!r.ok){const e=Error(v.error||'Operation rejected');e.rejected=r.status>=400&&r.status<500;throw e;}return v;}
$('releaseRefresh').onclick=loadRelease;$('releaseKind').onchange=()=>{releaseNotice='';$('releaseConfirm').value='';renderReleasePlan();};$('releaseSha').oninput=$('releaseSelect').onchange=()=>{releaseNotice='';$('releaseConfirm').value='';releaseConfirmState();};$('releaseConfirm').oninput=releaseConfirmState;
$('releaseExecute').onclick=async()=>{const c=releaseConfirmState();if($('releaseExecute').disabled||!c.valid)return;const kind=$('releaseKind').value,t=releaseTarget(),generation=localLedger.staging.generation,previous=localLedger.staging.current_id;recoveryAccepted=null;releaseSubmitting=true;recoveryWriteReview('release',true);$('releaseConfirm').value='';releaseConfirmState();try{const v=await localPost('/api/local-delivery',{kind,sha:t,id:t,generation,confirm:c.phrase});if(kind==='recover'?v.recovered!==true:typeof v.id!=='string'||!v.id)throw Error('Unrecognized operation response');recoveryAccepted={id:v.id,kind,target:t,generation,previous};recoveryWriteReview('release',false);$('releaseConfirm').value='';releaseNotice='Local operation accepted; follow execution journal.';set('releaseResult',releaseNotice);}catch(e){recoveryWriteReview('release',!e.rejected);releaseNotice=e.rejected?e.message:'Outcome uncertain — inspect the local journal and reconcile before requesting another operation.';set('releaseResult',releaseNotice);}finally{releaseSubmitting=false;releaseConfirmState();loadRelease();}};
function updateRetry(){recoveryReadReview();const sel=$('retryPicker'),old=sel.value;const failed=runs.filter(r=>recoveryRetryIdentity(r,activeRepository));const options=failed.length?failed.map(r=>`<option value="${r.id}">#${r.id} · attempt ${r.run_attempt} · ${esc(r.head_sha.slice(0,12))}</option>`).join(''):'<option value="">No observed failed expert push runs</option>';if(sel.dataset.options!==options){sel.innerHTML=options;sel.dataset.options=options;if(failed.some(r=>String(r.id)===old))sel.value=old;}const r=failed.find(r=>String(r.id)===sel.value);const a=recoveryRetryAssessment({run:r,repository:activeRepository,controls:session?.controls,reviewedReruns:session?.reviewedReruns,stale,observedAt:lastOverviewAt});const identity=a.ready?a.identity:null;if(identity!==retryIdentity){retryIdentity=identity;$('retryConfirm').value='';}const phrase=r?`RERUN ${r.id} ${r.head_sha}`:'';set('retrySha',phrase||'No eligible run selected.');if(session?.reviewedReruns&&$('retryResult').textContent.startsWith('Retry mode disabled'))set('retryResult','Reviewed retries enabled. Exact SHA confirmation and fresh server checks required.');set('retryReadiness',a.reason);$('retryReview').hidden=!retryNeedsReview;$('retryReviewed').disabled=stale||!lastOverviewAt||retrySubmitting;$('retryExecute').disabled=!a.ready||retryNeedsReview||retrySubmitting||$('retryConfirm').value!==phrase;return r;}
$('retryPicker').onchange=()=>{$('retryConfirm').value='';updateRetry();};$('retryConfirm').oninput=updateRetry;$('retryExecute').onclick=async()=>{const r=updateRetry();if(!r||$('retryExecute').disabled)return;const confirm=$('retryConfirm').value;retrySubmitting=true;recoveryWriteReview('retry',true);$('retryConfirm').value='';updateRetry();try{const v=await localPost('/api/retry-reviewed',{id:r.id,attempt:r.run_attempt,sha:r.head_sha,confirm});set('retryResult',v.message);recoveryWriteReview('retry',true);}catch(e){recoveryWriteReview('retry',!e.rejected);set('retryResult',e.rejected?e.message:'Outcome uncertain — inspect GitHub before requesting another retry.');}finally{retrySubmitting=false;updateRetry();update(true);}};
renderReleasePlan();foregroundPoll(()=>{if(currentView==='orchestration')loadRelease();},2000);

// SOURCE: frontend/05-assurance-core.js
// V8: read-only, bounded evidence plans. All results are scoped to the inspected attempt.
const evidenceDefs={gates:['CI quality gates','Actual completed job and named required steps'],routing:['Workflow routing','Exact reviewed Git workflow blob'],runner:['Runner readiness','Online, idle and dedicated labels'],archive:['Archive integrity','Rehash imported archive for the selected SHA']};
let alReady=false,alMode="planned",alReportSteps=[];
let evidenceOrder=Object.keys(evidenceDefs),evidenceEnabled=new Set(['gates','routing','runner']),evidenceLibrary=[],evidenceReport=null,evidenceRunning=false,evidenceLoading=false;
function evidenceSelection(){return runs.find(r=>`${r.id}:${r.run_attempt}`===$('evidenceRun').value&&Number.isSafeInteger(r.id)&&Number.isSafeInteger(r.run_attempt)&&/^[a-f0-9]{40}$/.test(r.head_sha||''));}
function clearEvidence(){delete $('evidenceRows').dataset.alSignature;evidenceReport=null;alMode="planned";alReportSteps=[];set('evidenceResult','Not executed');set('evidenceNote','Execute the selected plan to retrieve fresh evidence.');set('evidenceCount','No checks executed');$('evidenceRows').innerHTML='<tr><td colspan="3" class="muted">No inspection results.</td></tr>';$('evidenceProgress').setAttribute('aria-valuenow','0');$('evidenceProgress').firstElementChild.style.width='0%';$('evidenceExport').disabled=true;if(alReady)alRender();}
function evidencePlan(){const r=evidenceSelection(),steps=evidenceOrder.filter(k=>evidenceEnabled.has(k));set('evidenceSha',r&&!stale?`Attempt ${r.run_attempt} · ${r.head_sha}`:'No fresh observed run selected.');$('evidenceArtifactRow').hidden=!evidenceEnabled.has('archive');const a=$('evidenceArchive'),old=a.value;const matches=evidenceLibrary.filter(x=>x.commit_sha===r?.head_sha&&/^[a-f0-9]{64}$/.test(x.id));const archiveOptions=matches.length?matches.map(x=>`<option value="${esc(x.id)}">${esc(x.digest.slice(0,16))} · ${gib(x.bytes)}</option>`).join(''):'<option value="">No matching imported archive</option>';if(a.innerHTML!==archiveOptions){a.innerHTML=archiveOptions;if(matches.some(x=>x.id===old))a.value=old;}
 const planMarkup=['Revision',...steps.map(k=>evidenceDefs[k][0]),'Final fence'].map(x=>`<span class="chip">${esc(x)}</span>`).join('<span aria-hidden="true">›</span>');if($('evidenceGraph').innerHTML!==planMarkup)$('evidenceGraph').innerHTML=planMarkup;$('evidenceExecute').disabled=evidenceLoading||evidenceRunning||!primaryScope||!r||stale||!steps.length||(steps.includes('archive')&&!a.value);$('evidenceRefresh').disabled=evidenceRunning||evidenceLoading;$('evidenceReset').disabled=evidenceRunning;$('evidenceRun').disabled=evidenceRunning;$('evidenceArchive').disabled=evidenceRunning;if(alReady){if(evidenceReport&&(!r||stale||r.id!==evidenceReport.id||r.run_attempt!==evidenceReport.attempt||r.head_sha!==evidenceReport.sha))clearEvidence();alRender();}return {r,steps,archiveId:a.value};}
function renderEvidenceSteps(){const d=$('evidenceSteps');d.innerHTML=evidenceOrder.map((k,i)=>`<div class="v8step"><input type="checkbox" id="evidence-${k}" data-check="${k}" ${evidenceEnabled.has(k)?'checked':''} ${evidenceRunning?'disabled':''}><label for="evidence-${k}">${esc(evidenceDefs[k][0])}<small>${esc(evidenceDefs[k][1])}</small></label><div class="v8actions"><button class="btn" aria-label="Move ${esc(evidenceDefs[k][0])} up" data-up="${k}" ${i===0||evidenceRunning?'disabled':''}>↑</button><button class="btn" aria-label="Move ${esc(evidenceDefs[k][0])} down" data-down="${k}" ${i===evidenceOrder.length-1||evidenceRunning?'disabled':''}>↓</button></div></div>`).join('');d.querySelectorAll('[data-check]').forEach(el=>el.onchange=()=>{el.checked?evidenceEnabled.add(el.dataset.check):evidenceEnabled.delete(el.dataset.check);clearEvidence();evidencePlan();});d.querySelectorAll('[data-up],[data-down]').forEach(el=>el.onclick=()=>{const k=el.dataset.up||el.dataset.down,i=evidenceOrder.indexOf(k),j=i+(el.dataset.up?-1:1);if(j<0||j>=evidenceOrder.length)return;[evidenceOrder[i],evidenceOrder[j]]=[evidenceOrder[j],evidenceOrder[i]];clearEvidence();renderEvidenceSteps();evidencePlan();const focus=d.querySelector(`[${el.dataset.up?'data-up':'data-down'}="${k}"]:not(:disabled)`)||d.querySelector(`[${el.dataset.up?'data-down':'data-up'}="${k}"]:not(:disabled)`)||d.querySelector(`[data-check="${k}"]`);focus?.focus({preventScroll:true});});}
async function loadEvidenceSources(){if(evidenceLoading||evidenceRunning)return;evidenceLoading=true;evidencePlan();try{await update(true);const a=await get('/api/local-delivery').catch(()=>null);evidenceLibrary=a?.available&&Array.isArray(a.releases)?a.releases:[];const el=$('evidenceRun'),old=el.value;el.innerHTML='<option value="">Select an observed run</option>'+runs.filter(r=>Number.isSafeInteger(r.id)&&Number.isSafeInteger(r.run_attempt)&&/^[a-f0-9]{40}$/.test(r.head_sha||'')).map(r=>`<option value="${r.id}:${r.run_attempt}">#${r.id} · attempt ${r.run_attempt} · ${esc(r.head_branch||'')} · ${esc(sm(code(r))[2])}</option>`).join('');if([...el.options].some(o=>o.value===old))el.value=old;else if(selected&&selectedAttempt)el.value=`${selected}:${selectedAttempt}`;clearEvidence();}finally{evidenceLoading=false;evidencePlan();}}
$('evidenceRefresh').onclick=loadEvidenceSources;$('evidenceRun').onchange=()=>{clearEvidence();evidencePlan();};$('evidenceArchive').onchange=()=>{clearEvidence();evidencePlan();};$('evidenceReset').onclick=()=>{evidenceOrder=Object.keys(evidenceDefs);evidenceEnabled=new Set(['gates','routing','runner']);clearEvidence();renderEvidenceSteps();evidencePlan();};
$('evidenceExecute').onclick=async()=>{const p=evidencePlan();if($('evidenceExecute').disabled||!p.r)return;evidenceRunning=true;clearEvidence();set('evidenceResult','Inspecting…');set('evidenceNote','Reading fresh attempt-scoped evidence; no remote writes.');renderEvidenceSteps();evidencePlan();try{const response=await fetch('/api/evidence',{method:'POST',headers:{'X-RepX-Monitor':'1','Content-Type':'application/json'},body:JSON.stringify({id:p.r.id,attempt:p.r.run_attempt,sha:p.r.head_sha,steps:p.steps,archiveId:p.archiveId}),signal:AbortSignal.timeout(180000)});const v=await safeJson(response);if(!response.ok)throw Error(v.error||'Inspection rejected');if(v.id!==p.r.id||v.attempt!==p.r.run_attempt||v.sha!==p.r.head_sha||!Array.isArray(v.rows))throw Error('Evidence scope mismatch');const current=evidenceSelection();if(stale||!current||current.id!==v.id||current.run_attempt!==v.attempt||current.head_sha!==v.sha)throw Error('Selected revision changed during inspection. Refresh sources.');const allowed=new Set(['revision',...p.steps,'fence']);if(v.rows.some(x=>!x||!allowed.has(x.key)||!['passed','failed','blocked','unavailable'].includes(x.state))||new Set(v.rows.map(x=>x.key)).size!==v.rows.length)throw Error('Invalid evidence records');delete $('evidenceRows').dataset.alSignature;evidenceReport=v;alReportSteps=[...p.steps];alMode='recorded';const passed=v.rows.filter(x=>x.state==='passed').length,pct=v.rows.length?Math.round(passed/v.rows.length*100):0;set('evidenceResult',v.state==='checks_passed'&&v.rows.length===p.steps.length+2&&v.rows.every(x=>x.state==='passed')?'Selected checks passed':v.state==='failed'||v.rows.some(x=>x.state==='failed')?'Review required':'Incomplete');set('evidenceNote',`Run #${v.id} · attempt ${v.attempt} · ${v.sha.slice(0,12)}. Not a merge or release authorization.`);set('evidenceCount',`${passed}/${v.rows.length} observed checks passed`);$('evidenceProgress').setAttribute('aria-valuenow',String(pct));$('evidenceProgress').firstElementChild.style.width=pct+'%';$('evidenceRows').innerHTML=v.rows.map(x=>`<tr><td>${esc(evidenceDefs[x.key]?.[0]||x.key)}</td><td><span class="${x.state==='passed'?'green':x.state==='failed'?'red':'amber'}">${esc(x.state)}</span></td><td>${esc(x.detail)}<div class="small">${esc(date(x.observedAt))}</div></td></tr>`).join('');$('evidenceExport').disabled=false;}catch(e){set('evidenceResult','Unavailable');set('evidenceNote',e.message);}finally{evidenceRunning=false;renderEvidenceSteps();evidencePlan();}};
$('evidenceExport').onclick=()=>{if(!evidenceReport)return;const url=URL.createObjectURL(new Blob([JSON.stringify(evidenceReport,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`repx-evidence-${evidenceReport.id}-${evidenceReport.attempt}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
function setTheme(theme){document.documentElement.dataset.theme=theme;$('themeToggle').setAttribute('aria-pressed',String(theme==='oled'));$('themeToggle').lastChild.textContent=theme==='oled'?' Midnight theme':' OLED theme';try{localStorage.setItem('repx-studio-theme',theme);}catch{}}try{setTheme(localStorage.getItem('repx-studio-theme')==='oled'?'oled':'midnight');}catch{setTheme('midnight');}$('themeToggle').onclick=()=>setTheme(document.documentElement.dataset.theme==='oled'?'midnight':'oled');renderEvidenceSteps();evidencePlan();

foregroundPoll(()=>{if(currentView==='assurance'&&!evidenceRunning)evidencePlan();},1000);


// SOURCE: frontend/06-graph-engine.js
// Premium UX: visual-only DAG editor. No remote writes; layout coordinates never enter execution payloads.
const uxNames={revision:'Exact revision',routing:'Workflow routing',gates:'CI gates',runner:'Runner readiness',archive:'Archive integrity',fence:'Final consistency'};
const uxIcons={revision:'git',routing:'workflow',gates:'shield',runner:'server',archive:'layers',fence:'checkcircle'};
const uxColors={revision:'#5bddac',routing:'#3bdbc9',gates:'#f8c36b',runner:'#79b9ff',archive:'#b9a1ff',fence:'#c9d7e0'};
const uxDescriptions={revision:'Confirm exact run, attempt, repository and commit before checks.',routing:'Verify the reviewed workflow blob and routing.',gates:'Inspect actual named CI quality and security gates.',runner:'Check observed availability and required runner labels.',archive:'Rehash the imported archive for the selected commit.',fence:'Recheck run identity after the selected checks. Does not imply release approval.'};
Object.assign(icons,{zoomIn:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M7.5 10.5h6m-3-3v6"/>',zoomOut:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M7.5 10.5h6"/>',fit:'<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',unlock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>'});
const uxCanvases=new Map();
function uxDrawGraph(root,nodes,layers,scope,record=null,live=null){
 const layoutSignature=JSON.stringify([nodes.map(n=>[n.key,[...n.after].sort()]),record?.id||null,live?live.identity:record?.state||null]);const signature=JSON.stringify([layoutSignature,live?.items||record?.report?.rows||null]);const previous=uxCanvases.get(root);const retained=previous?.layoutSignature===layoutSignature&&previous?.repository===activeRepository&&root.contains(previous.viewport)?previous.snapshot():null;const focused=retained&&root.contains(document.activeElement)?document.activeElement:null;const focusedNode=focused?.closest('.ux-node')?.dataset.key,focusedTool=focused?.dataset.uxTool,focusedClass=focused&&['ux-map-toggle','ux-center','ux-map-select','ux-viewport'].find(c=>focused.classList.contains(c));
 if(previous?.signature===signature&&previous?.repository===activeRepository&&root.contains(previous.viewport))return;
 previous?.observer.disconnect();
 if(!layers){root.innerHTML='<div class="empty">Select supported stages and remove cyclic prerequisites to display the draft graph.</div>';uxCanvases.delete(root);return;}
 const names=live?Object.fromEntries(live.items.map(x=>[x.key,x.name])):uxNames, descriptions=live?Object.fromEntries(live.items.map(x=>[x.key,x.description])):uxDescriptions, colors=live?Object.fromEntries(live.items.map(x=>[x.key,x.color])):uxColors, glyphs=live?Object.fromEntries(live.items.map(x=>[x.key,x.icon])):uxIcons;const keys=live?nodes.map(n=>n.key):['revision',...nodes.map(n=>n.key),'fence'];const links=[];
 for(const n of nodes)for(const dep of n.after.length?n.after:live?[]:['revision'])links.push([dep,n.key]);
 if(!live)for(const n of nodes)if(!nodes.some(x=>x.after.includes(n.key)))links.push([n.key,'fence']);
 const ordered=[['revision'],...layers,['fence']];const NW=184,NH=78;
 const observed=new Map((Array.isArray(record?.report?.rows)?record.report.rows:[]).filter(r=>r&&Object.hasOwn(uxNames,r.key)).map(r=>[r.key,r]));
 const liveItems=new Map((live?.items||[]).map(x=>[x.key,x]));const stageState=k=>live?liveItems.get(k).status:['passed','failed','blocked','unavailable','ambiguous'].includes(observed.get(k)?.state)?observed.get(k).state:'not observed';
 const stageIcon=k=>live?liveItems.get(k).icon:({passed:'checkcircle',failed:'fail',blocked:'skip',unavailable:'info',ambiguous:'info'})[stageState(k)]||'pending';const pos={};const storageKey=`repx-ux-layout-v2:${activeRepository}:${scope}`;
 function layout(){if(live?.securityMap){pos[keys[0]]={x:340,y:168};keys.slice(1).forEach((k,i)=>{const left=i<3;pos[k]={x:left?24:656,y:left?72+i*112:16+(i-3)*112};});return;}if(live?.planMap&&!live?.evidenceMap){keys.forEach((k,i)=>{pos[k]={x:24+i*235,y:60+(i%2?34:0)};});return;}if(live?.topology){const n=keys.length-1;pos[keys[0]]={x:24,y:24+Math.max(0,(n-1)*96/2)};keys.slice(1).forEach((k,i)=>{pos[k]={x:340,y:24+i*96};});return;}if(live){keys.forEach((k,i)=>{const row=Math.floor(i/4),col=i%4;pos[k]={x:24+(row%2?3-col:col)*235,y:24+row*112};});return;}const height=Math.max(208,Math.max(...ordered.map(x=>x.length))*108);ordered.forEach((row,i)=>row.forEach((k,j)=>{pos[k]={x:24+i*235,y:30+(height-(row.length-1)*108-NH)/2+j*108+(row.length===1&&i>0&&i<ordered.length-1?(i%2? -30:30):0)};}));}
 layout();try{const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved?.signature===layoutSignature&&keys.every(k=>Number.isFinite(saved.positions?.[k]?.x)&&Number.isFinite(saved.positions?.[k]?.y)&&Math.abs(saved.positions[k].x)<6000&&Math.abs(saved.positions[k].y)<6000))for(const k of keys)pos[k]={x:saved.positions[k].x,y:saved.positions[k].y};}catch{}
 if(retained?.positions)for(const k of keys)if(retained.positions[k])pos[k]={...retained.positions[k]};
 function save(){try{localStorage.setItem(storageKey,JSON.stringify({signature:layoutSignature,positions:pos}));}catch{}}
 root.innerHTML=`<div class="ux-viewport" tabindex="0" role="region" aria-label="${live?.evidenceMap?(live.planMap?'Planned verification sequence':'Recorded verification sequence'):live?.topology?(live.topologyLabel||'Observed repository runner inventory'):live?'Observed job step sequence':record?'Recorded verification graph':'Planned verification graph'}. Arrow keys pan, plus and minus zoom. Tab to a node and use arrow keys to move it."><div class="ux-world"><svg class="ux-edges" aria-hidden="true"></svg>${keys.map(k=>`<button type="button" class="ux-node" data-key="${k}" aria-pressed="false" aria-label="${esc(names[k])}, ${live?.planMap?'planned stage':live?.evidenceMap?'recorded check':live?.topology?'inventory node':live?'observed step':record?'recorded check':'planned check'}, ${esc(stageState(k))}"><span class="ux-nodeicon">${ico(glyphs[k])}</span><span><b>${esc(names[k])}</b><small>${esc(stageState(k).charAt(0).toUpperCase()+stageState(k).slice(1))}</small></span><span class="ux-nodestate ${live?liveItems.get(k).css:stageState(k)}">${ico(stageIcon(k))}</span></button>`).join('')}</div><div class="ux-tools" role="group" aria-label="Graph controls">${[['in','zoomIn','Zoom in'],['out','zoomOut','Zoom out'],['fit','fit','Fit graph'],['reset','refresh','Reset node layout'],['lock','unlock','Lock node positions']].map(([k,i,t])=>`<button type="button" data-ux-tool="${k}" aria-label="${t}" title="${t}" ${k==='lock'?'aria-pressed="false"':''}>${ico(i)}</button>`).join('')}</div><output class="ux-zoom" aria-label="Zoom level">100%</output></div><p class="ux-graph-hint"></p><div class="ux-inspect" aria-live="polite"><div><div class="eyebrow">Node inspector · ${live?.planMap?'planned stage':live?.evidenceMap?'recorded check':live?.topology?'inventory node':live?'observed step':record?'recorded evidence':'planned only'}</div><b class="ux-selected">Select a node</b></div><p class="ux-description">Drag to arrange · arrows move selected node · ${live?.evidenceMap?'Connectors show requested verification order, not independent execution dependencies.':live?.topology?(live.topologyNote||'Connectors indicate inventory visibility only, not network links or job assignment.'):live?'Connectors show reported step order, not job dependencies.':'Connectors follow prerequisites. Layout does not change the definition.'}</p><div class="ux-inspector-actions"><button type="button" class="btn ux-center" disabled>${ico('fit')} Center selected</button><button type="button" class="btn ux-map-toggle" aria-expanded="false">${ico('grid')} Overview map</button></div><dl class="ux-node-facts" hidden><div><dt>Evidence state</dt><dd class="ux-fact-state"></dd></div><div><dt>Incoming links</dt><dd class="ux-fact-in"></dd></div><div><dt>Outgoing links</dt><dd class="ux-fact-out"></dd></div></dl></div><div class="ux-minimap" hidden><div class="ux-map-head"><div><div class="eyebrow">CANVAS OVERVIEW</div><p class="small">Select a node in the list to center it. The outline is your current viewport.</p></div><label class="small">Center node<select class="ux-map-select" aria-label="Center graph node">${keys.map(k=>`<option value="${esc(k)}">${esc(names[k])}</option>`).join('')}</select></label></div><svg class="ux-map-svg" role="img" aria-label="Graph overview and current viewport" preserveAspectRatio="xMidYMid meet"></svg></div>`;
 const viewport=root.querySelector('.ux-viewport'),world=root.querySelector('.ux-world'),svg=root.querySelector('.ux-edges'),els=new Map([...root.querySelectorAll('.ux-node')].map(el=>[el.dataset.key,el]));
 if(live)for(const [k,el] of els)el.style.setProperty('--node',colors[k]);
 let scale=retained?.scale??1,tx=retained?.tx??0,ty=retained?.ty??0,selectedKey=null,locked=retained?.locked??false,drag=null,autoFit=retained?.autoFit??true;
 const mapPanel=root.querySelector('.ux-minimap'),mapSvg=root.querySelector('.ux-map-svg'),mapToggle=root.querySelector('.ux-map-toggle'),mapPicker=root.querySelector('.ux-map-select');
 function showMap(open){mapPanel.hidden=!open;mapToggle.setAttribute('aria-expanded',String(open));if(open)drawMap();}
 function drawMap(){if(mapPanel.hidden)return;const minX=Math.min(...keys.map(k=>pos[k].x))-16,minY=Math.min(...keys.map(k=>pos[k].y))-16,maxX=Math.max(...keys.map(k=>pos[k].x+NW))+16,maxY=Math.max(...keys.map(k=>pos[k].y+NH))+16;mapSvg.setAttribute('viewBox',`${minX} ${minY} ${maxX-minX} ${maxY-minY}`);mapSvg.innerHTML=links.map(([a,b])=>`<line x1="${pos[a].x+NW/2}" y1="${pos[a].y+NH/2}" x2="${pos[b].x+NW/2}" y2="${pos[b].y+NH/2}"/>`).join('')+keys.map(k=>`<rect class="${k===selectedKey?'selected':''}" x="${pos[k].x}" y="${pos[k].y}" width="${NW}" height="${NH}" rx="10"/>`).join('')+`<rect class="ux-map-window" x="${-tx/scale}" y="${-ty/scale}" width="${viewport.clientWidth/scale}" height="${viewport.clientHeight/scale}"/>`;}
 function center(k){autoFit=false;tx=(viewport.clientWidth-48)/2-(pos[k].x+NW/2)*scale;ty=viewport.clientHeight/2-(pos[k].y+NH/2)*scale;transform();}
 mapToggle.onclick=()=>showMap(mapPanel.hidden);mapPicker.onchange=()=>{select(mapPicker.value);center(mapPicker.value);};root.querySelector('.ux-center').onclick=()=>{if(selectedKey)center(selectedKey);};
 const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
 function transform(){world.style.transform=`translate(${tx}px,${ty}px) scale(${scale})`;const zoom=root.querySelector('.ux-zoom'),value=Math.round(scale*100)+'%';if(zoom.textContent!==value)zoom.textContent=value;const win=mapSvg.querySelector('.ux-map-window');if(!mapPanel.hidden){if(!win)drawMap();else{win.setAttribute('x',-tx/scale);win.setAttribute('y',-ty/scale);win.setAttribute('width',viewport.clientWidth/scale);win.setAttribute('height',viewport.clientHeight/scale);}}}
 function edges(){for(const k of keys){els.get(k).style.left=pos[k].x+'px';els.get(k).style.top=pos[k].y+'px';}svg.innerHTML=links.map(([a,b])=>{const vertical=!!live&&Math.abs(pos[a].x-pos[b].x)<NW/2&&Math.abs(pos[a].y-pos[b].y)>NH,down=pos[b].y>pos[a].y,forward=pos[a].x<=pos[b].x,x=pos[a].x+(vertical?NW/2:forward?NW:0),y=pos[a].y+(vertical?(down?NH:0):NH/2),x2=pos[b].x+(vertical?NW/2:forward?0:NW),y2=pos[b].y+(vertical?(down?0:NH):NH/2),bend=Math.max(38,Math.abs(x2-x)*.52)*(forward?1:-1),c=colors[live?.securityMap?b:a];return `<g style="--edge:${c}"><path ${selectedKey&&(selectedKey===a||selectedKey===b)?'class="highlight"':''} d="M${x} ${y} C${vertical?x:x+bend} ${vertical?(y+y2)/2:y} ${vertical?x2:x2-bend} ${vertical?(y+y2)/2:y2} ${x2} ${y2}"/><circle cx="${x}" cy="${y}" r="3"/><circle cx="${x2}" cy="${y2}" r="3"/></g>`;}).join('');drawMap();}
 function fit(exact=false){const w=viewport.clientWidth,h=viewport.clientHeight;if(!w||!h)return;const minX=Math.min(...keys.map(k=>pos[k].x)),maxX=Math.max(...keys.map(k=>pos[k].x+NW)),minY=Math.min(...keys.map(k=>pos[k].y)),maxY=Math.max(...keys.map(k=>pos[k].y+NH));scale=clamp(Math.min((w-70)/(maxX-minX),(h-32)/(maxY-minY)),.08,1.15);tx=(w-42-(maxX-minX)*scale)/2-minX*scale;ty=(h-(maxY-minY)*scale)/2-minY*scale;const compact=(w<650||live)&&!exact&&scale<.70;if(compact){scale=.70;tx=14-minX*scale;ty=18-minY*scale;}root.querySelector('.ux-graph-hint').textContent=compact?'Pan to explore the graph, or choose Fit graph for the full topology.':'';transform();}
 function zoom(mult){autoFit=false;const x=(viewport.clientWidth-40)/2,y=viewport.clientHeight/2,next=clamp(scale*mult,.08,2.5);tx=x-(x-tx)*next/scale;ty=y-(y-ty)*next/scale;scale=next;transform();}
 function select(k){selectedKey=k;for(const [key,el] of els)el.setAttribute('aria-pressed',String(key===k));const incoming=links.filter(([,b])=>b===k).map(([a])=>names[a]);root.querySelector('.ux-selected').textContent=names[k];root.querySelector('.ux-center').disabled=false;root.querySelector('.ux-node-facts').hidden=false;root.querySelector('.ux-fact-state').textContent=live?.planMap?'Planned · not execution evidence':live||record?stageState(k):'Planned · not observed';root.querySelector('.ux-fact-in').textContent=incoming.join(', ')||'None';root.querySelector('.ux-fact-out').textContent=links.filter(([a])=>a===k).map(([,b])=>names[b]).join(', ')||'None';mapPicker.value=k;root.querySelector('.ux-description').textContent=live?descriptions[k]:descriptions[k]+' · '+(incoming.length?'After: '+incoming.join(', '):'Mandatory initial identity check')+(record?' · '+(observed.has(k)?stageState(k)+': '+String(observed.get(k).detail||'No detail')+' · '+date(observed.get(k).observedAt):'No recorded result for this stage.'):'. No execution status inferred.');edges();}
 function reveal(k){const p=pos[k],x=tx+p.x*scale,y=ty+p.y*scale;if(x<0||x+NW*scale>viewport.clientWidth-48||y<0||y+NH*scale>viewport.clientHeight){autoFit=false;tx=(viewport.clientWidth-48)/2-(p.x+NW/2)*scale;ty=viewport.clientHeight/2-(p.y+NH/2)*scale;transform();}}
 function move(k,dx,dy,draw=true){pos[k].x=clamp(pos[k].x+dx,-5000,5000);pos[k].y=clamp(pos[k].y+dy,-5000,5000);if(draw)edges();}
 const dragFrame=createFrameBatch({render:()=>{if(!root.contains(viewport)||!drag)return;if(drag.key)edges();else transform();},request:fn=>requestAnimationFrame(fn),cancel:id=>cancelAnimationFrame(id)});
 for(const [k,el] of els){el.addEventListener('click',()=>select(k));el.addEventListener('focus',()=>reveal(k));el.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();e.stopPropagation();if(locked)return;select(k);autoFit=false;move(k,e.key==='ArrowLeft'?-12:e.key==='ArrowRight'?12:0,e.key==='ArrowUp'?-12:e.key==='ArrowDown'?12:0);save();reveal(k);});}
 viewport.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('.ux-tools'))return;const node=e.target.closest('.ux-node');if(node){select(node.dataset.key);if(locked)return;}drag={id:e.pointerId,key:node?.dataset.key||null,x:e.clientX,y:e.clientY};autoFit=false;viewport.setPointerCapture(e.pointerId);});
 viewport.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;if(drag.key)move(drag.key,dx/scale,dy/scale,false);else{tx+=dx;ty+=dy;}dragFrame.schedule();});
 function stop(e){if(!drag||drag.id!==e.pointerId)return;dragFrame.flush();if(drag.key)save();drag=null;}
 viewport.addEventListener('pointerup',stop);viewport.addEventListener('pointercancel',stop);viewport.addEventListener('lostpointercapture',stop);
 viewport.addEventListener('keydown',e=>{if(e.target!==viewport)return;const key=e.key;if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','0'].includes(key))return;e.preventDefault();if(key==='+'||key==='=')zoom(1.25);else if(key==='-')zoom(.8);else if(key==='0'){autoFit=false;fit(true);}else{autoFit=false;tx+=key==='ArrowLeft'?40:key==='ArrowRight'?-40:0;ty+=key==='ArrowUp'?40:key==='ArrowDown'?-40:0;transform();}});
 function reflectLock(){const el=root.querySelector('[data-ux-tool=lock]');el.setAttribute('aria-pressed',String(locked));el.setAttribute('aria-label',locked?'Unlock node positions':'Lock node positions');el.title=el.getAttribute('aria-label');el.innerHTML=ico(locked?'lock':'unlock');}
 root.querySelectorAll('[data-ux-tool]').forEach(el=>el.onclick=()=>{switch(el.dataset.uxTool){case'in':zoom(1.25);break;case'out':zoom(.8);break;case'fit':autoFit=false;fit(true);break;case'reset':layout();save();edges();autoFit=true;fit();break;case'lock':locked=!locked;reflectLock();break;}});
 const observer=new ResizeObserver(()=>{if(!root.contains(viewport)||!viewport.clientWidth||!viewport.clientHeight)return;if(autoFit)fit();else transform();});observer.observe(viewport);uxCanvases.set(root,{signature,layoutSignature,repository:activeRepository,viewport,observer,snapshot:()=>({scale,tx,ty,locked,autoFit,selectedKey,mapOpen:!mapPanel.hidden,positions:Object.fromEntries(keys.map(k=>[k,{...pos[k]}]))}),showMap});reflectLock();showMap(retained?.mapOpen??(document.documentElement.dataset.graphMap==='on'));if(retained?.selectedKey&&keys.includes(retained.selectedKey))select(retained.selectedKey);else edges();if(autoFit)fit();else transform();if(focusedNode&&els.has(focusedNode))els.get(focusedNode).focus({preventScroll:true});else if(focusedTool)[...root.querySelectorAll('[data-ux-tool]')].find(el=>el.dataset.uxTool===focusedTool)?.focus({preventScroll:true});else if(focusedClass)root.querySelector('.'+focusedClass)?.focus({preventScroll:true});
}


// SOURCE: frontend/07-pipeline-studio.js
// V10: saved, immutable DAG definitions and local execution journal.
let studioDraft=[{key:'routing',after:[]},{key:'gates',after:['routing']},{key:'runner',after:['routing']}],studioData=null,studioLibrary=[],studioBusy=false,studioLoading=false;
const studioLabel=k=>evidenceDefs[k]?.[0]||({'revision':'Revision fence','fence':'Final fence'}[k]||k);
function studioOrder(nodes){const p=analyzePipeline(nodes);return p.valid?p.layers:null;}
function studioGraph(){const analysis=analyzePipeline(studioDraft),layers=analysis.valid?analysis.layers:null;set('studioStages',String(studioDraft.length));uxDrawGraph($('studioGraph'),studioDraft,layers,'draft');$('studioSave').disabled=studioBusy||!layers||!$('studioName').value.trim();studioRenderIntelligence(analysis);}
function studioRenderIntelligence(analysis){
 const root=$('studioIntelligence');
 if(!analysis.valid){root.innerHTML=`<p class="small">${esc(analysis.reason)}</p>`;return;}
 const labels=keys=>keys.map(studioLabel).map(esc).join(' → '),critical=new Set(analysis.chains.flat());
 const impact=analysis.impact.map(x=>`<tr><td>${esc(studioLabel(x.key))}${critical.has(x.key)?' <span class="pi-tag">Longest chain</span>':''}</td><td>${x.upstream.length?labels(x.upstream):'None'}</td><td>${x.downstream.length?labels(x.downstream):'None'}</td></tr>`).join('');
 root.innerHTML=`<div class="pi-metrics"><div><span>Checks</span><b>${studioDraft.length}</b></div><div><span>Prerequisites</span><b>${analysis.links}</b></div><div><span>Dependency depth</span><b>${analysis.depth}</b></div></div><p class="small">Longest unweighted prerequisite chain${analysis.chains.length===1?'':'s'} (selected checks only)</p><div class="pi-chains">${analysis.chains.map(c=>`<div>${ico('workflow')}<span>${labels(c)}</span></div>`).join('')}</div><p class="small">Actual checks run sequentially. No duration-based critical path or execution speedup is inferred. Identity fences are required separately.</p><div class="tablewrap"><table class="v8evidence"><thead><tr><th>Check</th><th>Upstream checks</th><th>Downstream impact</th></tr></thead><tbody>${impact}</tbody></table></div>`;
 $('studioGraph').querySelectorAll('.ux-node').forEach(el=>el.classList.toggle('pi-critical',critical.has(el.dataset.key)));
}
function studioRenderComparison(e){
 const p=studioData?.plans?.find(p=>p.id===e?.planId),root=$('studioComparison'),c=comparePipelineEvidence(p?.nodes,e);
 if(!c){root.textContent=e?'Saved topology unavailable or invalid; comparison cannot be established.':'Select a record to compare saved checks with returned evidence.';return;}
 const labels=keys=>keys.map(studioLabel).map(esc).join(', ');
 root.innerHTML=`<div class="pi-metrics"><div><span>Reported passed</span><b>${c.counts.passed}/${c.expected}</b></div><div><span>Not observed</span><b>${c.counts['not observed']}</b></div><div><span>Failed / blocked</span><b>${c.counts.failed} / ${c.counts.blocked}</b></div></div><p class="small">Report identity: ${esc(c.identity)} · Unavailable: ${c.counts.unavailable} · Ambiguous: ${c.counts.ambiguous} · Unexpected rows: ${c.unexpected}</p><p class="small">${c.complete?'All expected checks and fences reported passed for this recorded identity.':'Full passing evidence is not established.'} Historical evidence is not release approval.</p>${c.inconsistencies.length?`<p class="pi-warning">Inconsistent reported pass with unpassed prerequisite or revision fence: ${labels(c.inconsistencies)}.</p>`:''}<div class="tablewrap"><table class="v8evidence"><thead><tr><th>Saved check</th><th>Recorded state</th><th>Direct prerequisites not passed</th><th>All upstream checks not passed</th></tr></thead><tbody>${c.checks.map(x=>`<tr><td>${esc(studioLabel(x.key))}</td><td>${esc(x.state)}</td><td>${x.unmet.length?labels(x.unmet):'None'}</td><td>${x.upstreamNotPassed.length?labels(x.upstreamNotPassed):'None'}</td></tr>`).join('')}</tbody></table></div>`;
}
function renderStudioDraft(){const keys=Object.keys(evidenceDefs);$('studioNodes').innerHTML=keys.map(k=>{const n=studioDraft.find(n=>n.key===k);return `<div class="studioNode"><label class="studioNodeHead"><input type="checkbox" data-studio-key="${k}" ${n?'checked':''}>${esc(studioLabel(k))}</label><p class="small">${esc(evidenceDefs[k][1])}</p>${n?`<div class="small">Requires successful:</div><div class="studioDeps">${studioDraft.filter(x=>x.key!==k).map(x=>`<label><input type="checkbox" data-studio-node="${k}" data-studio-dep="${x.key}" ${n.after.includes(x.key)?'checked':''}>${esc(studioLabel(x.key))}</label>`).join('')||'No other stages selected'}</div>`:''}</div>`;}).join('');$('studioNodes').querySelectorAll('[data-studio-key]').forEach(el=>el.onchange=()=>{const k=el.dataset.studioKey;if(el.checked)studioDraft.push({key:k,after:[]});else{studioDraft=studioDraft.filter(n=>n.key!==k);for(const n of studioDraft)n.after=n.after.filter(d=>d!==k);}renderStudioDraft();$('studioNodes').querySelector(`[data-studio-key="${k}"]`)?.focus({preventScroll:true});});$('studioNodes').querySelectorAll('[data-studio-dep]').forEach(el=>el.onchange=()=>{const n=studioDraft.find(n=>n.key===el.dataset.studioNode);n.after=el.checked?[...n.after,el.dataset.studioDep]:n.after.filter(k=>k!==el.dataset.studioDep);studioGraph();});studioGraph();}
function studioTarget(){return runs.find(r=>`${r.id}:${r.run_attempt}`===$('studioRun').value&&/^[a-f0-9]{40}$/.test(r.head_sha||''));}
function studioSelected(){return studioData?.plans?.find(p=>p.id===$('studioSaved').value);}
function studioControls(){const r=studioTarget(),p=studioSelected();set('studioSha',r?r.head_sha:'Choose an observed run after sync.');set('studioSavedNote',p?`Execution uses saved definition: ${p.name} · ${p.nodes.map(n=>studioLabel(n.key)+(n.after.length?' after '+n.after.map(studioLabel).join(', '):'')).join(' | ')}`:'Select a saved definition to execute.');const needs=!!p?.nodes.some(n=>n.key==='archive');$('studioArtifactRow').hidden=!needs;const sel=$('studioArtifact'),old=sel.value;const options=studioLibrary.filter(a=>a.commit_sha===r?.head_sha&&/^[a-f0-9]{64}$/.test(a.id));const html=options.length?options.map(a=>`<option value="${esc(a.id)}">${esc(a.id.slice(0,18))} · ${gib(a.bytes)}</option>`).join(''):'<option value="">No matching archive</option>';if(sel.innerHTML!==html){sel.innerHTML=html;if(options.some(a=>a.id===old))sel.value=old;}const readiness=pipelineReadiness({nodes:p?.nodes,run:r,stale,observedAt:lastOverviewAt,archiveId:sel.value,archives:studioLibrary,busy:studioBusy,loading:studioLoading});$('studioExecute').disabled=!readiness.ready;const readyText=readiness.ready?'Ready to request read-only verification. Not a passing result or deployment approval.':readiness.reasons.join(' ');if($('studioReadiness').textContent!==readyText)set('studioReadiness',readyText);$('studioLoad').disabled=studioBusy||!p;$('studioRemove').disabled=studioBusy||!p||!!studioData?.executions?.some(e=>e.planId===p.id);$('studioRefresh').disabled=studioBusy||studioLoading;}
function studioRecord(){const e=studioData?.executions?.find(x=>x.id===$('studioJournal').value);$('studioExport').disabled=!e?.report;set('studioRecord',e?`${e.state.replaceAll('_',' ')} · run #${e.target.id} · attempt ${e.target.attempt} · ${e.target.sha.slice(0,12)} · ${date(e.started)}`:'No recorded execution selected.');const rows=Array.isArray(e?.report?.rows)?e.report.rows.filter(x=>x&&typeof x==='object'):[];const query=$('uxEvidenceSearch').value.trim().toLowerCase(),filter=$('uxEvidenceFilter').value;const visible=rows.filter(x=>(filter==='all'||x.state===filter)&&[studioLabel(x.key),x.state,x.detail].some(v=>String(v??'').toLowerCase().includes(query)));set('uxEvidenceCount',e?`${visible.length} of ${rows.length} recorded stages`:'No record');$('studioRows').innerHTML=visible.map(x=>`<tr><td>${esc(studioLabel(x.key))}</td><td><span class="status ${x.state==='passed'?'green':x.state==='failed'?'red':'amber'}">${ico(({passed:'checkcircle',failed:'fail',blocked:'skip',unavailable:'info'})[x.state]||'pending')}${esc(x.state)}</span></td><td>${esc(x.detail)}<div class="small">${esc(date(x.observedAt))}</div></td></tr>`).join('')||`<tr><td colspan="3">${rows.length?'No matching recorded stages.':e?'Unconfirmed or incomplete operation; no success recorded.':'No evidence selected.'}</td></tr>`;uxRenderRecorded(e);studioRenderComparison(e);}

async function loadStudio(preferredPlan,preferredExec){if(studioLoading||studioBusy)return;studioLoading=true;studioControls();try{await update(true);const [data,lib]=await Promise.all([get('/api/pipelines'),get('/api/local-delivery').catch(()=>null)]);if(!Array.isArray(data.plans)||!Array.isArray(data.executions))throw Error('Pipeline library unavailable');studioData=data;studioLibrary=Array.isArray(lib?.releases)?lib.releases:[];set('studioPlans',String(data.plans.length));set('studioExecutions',String(data.executions.length));for(const [el,rows,old] of [[$('studioSaved'),data.plans.map(p=>[p.id,p.name]),preferredPlan||$('studioSaved').value],[$('studioJournal'),data.executions.map(e=>[e.id,`${e.state} · #${e.target.id} · ${date(e.started)}`]),preferredExec||$('studioJournal').value],[$('studioRun'),runs.filter(r=>Number.isSafeInteger(r.run_attempt)&&/^[a-f0-9]{40}$/.test(r.head_sha||'')).map(r=>[`${r.id}:${r.run_attempt}`,`#${r.id} · attempt ${r.run_attempt} · ${r.head_branch||''}`]),$('studioRun').value]]){el.innerHTML='<option value="">Choose…</option>'+rows.map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join('');if(rows.some(([id])=>id===old))el.value=old;}studioRecord();}catch(e){studioData=null;studioRecord();for(const id of ['studioSaved','studioJournal','studioRun'])$(id).innerHTML='<option value="">Unavailable</option>';set('studioPlans','—');set('studioExecutions','—');set('studioStatus',e.message);}finally{studioLoading=false;studioControls();}}
async function studioPost(body){const r=await fetch('/api/pipelines',{method:'POST',headers:{'X-RepX-Monitor':'1','Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(180000)}),v=await safeJson(r);if(!r.ok)throw Error(v.error||'Pipeline operation rejected');return v;}
$('studioName').oninput=studioGraph;$('studioRefresh').onclick=()=>loadStudio();$('studioNew').onclick=()=>{$('studioName').value='';studioDraft=[];renderStudioDraft();};$('studioSaved').onchange=studioControls;$('studioRun').onchange=studioControls;$('studioArtifact').onchange=studioControls;$('studioJournal').onchange=()=>{$('uxEvidenceSearch').value='';$('uxEvidenceFilter').value='all';studioRecord();};$('uxEvidenceSearch').oninput=studioRecord;$('uxEvidenceFilter').onchange=studioRecord;
$('studioLoad').onclick=()=>{const p=studioSelected();if(!p)return;$('studioName').value=p.name;studioDraft=p.nodes.map(n=>({key:n.key,after:[...n.after]}));renderStudioDraft();set('studioDraftNote','Loaded as a new draft; original definition remains unchanged.');};
$('studioSave').onclick=async()=>{if(studioBusy)return;studioBusy=true;studioGraph();let saved;try{saved=await studioPost({action:'save',plan:{name:$('studioName').value,nodes:studioDraft}});set('studioDraftNote','Definition saved. Changes require a new saved definition.');}catch(e){set('studioDraftNote',e.message);}finally{studioBusy=false;studioGraph();if(saved)await loadStudio(saved.id);}};
$('studioRemove').onclick=async()=>{const p=studioSelected();if(!p||studioBusy)return;const ok=await openActionDialog({title:'Remove pipeline definition',message:`Remove unused local definition "${p.name}"?`,confirmLabel:'Remove definition',danger:true});if(!ok)return;studioBusy=true;try{await studioPost({action:'remove',planId:p.id});set('studioStatus','Unused definition removed.');}catch(e){set('studioStatus',e.message);}finally{studioBusy=false;await loadStudio();}};
$('studioExecute').onclick=async()=>{const r=studioTarget(),p=studioSelected();if(!p||!r||$('studioExecute').disabled)return;studioBusy=true;studioControls();set('studioStatus','Inspecting saved definition against fresh GitHub evidence…');let result;try{result=await studioPost({action:'run',planId:p.id,target:{id:r.id,attempt:r.run_attempt,sha:r.head_sha,archiveId:$('studioArtifact').value}});set('studioStatus',result.state==='checks_passed'?'Selected checks passed · not release approval.':'Review required · inspect recorded results.');}catch(e){set('studioStatus',e.message+' · inspect the journal before repeating.');}finally{studioBusy=false;await loadStudio(p.id,result?.id);}};
$('studioExport').onclick=()=>{const e=studioData?.executions?.find(x=>x.id===$('studioJournal').value);if(!e?.report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(e,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`pipeline-${e.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
renderStudioDraft();studioControls();foregroundPoll(()=>{if(currentView==='designer')studioControls();},1000);


// SOURCE: frontend/08-deployment-core.js
// Deployment control is disabled unless the operator starts the dedicated local launcher.
let deployData=null,deployLoading=false,deployPending=false,deployLastPhrase='';
function deployTarget(){const d=deployData,k=$('deployKind').value;if(!d?.available)return null;return k==='activate'?d.staged:k==='rollback'?d.pointer?.previous_id:d.pointer?.current_id;}
function deployControls(){const d=deployData,k=$('deployKind').value,target=deployTarget(),valid=typeof target==='string'&&/^[a-f0-9]{64}$/.test(target);const phrase=valid?k.toUpperCase()+' '+target:'';const fence=JSON.stringify([phrase,!!d?.available,!!d?.ready,!!d?.busy,d?.pointer?.generation,d?.pointer?.current_id,d?.pointer?.previous_id,d?.staged,d?.serving?.id,d?.serving?.sha,!!session?.deployment]);if(fence!==deployLastPhrase){$('deployConfirm').value='';deployLastPhrase=fence;}set('deployTarget',valid?'Archive '+target.slice(0,16)+'…':'No eligible archive for this operation.');set('deployPhrase',phrase||'Select an eligible operation.');$('deployExecute').disabled=deployLoading||deployPending||!session?.deployment||!d?.available||!d?.ready||d.busy||!Number.isSafeInteger(d.pointer?.generation)||!valid||$('deployConfirm').value!==phrase||(k==='stop'&&!d.serving)||(k==='resume'&&!!d.serving)||(k==='activate'&&target===d.pointer?.current_id);$('deployOpen').hidden=!d?.serving;if(dpReady&&currentView==='deployment')dpRender();}
async function loadDeployment(){if(deployLoading||deployPending)return;deployLoading=true;deployControls();try{const d=await get('/api/deployment');deployData=d;set('deployHealth',!d.available?'Locked':!d.ready?'Unavailable':d.serving?'Serving':d.busy?'Validating':'Stopped');set('deployEndpoint',d.available?'127.0.0.1:8791 · local only':'Use the dedicated deployment launcher');set('deploySha',d.serving?.sha?.slice(0,12)||'—');set('deployFiles',d.serving?`${Number(d.serving.files)} files · ${(d.serving.bytes/1048576).toFixed(1)} MiB`:'No active preview');set('deployGeneration',d.available?String(d.pointer.generation):'—');set('deployStaged',d.staged||'—');set('deployCurrent',d.pointer?.current_id||'—');set('deployPrevious',d.pointer?.previous_id||'—');if(d.error)set('deployResult',d.error);else if(!d.available)set('deployResult','Start-CI-Deployment.cmd enables this isolated target.');else if($('deployResult').textContent.startsWith('Launch Start-CI-Deployment')||$('deployResult').textContent.startsWith('Start-CI-Deployment')||$('deployResult').textContent==='Local deployment connection unavailable.')set('deployResult',session?.deployment?'Local deployment controls enabled. Confirm the exact archive before executing.':'Local deployment controls locked.');}catch{deployData=null;set('deployHealth','Unavailable');set('deployEndpoint','Local connection unavailable');set('deploySha','—');set('deployFiles','Not observed');set('deployGeneration','—');set('deployStaged','—');set('deployCurrent','—');set('deployPrevious','—');set('deployResult','Local deployment connection unavailable.');}finally{deployLoading=false;deployControls();if(typeof v15RenderDeployNote==='function')v15RenderDeployNote();}}
$('deployRefresh').onclick=loadDeployment;$('deployKind').onchange=deployControls;$('deployConfirm').oninput=deployControls;
$('deployExecute').onclick=async()=>{if($('deployExecute').disabled)return;const kind=$('deployKind').value,id=deployTarget(),generation=deployData.pointer.generation,confirm=$('deployConfirm').value;deployPending=true;deployControls();try{const r=await fetch('/api/deployment',{method:'POST',headers:{'X-RepX-Monitor':'1','X-RepX-Session':session.nonce,'Content-Type':'application/json'},body:JSON.stringify({kind,id,generation,confirm}),signal:AbortSignal.timeout(15000)}),v=await safeJson(r);if(!r.ok)throw Error(v.error||'Request rejected');$('deployConfirm').value='';set('deployResult','Operation accepted. Inspect journal for the actual outcome.');}catch(e){set('deployResult',e.message+' · inspect journal before repeating.');}finally{deployPending=false;await loadDeployment();}};
foregroundPoll(()=>{if(currentView==='deployment')loadDeployment();},3000);


// SOURCE: frontend/09-mission-control.js
// Mission Control reads only existing observed state and existing local telemetry endpoints.
function uxRenderMission(){
 const root=$('uxActivity');if(!root)return;
 const activeRank=r=>r?.status==='in_progress'?0:['queued','waiting','pending','requested'].includes(r?.status)?1:2;
 const ordered=[...runs].sort((a,b)=>activeRank(a)-activeRank(b)||(Date.parse(b.updated_at)||0)-(Date.parse(a.updated_at)||0)).slice(0,5);
 const note=!lastOverviewAt?'Awaiting GitHub observations':stale?'Last observation · stale':'Latest observed updates · '+date(lastOverviewAt);
 set('uxActivityNote',note);const focused=document.activeElement?.closest('#uxActivity [data-ux-run]')?.dataset.uxRun;
 root.innerHTML=ordered.length?ordered.map(r=>`<button type="button" data-ux-run="${Number(r.id)}"><i class="dot ${sm(code(r))[0]}"></i><span><b>${esc(r.display_title||r.name||'Workflow run')}</b><small>${esc(sm(code(r))[2])} · ${esc(r.head_branch||'Unknown branch')} · #${Number(r.id)}</small></span><small>${esc(date(r.updated_at))}</small></button>`).join(''):'<p class="empty">No observed runs.</p>';
 root.querySelectorAll('[data-ux-run]').forEach(el=>el.onclick=()=>{selectRun(Number(el.dataset.uxRun),true);changeView('pipeline');});if(focused&&/^\d+$/.test(focused))root.querySelector(`[data-ux-run="${focused}"]`)?.focus({preventScroll:true});
 const r=runs.find(x=>x.id===selected);set('uxRunNote',r?`${stale?'Stale · ':''}#${r.id} · attempt ${r.run_attempt||1} · ${sm(code(r))[2]}`:'No run selected');set('uxRunnerNote',!Array.isArray(runners)?'Runner inventory unavailable':`${stale?'Stale · ':''}${runners.filter(x=>x.status==='online').length} online / ${runners.length} observed`);
}
function uxRenderResources(data){
 const h=data?.host||{},disk=data?.drive||{};
 for(const [id,value] of [['uxCpu',h.cpuPercent],['uxMemory',percentUsed(h.totalBytes,h.freeBytes)],['uxDisk',percentUsed(disk.totalBytes,disk.freeBytes)]]){const ok=finite(value)&&value<=100;set(id,ok?value.toFixed(1)+'%':'—');const bar=$(id+'Bar');bar.hidden=!ok;if(ok)bar.value=value;else bar.removeAttribute('value');}
 const gt=data?.guestTelemetry,adm=data?.admission;const vmSummary=gt?.state==='available'?` · VM RAM ${gib(gt.ramUsedBytes)}/${gib(gt.ramTotalBytes)} (${gib(gt.ramAvailableBytes)} free) · Swap ${gib(gt.swapUsedBytes)}/${gib(gt.swapTotalBytes)} · Runner ${gt.runnerService} · OOM ${gt.oomEvents} · Admission ${adm?.status||'unknown'}`:'';
 set('uxResourceNote',(data?.observedAt?'Local sample · '+date(data.observedAt):'Local measurements unavailable')+vmSummary);$('uxTrend').replaceChildren(...[...$('resourceChart').childNodes].map(n=>n.cloneNode(true)));anRenderResource(data);
}
$('uxPrimary').hidden=!primaryScope;$('uxResources').hidden=!primaryScope;$('uxAssurance').hidden=!primaryScope;
$('uxOpenStudio').onclick=()=>changeView('designer');$('uxHistory').onclick=()=>changeView('history');$('uxInfra').onclick=()=>changeView('infrastructure');$('uxRunEvidence').onclick=()=>changeView('pipeline');$('uxRunnerEvidence').onclick=()=>changeView('runners');$('uxAssurance').onclick=()=>changeView('assurance');
if(primaryScope){const mission=[{key:'routing',after:[]},{key:'gates',after:['routing']},{key:'runner',after:['routing']},{key:'archive',after:['gates']}];uxDrawGraph($('uxMissionGraph'),mission,studioOrder(mission),'mission');loadInfra();}uxRenderMission();

function uxRenderRecorded(e){
 const root=$('uxRecordedGraph');const plan=studioData?.plans?.find(p=>p.id===e?.planId);const layers=Array.isArray(plan?.nodes)?studioOrder(plan.nodes):null;
 if(!e||!layers){const previous=uxCanvases.get(root);previous?.observer.disconnect();uxCanvases.delete(root);root.replaceChildren();root.hidden=true;set('uxRecordedNote',e?'Saved topology unavailable. See the recorded evidence table.':'Select a record to inspect its saved topology and evidence.');return;}
 root.hidden=false;set('uxRecordedNote',`Recorded run #${e.target.id} · attempt ${e.target.attempt} · ${date(e.started)} · ${e.state.replaceAll('_',' ')}. This historical report is not current release approval.`);const comparison=comparePipelineEvidence(plan.nodes,e);const graphRows=comparison.stages.filter(x=>x.state!=='not observed').map(x=>x.state==='ambiguous'?{key:x.key,state:'ambiguous',detail:'Multiple or invalid recorded rows; no result inferred.'}:e.report.rows.find(r=>r?.key===x.key));uxDrawGraph(root,plan.nodes,layers,'record',{...e,report:{...e.report,rows:graphRows}});
}


// SOURCE: frontend/10-live-pipeline.js
// Premium UX phase 2: reported job steps; no cross-job dependency inference.
function renderLiveWorkspace(){
 if(currentView!=='pipeline')return;
 const root=$('liveGraph'),picker=$('liveJobPicker'),run=runs.find(x=>x.id===selected),fresh=!!run&&!!detailObservedAt&&!stale&&!detailError;
 const valid=fresh&&Array.isArray(jobs)?jobs.filter(j=>Number.isSafeInteger(j.id)):[];
 const identity=run?`${run.id}:${selectedAttempt}`:'';
 if(picker.dataset.identity!==identity){picker.dataset.identity=identity;picker.value='';picker.dataset.signature='';$('liveStepSearch').value='';$('liveStepFilter').value='all';}
 const old=picker.value,signature=JSON.stringify(valid.map(j=>[j.id,j.name]));
 if(picker.dataset.signature!==signature){picker.dataset.signature=signature;picker.replaceChildren(...(valid.length?valid.map(j=>new Option(j.name||`Job #${j.id}`,String(j.id))):[new Option('No fresh job evidence','')]));if(valid.some(j=>String(j.id)===old))picker.value=old;}
 picker.disabled=!valid.length;const job=valid.find(j=>String(j.id)===picker.value),all=valid.flatMap(j=>Array.isArray(j.steps)?j.steps:[]),complete=all.filter(s=>s.status==='completed');
 set('liveJobCount',fresh?String(valid.length):'—');set('liveStepCount',fresh&&all.length?`${complete.length}/${all.length}`:'—');set('liveFailureCount',fresh?String(all.filter(s=>failures.has(s.conclusion)).length):'—');set('liveActiveCount',fresh?String(all.filter(s=>s.status==='in_progress').length):'—');
 set('liveEvidenceState',fresh?`Run #${run.id} · attempt ${selectedAttempt} · observed ${date(detailObservedAt)}${detailTruncated?' · partial job list':''}`:'Fresh job evidence unavailable. Refresh or select an observed run.');
 const list=Array.isArray(job?.steps)?job.steps:[];
 $('liveInspectLog').disabled=!job||job.status!=='completed'||!fresh;
 if(!list.length){uxCanvases.get(root)?.observer.disconnect();uxCanvases.delete(root);root.innerHTML='<div class="empty">No fresh reported steps for this job. No execution sequence inferred.</div>';}
 else{
 const shown=list.slice(0,48),nodes=shown.map((s,i)=>({key:`s${i}`,after:i?[`s${i-1}`]:[]}));
 const items=shown.map((s,i)=>{const [css,icon,status]=sm(code(s));const end=s.status==='completed'?s.completed_at:s.status==='in_progress'?detailObservedAt:null;const elapsed=s.started_at&&end?fmt(d(s.started_at,end)):'—';return {key:`s${i}`,name:String(s.name||`Step ${i+1}`),status,icon,css,color:({green:'var(--green)',red:'var(--red)',blue:'var(--blue)',amber:'var(--amber)',muted:'var(--muted)'})[css]||'var(--muted)',description:`${job.name||'Job'} · reported step ${s.number??i+1} · ${status} · elapsed ${elapsed} · started ${date(s.started_at)} · ended ${date(s.completed_at)}. Sequence is reported order, not a dependency claim.`};});
 uxDrawGraph(root,nodes,[nodes.map(n=>n.key)],'live',null,{identity:`${identity}:${job.id}`,items});}
 set('liveGraphNote',job?`${job.name} · ${Math.min(list.length,48)} of ${list.length} reported steps visualized. Connectors show order within this job only.`:'Choose an observed job to inspect its sequence.');
 const q=$('liveStepSearch').value.trim().toLowerCase(),f=$('liveStepFilter').value;
 const rows=list.map((s,i)=>({s,i})).filter(({s})=>(f==='all'||(f==='failure'?failures.has(s.conclusion):code(s)===f))&&[s.name,sm(code(s))[2]].some(x=>String(x||'').toLowerCase().includes(q)));
 set('liveStepMatches',`${rows.length} of ${list.length} reported steps`);
 $('liveStepRows').innerHTML=rows.length?rows.map(({s,i})=>{const end=s.status==='completed'?s.completed_at:s.status==='in_progress'?detailObservedAt:null;return `<tr><td data-label="#" class="mono">${esc(s.number??i+1)}</td><td data-label="Step">${esc(s.name||'Unnamed step')}</td><td data-label="Status">${badge(code(s))}</td><td data-label="Started">${esc(date(s.started_at))}</td><td data-label="Elapsed" class="mono">${s.started_at&&end?fmt(d(s.started_at,end)):'—'}</td></tr>`;}).join(''):'<tr><td colspan="5" class="muted">No matching fresh step evidence.</td></tr>';
}
$('liveJobPicker').onchange=renderLiveWorkspace;$('liveStepSearch').oninput=renderLiveWorkspace;$('liveStepFilter').onchange=renderLiveWorkspace;
$('liveInspectLog').onclick=()=>{const id=$('liveJobPicker').value;if($('liveInspectLog').disabled||!Array.from($('logJob').options).some(o=>o.value===id))return;$('logJob').value=id;$('logJob').dispatchEvent(new Event('change'));$('logJob').focus();};
$('liveLogTop').onclick=()=>{$('logOutput').scrollTop=0;};$('liveLogBottom').onclick=()=>{$('logOutput').scrollTop=$('logOutput').scrollHeight;};
$('liveJumpError')?.addEventListener('click',()=>{
 const pre=$('logOutput');if(!loadedLog||!pre)return;
 const lines=(pre.textContent||'').split('\n');
 const idx=lines.findIndex(l=>/(?:error:|failed|exception|assert|fatal|err!|ERR_)/i.test(l));
 if(idx<0){set('logMatches','No matching failure marker in visible log lines.');return;}
 const ratio=lines.length>1?idx/(lines.length-1):0;
 pre.scrollTop=Math.max(0,Math.floor(ratio*Math.max(0,pre.scrollHeight-pre.clientHeight)));
 pre.focus({preventScroll:true});
 set('logMatches',`Jumped near line ${idx+1} of ${lines.length}`);
});
$('liveCopyLog')?.addEventListener('click',async()=>{
 if(!loadedLog)return;
 try{await navigator.clipboard.writeText(loadedLog);set('logMatches','Copied server-redacted log excerpt to clipboard.');}
 catch{set('logMatches','Clipboard unavailable; select text inside console to copy.');}
});


// SOURCE: frontend/11-analytics.js
// Premium UX phase 3: bounded repository sample, never inferred historical coverage.
let anSelected=null,anSelectedDay=null,anSample=[];
const anClass=r=>r.status!=='completed'?'active':r.conclusion==='success'?'success':failures.has(r.conclusion)?'failure':'other';
const anElapsed=r=>r.status==='completed'&&r.run_started_at&&r.updated_at?d(r.run_started_at,r.updated_at):null;
const anKey=r=>`${r.id}:${validAttempt(r)}`;
const anPercent=(n,total)=>total?Math.round(n/total*100)+'%':'—';
function anCounts(rows){return {success:rows.filter(r=>anClass(r)==='success').length,failure:rows.filter(r=>anClass(r)==='failure').length,other:rows.filter(r=>anClass(r)==='other').length};}
function anSelect(key){anSelected=anSample.find(r=>anKey(r)===key&&anElapsed(r)!==null)||null;const r=anSelected;set('anPoint',r?`#${r.id} · attempt ${validAttempt(r)} · ${r.display_title||r.name||'Workflow'} · ${sm(code(r))[2]} · ${fmt(anElapsed(r))} · ${date(r.updated_at)}`:'Select a plotted run for exact evidence.');$('anInspect').disabled=!r;document.querySelectorAll('#anTrend [data-an-point]').forEach(el=>el.setAttribute('aria-pressed',String(!!r&&el.dataset.anPoint===anKey(r))));}
function anOpen(r){if(!r||stale||!runs.some(x=>anKey(x)===anKey(r)))return;selectRun(r.id,true);changeView('pipeline');}
function anRenderRows(){const q=$('anSearch').value.trim().toLowerCase(),f=$('anStatus').value,sort=$('anSort').value;const data=anSample.filter(r=>(f==='all'||anClass(r)===f)&&[r.id,validAttempt(r),r.name,r.display_title,r.head_branch,r.head_sha].join(' ').toLowerCase().includes(q));if(sort!=='new')data.sort((a,b)=>{const x=anElapsed(a),y=anElapsed(b);return x===null?y===null?0:1:y===null?-1:sort==='slow'?y-x:x-y;});const focus=document.activeElement?.dataset.anRun;set('anMatches',lastOverviewAt&&!stale?`${data.length} of ${anSample.length} sampled runs`:'Awaiting fresh observations');$('anRows').innerHTML=data.length?data.map(r=>`<tr><td><b>${esc(r.display_title||r.name||'Workflow')}</b><div class="small mono">#${r.id} · attempt ${validAttempt(r)}</div></td><td>${esc(r.head_branch||'—')}<div class="small mono">${esc(r.head_sha?.slice(0,8)||'—')}</div></td><td>${badge(code(r))}</td><td class="mono">${fmt(anElapsed(r))}</td><td>${esc(date(r.updated_at))}</td><td><button type="button" class="btn" data-an-run="${anKey(r)}" aria-label="Inspect run ${r.id} attempt ${validAttempt(r)}">${ico('arrow')} Inspect</button></td></tr>`).join(''):`<tr><td colspan="6" class="empty">${stale||!lastOverviewAt?'Fresh observations unavailable.':'No matching observed runs.'}</td></tr>`;for(const el of $('anRows').querySelectorAll('[data-an-run]')){el.onclick=()=>anOpen(anSample.find(r=>anKey(r)===el.dataset.anRun));if(el.dataset.anRun===focus)el.focus({preventScroll:true});}}
function anRender(){if(currentView!=='analytics')return;const fresh=!!lastOverviewAt&&!stale,anchor=Date.parse(lastOverviewAt),valid=fresh&&Array.isArray(runs)?runs.filter(r=>Number.isSafeInteger(r.id)&&r.id>0&&validAttempt(r)!==null):[],dropped=fresh&&Array.isArray(runs)?runs.length-valid.length:0;const ordered=[...new Map(valid.map(r=>[anKey(r),r])).values()].sort((a,b)=>(Date.parse(b.updated_at)||0)-(Date.parse(a.updated_at)||0));const names=[...new Set(ordered.map(r=>String(r.name||'Unknown workflow')))].sort();const picker=$('anWorkflow'),old=picker.value,signature=JSON.stringify(names);if(picker.dataset.signature!==signature){picker.dataset.signature=signature;picker.replaceChildren(new Option('All workflows',''),...names.map(n=>new Option(n,n)));if(names.includes(old))picker.value=old;}
 const range=$('anRange').value;anSample=ordered.filter(r=>!picker.value||String(r.name||'Unknown workflow')===picker.value).filter(r=>range==='all'||(Number.isFinite(Date.parse(r.updated_at))&&Date.parse(r.updated_at)>=anchor-Number(range)*86400000&&Date.parse(r.updated_at)<=anchor));aiRenderComparison(valid.filter(r=>!picker.value||String(r.name||'Unknown workflow')===picker.value).filter(r=>range==='all'||(Number.isFinite(Date.parse(r.updated_at))&&Date.parse(r.updated_at)>=anchor-Number(range)*86400000&&Date.parse(r.updated_at)<=anchor)),lastOverviewAt,fresh);const completed=anSample.filter(r=>r.status==='completed'),counts=anCounts(completed),durations=completed.map(anElapsed).filter(Number.isFinite).sort((a,b)=>a-b),median=durations.length?(durations[Math.floor((durations.length-1)/2)]+durations[Math.ceil((durations.length-1)/2)])/2:null,p90=durations.length?durations[Math.ceil(.9*durations.length)-1]:null;
 set('anSource',fresh?`${activeRepository} · observed ${date(lastOverviewAt)} · ${ordered.length} available runs (bounded sample${dropped?`, ${dropped} excluded without valid attempt`:''})`:'Fresh GitHub observations unavailable. Charts and figures cleared.');set('anCount',fresh?anSample.length:'—');set('anCountNote',fresh?`${completed.length} completed · ${anSample.length-completed.length} not completed`:'Awaiting observations');set('anSuccess',anPercent(counts.success,completed.length));set('anSuccessNote',fresh?`${counts.success} of ${completed.length} completed`:'Completed runs only');set('anMedian',fmt(median));set('anP90',fmt(p90));set('anDurationNote',fresh?`${durations.length} of ${completed.length} completed timed`:'Valid completed timestamps');
 const plotted=completed.filter(r=>Number.isFinite(anElapsed(r))).reverse(),root=$('anTrend'),focused=document.activeElement?.dataset.anPoint;
 if(plotted.length){const W=640,H=212,L=52,R=620,T=16,B=177,max=Math.max(60,...durations),top=Math.ceil(max/60)*60,x=i=>plotted.length===1?(L+R)/2:L+(R-L)*i/(plotted.length-1),y=v=>B-(B-T)*v/top,coords=plotted.map((r,i)=>`${x(i).toFixed(2)},${y(anElapsed(r)).toFixed(2)}`),grid=[0,.25,.5,.75,1].map(f=>`<line class="an-gridline" x1="${L}" x2="${R}" y1="${y(top*f)}" y2="${y(top*f)}"/><text x="${L-7}" y="${y(top*f)+4}" text-anchor="end">${Math.round(top*f/6)/10}m</text>`).join('');root.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Elapsed duration by chronological sample order; select a point for exact run evidence">${grid}${plotted.length>1?`<polygon class="an-area" points="${L},${B} ${coords.join(' ')} ${R},${B}"/><polyline class="an-line" points="${coords.join(' ')}"/>`:''}${plotted.map((r,i)=>`<g class="an-point" role="button" tabindex="0" data-an-point="${anKey(r)}" aria-label="Run ${r.id}, attempt ${validAttempt(r)}, ${esc(sm(code(r))[2])}, ${fmt(anElapsed(r))}" aria-pressed="false"><title>${esc(r.display_title||r.name||'Workflow')} · ${fmt(anElapsed(r))}</title><circle cx="${x(i)}" cy="${y(anElapsed(r))}" r="5" fill="${anClass(r)==='success'?'#53d9ac':anClass(r)==='failure'?'#ff8796':'#9baec5'}"/></g>`).join('')}<text x="${L}" y="199">Oldest sampled</text><text x="${R}" y="199" text-anchor="end">Newest sampled</text></svg>`;for(const el of root.querySelectorAll('[data-an-point]')){el.onclick=()=>anSelect(el.dataset.anPoint);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();anSelect(el.dataset.anPoint);}};if(el.dataset.anPoint===focused)el.focus({preventScroll:true});}}
 else root.innerHTML='<p class="empty">No measured completed durations in this sample.</p>';anSelect(anSelected?anKey(anSelected):null);
 const groups=new Map();for(const r of completed){const name=String(r.name||'Unknown workflow');if(!groups.has(name))groups.set(name,[]);groups.get(name).push(r);}const maxGroup=Math.max(1,...[...groups.values()].map(g=>g.length));$('anOutcomes').innerHTML=groups.size?[...groups.entries()].sort((a,b)=>b[1].length-a[1].length).map(([name,rows])=>{const c=anCounts(rows);return `<div><div class="an-outcome-label"><b>${esc(name)}</b><span>${rows.length} completed</span></div><div class="an-stack" role="img" aria-label="${esc(name)}: ${c.success} passed, ${c.failure} failed, ${c.other} other">${['success','failure','other'].map((k,i)=>`<span class="${['an-pass','an-fail','an-other'][i]}" style="width:${c[k]/maxGroup*100}%"></span>`).join('')}</div><div class="an-outcome-detail"><span>${c.success} passed</span><span>${c.failure} failed</span><span>${c.other} other</span></div></div>`;}).join(''):'<p class="empty">No completed workflow outcomes in this sample.</p>';
 const calendar=new Map();if(fresh&&Number.isFinite(anchor)){const day=new Date(anchor);day.setUTCHours(0,0,0,0);for(let i=29;i>=0;i--){const k=new Date(+day-i*86400000).toISOString().slice(0,10);calendar.set(k,[]);}for(const r of completed){const t=Date.parse(r.updated_at);if(Number.isFinite(t)){const k=new Date(t).toISOString().slice(0,10);calendar.get(k)?.push(r);}}}
 const heat=$('anHeatmap'),dayFocus=document.activeElement?.dataset.anDay;heat.innerHTML=calendar.size?[...calendar].map(([k,rows])=>{const c=anCounts(rows),cls=!rows.length?'':c.failure===rows.length?'bad':c.success===rows.length?'good':'mix';return `<button type="button" class="an-day ${cls}" data-an-day="${k}" aria-pressed="false" aria-label="${k}, ${rows.length?`${rows.length} observed completions, ${c.success} passed, ${c.failure} failed, ${c.other} other`:'no observed completions'}"><span>${k.slice(5)}</span><b>${rows.length||'—'}</b></button>`;}).join(''):'<p class="empty">No fresh dated observations.</p>';
 const chooseDay=k=>{anSelectedDay=calendar.has(k)?k:null;const rows=calendar.get(k)||[],c=anCounts(rows);set('anDay',!anSelectedDay?'Select a day to inspect its sample.':rows.length?`${k} UTC · ${rows.length} observed completions · ${c.success} passed · ${c.failure} failed · ${c.other} other`:`${k} UTC · no observed completions in this bounded sample.`);for(const el of heat.querySelectorAll('[data-an-day]'))el.setAttribute('aria-pressed',String(el.dataset.anDay===anSelectedDay));};for(const el of heat.querySelectorAll('[data-an-day]')){el.onclick=()=>chooseDay(el.dataset.anDay);if(el.dataset.anDay===dayFocus)el.focus({preventScroll:true});}chooseDay(anSelectedDay);anRenderRows();
}
for(const id of ['anRange','anWorkflow'])$(id).onchange=()=>{anSelected=null;anSelectedDay=null;anRender();};$('anSearch').oninput=anRenderRows;for(const id of ['anStatus','anSort'])$(id).onchange=anRenderRows;$('anInspect').onclick=()=>anOpen(anSelected);$('anResourcePanel').hidden=!primaryScope;$('anOpenInfra').onclick=()=>changeView('infrastructure');
function anRenderResource(data){if(!primaryScope)return;set('anResourceNote',data?.observedAt?'Local telemetry · '+date(data.observedAt):'Local telemetry unavailable');$('anResource').replaceChildren(...[...$('resourceChart').childNodes].map(n=>n.cloneNode(true)));}


// SOURCE: frontend/12-run-history.js
// Premium UX part 4: latest observed runs; older attempts remain in the persistent archive.
let rhPageIndex=0,rhExpanded=null;
const rhKey=r=>`${r.id}:${validAttempt(r)??'unknown'}`;
function rhStatus(r){return r.status==='completed'?(r.conclusion==='success'?'success':failures.has(r.conclusion)?'failure':'other'):r.status==='in_progress'?'in_progress':queuedCodes.includes(r.status)?'queued':'other';}
function rhOptions(id,values){const e=$(id),old=e.value,signature=JSON.stringify(values);if(e.dataset.signature===signature)return;e.dataset.signature=signature;e.replaceChildren(new Option(id==='rhWorkflow'?'All workflows':'All branches',''),...values.map(v=>new Option(v,v)));if(values.includes(old))e.value=old;}
function rhOpen(key){const r=runs.find(x=>rhKey(x)===key);if(stale||!lastOverviewAt||!r||rhKey(runs.find(x=>x.id===r.id))!==key)return;selectRun(r.id,true);changeView('pipeline');}
function rhRenderCompare(){
 const root=$('rhCompareResult'),selA=$('rhCompareA'),selB=$('rhCompareB');if(!root||!selA||!selB)return;
 const a=runs.find(r=>rhKey(r)===selA.value),b=runs.find(r=>rhKey(r)===selB.value);
 if(!a||!b){root.innerHTML='<p class="small">Select two observed runs above to compare revisions, conclusions, and elapsed duration.</p>';return;}
 const da=duration(a),db=duration(b),delta=(da!==null&&db!==null)?Math.round(db-da):null;
 const col=(label,r,dVal)=>`<div class="v15-compare-col"><div class="eyebrow">${label}</div><b>#${r.id} · ${esc(attemptLabel(r))}</b><p class="small">${esc(r.display_title||r.name||'Workflow')}</p><p class="small mono">${esc(r.head_branch||'—')} · ${esc(r.head_sha||'—')}</p><p>${badge(code(r))} <span class="mono small">${fmt(dVal)}</span></p></div>`;
 root.innerHTML=col('BASELINE (A)',a,da)+col(`CANDIDATE (B)${delta!==null?` · Δ ${delta>=0?'+':''}${delta}s`:''}`,b,db);
}
function rhPopulateCompare(){
 const selA=$('rhCompareA'),selB=$('rhCompareB');if(!selA||!selB)return;
 const oldA=selA.value,oldB=selB.value;
 const opts=runs.slice(0,50).map(r=>[rhKey(r),`#${r.id} (${attemptLabel(r)}) · ${r.head_branch||'—'} · ${sm(code(r))[2]}`]);
 for(const [sel,old,defIdx,ph] of [[selA,oldA,1,'Choose run A…'],[selB,oldB,0,'Choose run B…']]){
  sel.replaceChildren(new Option(ph,''),...opts.map(([v,l])=>new Option(l,v)));
  if(opts.some(([v])=>v===old))sel.value=old;
  else if(opts[defIdx])sel.value=opts[defIdx][0];
 }
 rhRenderCompare();
}
function rhRender(){if(currentView!=='history')return;const fresh=!!lastOverviewAt&&!stale;const sample=fresh?[...new Map(runs.filter(r=>Number.isSafeInteger(r.id)&&r.id>0).map(r=>[rhKey(r),r])).values()]:[];const count=k=>sample.filter(r=>rhStatus(r)===k).length;const statuses=[['success','Passed','var(--green)'],['failure','Failed','var(--red)'],['in_progress','Running','var(--blue)'],['queued','Queued','var(--amber)'],['other','Other','var(--muted)']];set('rhSource',fresh?`${activeRepository} · observed ${date(lastOverviewAt)} · latest run attempts only`:'Fresh GitHub observations unavailable. History figures cleared.');set('rhTotal',fresh?sample.length:'—');set('rhPassed',fresh?count('success'):'—');set('rhFailed',fresh?count('failure'):'—');set('rhRetried',fresh?sample.filter(r=>(validAttempt(r)??0)>1).length:'—');$('rhMix').innerHTML=sample.length?statuses.map(([k,l,c])=>`<span style="width:${count(k)/sample.length*100}%;background:${c}"></span>`).join(''):'';$('rhMix').setAttribute('aria-label',fresh?statuses.map(([k,l])=>`${count(k)} ${l}`).join(', '):'Awaiting observations');$('rhLegend').innerHTML=fresh?statuses.map(([k,l,c])=>`<span><i style="background:${c}"></i>${l} ${count(k)}</span>`).join(''):'Awaiting observations';const stamps=sample.map(r=>Date.parse(r.updated_at)).filter(Number.isFinite);set('rhCoverage',stamps.length?`${date(new Date(Math.min(...stamps)).toISOString())} – ${date(new Date(Math.max(...stamps)).toISOString())}. Bounded latest-run sample, not full attempt history.`:'No dated sample. Use Activity Archive for previously observed attempts.');rhOptions('rhWorkflow',[...new Set(sample.map(r=>r.name||'Unknown workflow'))].sort());rhOptions('rhBranch',[...new Set(sample.map(r=>r.head_branch||'Unknown branch'))].sort());const q=$('search').value.trim().toLowerCase(),f=$('filter').value,w=$('rhWorkflow').value,b=$('rhBranch').value,a=$('rhAttempt').value;let data=sample.filter(r=>(f==='all'||rhStatus(r)===f)&&(!w||(r.name||'Unknown workflow')===w)&&(!b||(r.head_branch||'Unknown branch')===b)&&(a==='all'||(validAttempt(r)!==null&&(a==='retry'?validAttempt(r)>1:validAttempt(r)===1)))&&[r.display_title,r.name,r.head_branch,r.head_sha,r.id,`${r.id}:${validAttempt(r)??''}`,r.event,...(r.pull_requests||[]).map(p=>`PR #${p.number}`)].join(' ').toLowerCase().includes(q));const sort=$('sort').value;data.sort((a,b)=>sort==='duration'?(duration(b)??-1)-(duration(a)??-1):sort==='oldest'?(Date.parse(a.updated_at)||0)-(Date.parse(b.updated_at)||0):(Date.parse(b.updated_at)||0)-(Date.parse(a.updated_at)||0));const size=Number($('rhSize').value)||15,pages=Math.max(1,Math.ceil(data.length/size));rhPageIndex=Math.min(rhPageIndex,pages-1);const visible=data.slice(rhPageIndex*size,(rhPageIndex+1)*size),max=Math.max(1,...data.map(r=>duration(r)||0));if(!visible.some(r=>rhKey(r)===rhExpanded))rhExpanded=null;set('visibleCount',fresh?`${data.length} of ${sample.length} runs`:'Awaiting fresh data');set('activeCount',fresh?`${count('in_progress')} running · ${count('queued')} queued`:'— running');set('shownCount',fresh?`Showing ${data.length?rhPageIndex*size+1:0}–${rhPageIndex*size+visible.length} of ${data.length}`:'Fresh observations unavailable');set('rhPage',`${rhPageIndex+1} / ${pages}`);$('rhPrev').disabled=rhPageIndex===0;$('rhNext').disabled=rhPageIndex>=pages-1;const focused=document.activeElement?.dataset.rhKey,action=document.activeElement?.dataset.rhAction;
$('rows').innerHTML=visible.length?visible.map(r=>{const k=rhKey(r),att=validAttempt(r),expanded=k===rhExpanded,elapsed=duration(r),details=[['Full commit',r.head_sha],['Workflow',r.name],['Trigger',r.event],['Started',date(r.run_started_at)],['Updated',date(r.updated_at)],['Pull requests',(r.pull_requests||[]).map(p=>`#${p.number}`).join(', ')||'Not reported']];const ghHref=att!==null?`${repo}/actions/runs/${r.id}/attempts/${att}`:`${repo}/actions/runs/${r.id}`;return `<tr data-id="${r.id}" class="${selected===r.id&&selectedAttempt===att?'selected':''}"><td><div class="workflowcell"><span class="workflowicon ${sm(code(r))[0]}">${ico('workflow')}</span><div><button type="button" class="rowButton" data-rh-key="${k}" data-rh-action="inspect" aria-label="Inspect run ${r.id} ${attemptLabel(r)}"><span class="title">${esc(r.display_title||r.name||'Workflow')}</span></button><span class="small mono">#${r.id} · ${attemptLabel(r)}</span></div></div></td><td><span class="branch">${ico('git')} ${esc(r.head_branch||'—')}</span><div class="small mono">${esc(r.head_sha?.slice(0,8)||'—')}</div></td><td>${badge(code(r))}</td><td><div class="rh-duration mono">${fmt(elapsed)}${elapsed===null?'':`<div class="rh-duration-track" aria-hidden="true"><span style="width:${Math.min(100,elapsed/max*100)}%"></span></div>`}</div></td><td>${esc(date(r.updated_at))}</td><td><div class="rh-actions"><button class="iconbtn rh-expand" data-rh-key="${k}" data-rh-action="expand" aria-expanded="${expanded}" aria-label="${expanded?'Collapse':'Expand'} run ${r.id} ${attemptLabel(r)}">${ico('chevron')}</button><a class="iconbtn" data-rh-key="${k}" data-rh-action="external" href="${ghHref}" target="_blank" rel="noopener noreferrer" aria-label="Open run ${r.id} on GitHub">${ico('external')}</a></div></td></tr>${expanded?`<tr class="rh-detail"><td colspan="6"><dl class="rh-detail-grid">${details.map(([l,v])=>`<div><dt>${l}</dt><dd>${esc(v||'—')}</dd></div>`).join('')}</dl><p class="rh-detail-note">Latest observed attempt only. Earlier recorded attempts are available in Activity Archive.</p></td></tr>`:''}`;}).join(''):`<tr><td colspan="6" class="empty">${fresh?'No matching observed runs.':'Fresh observations unavailable.'}</td></tr>`;for(const e of $('rows').querySelectorAll('[data-rh-key]')){if(e.dataset.rhAction==='inspect')e.onclick=()=>rhOpen(e.dataset.rhKey);if(e.dataset.rhAction==='expand')e.onclick=()=>{rhExpanded=rhExpanded===e.dataset.rhKey?null:e.dataset.rhKey;rhRender();};if(e.dataset.rhKey===focused&&e.dataset.rhAction===action)e.focus({preventScroll:true});}rhPopulateCompare();}
function rhResetPage(){rhPageIndex=0;rhExpanded=null;table();}
for(const id of ['rhWorkflow','rhBranch','rhAttempt','rhSize','filter','sort'])$(id).onchange=rhResetPage;$('search').oninput=rhResetPage;$('rhPrev').onclick=()=>{rhPageIndex=Math.max(0,rhPageIndex-1);rhExpanded=null;rhRender();};$('rhNext').onclick=()=>{rhPageIndex++;rhExpanded=null;rhRender();};$('rhReset').onclick=()=>{for(const [id,value] of Object.entries({search:'',filter:'all',sort:'recent',rhWorkflow:'',rhBranch:'',rhAttempt:'all',rhSize:'15'}))$(id).value=value;rhResetPage();};$('rhArchive').onclick=()=>changeView('archive');$('rhCompareA')?.addEventListener('change',rhRenderCompare);$('rhCompareB')?.addEventListener('change',rhRenderCompare);


// SOURCE: frontend/13-runner-fleet.js
// Premium UX part 5: repository-scoped runner inventory, not a scheduling or network model.
const rfStates={idle:['Online · idle','green','checkcircle','var(--green)'],busy:['Online · busy','blue','activity','var(--blue)'],offline:['Offline','muted','skip','var(--muted)'],unknown:['Unknown','amber','pending','var(--amber)']};
function rfState(r){return r.status==='offline'?'offline':r.status==='online'?(r.busy===true?'busy':r.busy===false?'idle':'unknown'):'unknown';}
function rfInventory(){return !stale&&Array.isArray(runners)&&Number.isFinite(Date.parse(runnerObservedAt))?runners.filter(r=>r&&typeof r.name==='string'&&r.name.trim()).map(r=>({...r,labels:Array.isArray(r.labels)?r.labels.filter(x=>typeof x==='string'):[]})):null;}
function rfRender(){if(currentView!=='runners')return;const list=rfInventory(),fresh=list!==null,rows=list||[],counts=Object.fromEntries(Object.keys(rfStates).map(k=>[k,rows.filter(r=>rfState(r)===k).length]));set('rfSource',fresh?`${activeRepository} · observed ${date(runnerObservedAt)} · up to 100 returned runners`:'Fresh runner inventory unavailable. Check GitHub permissions or refresh.');for(const [id,v] of Object.entries({rfTotal:rows.length,rfIdle:counts.idle,rfBusy:counts.busy,rfOffline:counts.offline,rfOnline:`${rows.filter(r=>r.status==='online').length}/${rows.length}`}))set(id,fresh?v:'—');let start=0;const segments=Object.entries(rfStates).map(([k,[label,css,icon,color]])=>{const end=start+(rows.length?counts[k]/rows.length*100:0),part=`${color} ${start}% ${end}%`;start=end;return part;});$('rfRing').style.background=rows.length?`conic-gradient(${segments.join(',')})`:'var(--line)';$('rfRing').setAttribute('aria-label',fresh?Object.entries(rfStates).map(([k,[label]])=>`${label}: ${counts[k]}`).join(', '):'Runner inventory unavailable');$('rfLegend').innerHTML=Object.entries(rfStates).map(([k,[label,css,icon,color]])=>`<div><i style="background:${color}"></i>${label}<b>${fresh?counts[k]:'—'}</b></div>`).join('');set('rfCapacityNote',fresh?'Counts reflect visible runners, not total capacity or CPU. Unknown includes online runners with no reported busy flag.':'No availability inferred.');$('rfInfra').hidden=!primaryScope;
 const root=$('rfGraph'),shown=rows.slice().sort((a,b)=>a.name.localeCompare(b.name)).slice(0,12);set('rfGraphCount',fresh?`${shown.length} / ${rows.length} visible`:'—');if(!fresh||!shown.length){uxCanvases.get(root)?.observer.disconnect();uxCanvases.delete(root);root.innerHTML=`<div class="empty">${fresh?'No registered runners returned.':'Fresh inventory unavailable.'}</div>`;}else{const nodes=[{key:'repo',after:[]},...shown.map((r,i)=>({key:`r${i}`,after:['repo']}))];const items=[{key:'repo',name:activeRepository.split('/').at(-1),status:'Repository inventory',icon:'github',css:'blue',color:'var(--blue)',description:`${activeRepository} · ${rows.length} visible runner records. Links indicate repository inventory visibility only.`},...shown.map((r,i)=>{const [status,css,icon,color]=rfStates[rfState(r)];return {key:`r${i}`,name:r.name,status,icon:'server',css,color,description:`${r.name} · ${status} · OS ${r.os||'Not reported'} · labels ${r.labels.join(', ')||'Not reported'}. Observed inventory only.`};})];uxDrawGraph(root,nodes,[nodes.map(n=>n.key)],'fleet-v2',null,{identity:JSON.stringify(shown.map(r=>[r.name,r.os,r.labels])),items,topology:true});}rfRenderRows();rfRenderJobs();}
function rfRenderRows(){const list=rfInventory(),q=$('rfSearch').value.trim().toLowerCase(),filter=$('rfFilter').value,sort=$('rfSort').value;const rows=(list||[]).filter(r=>(filter==='all'||rfState(r)===filter)&&[r.name,r.os,...r.labels].some(x=>String(x||'').toLowerCase().includes(q))).sort((a,b)=>sort==='state'?rfState(a).localeCompare(rfState(b))||a.name.localeCompare(b.name):sort==='os'?String(a.os||'').localeCompare(String(b.os||''))||a.name.localeCompare(b.name):a.name.localeCompare(b.name));set('rfCount',list?`${rows.length} of ${list.length} visible runner records`:'Fresh inventory unavailable');$('rfRows').innerHTML=rows.length?rows.map(r=>{const [label,css,icon]=rfStates[rfState(r)];return `<tr><td data-label="Runner"><div class="workflowcell"><span class="workflowicon ${css}">${ico('server')}</span><div><b>${esc(r.name)}</b><div class="small">${r.labels.some(l=>l.toLowerCase()==='self-hosted')?'Self-hosted label':'Runner record'}</div></div></div></td><td data-label="Availability"><span class="status ${css}">${ico(icon)}${label}</span></td><td data-label="OS">${esc(r.os||'Not reported')}</td><td data-label="Labels"><div class="runnerlabels">${r.labels.map(l=>`<span class="chip">${esc(l)}</span>`).join('')||'—'}</div></td></tr>`;}).join(''):`<tr><td colspan="4" class="empty">${list?'No matching runner records.':'Fresh inventory unavailable.'}</td></tr>`;}
function rfRenderJobs(){if(currentView!=='runners')return;const run=runs.find(r=>r.id===selected),fresh=!!run&&!stale&&!detailError&&!!detailObservedAt&&validAttempt(run)===selectedAttempt&&Array.isArray(jobs),list=rfInventory();set('rfJobSource',fresh?`Run #${run.id} · attempt ${selectedAttempt} · observed ${date(detailObservedAt)}${detailTruncated?' · partial job list':''}`:'Fresh selected-attempt job evidence unavailable.');$('rfInspectRun').disabled=!fresh;$('rfJobRows').innerHTML=fresh&&jobs.length?jobs.map(j=>{const name=typeof j.runner_name==='string'&&j.runner_name?j.runner_name:null,matches=name&&list?list.filter(r=>r.name===name).length:null,match=!name?'Not reported':!list?'Inventory unavailable':matches===1?'Name match':matches>1?'Ambiguous name':'Not in visible inventory',end=j.status==='completed'?j.completed_at:j.status==='in_progress'?detailObservedAt:null;return `<tr><td data-label="Job">${esc(j.name||'Unnamed job')}</td><td data-label="Runner">${esc(name||'—')}</td><td data-label="Inventory"><span class="small">${match}</span></td><td data-label="State">${badge(code(j))}</td><td data-label="Elapsed" class="mono">${j.started_at&&end?fmt(d(j.started_at,end)):'—'}</td></tr>`;}).join(''):`<tr><td colspan="5" class="empty">${fresh?'No jobs returned.':'Fresh job evidence unavailable.'}</td></tr>`;}
$('rfSearch').oninput=rfRenderRows;$('rfFilter').onchange=rfRenderRows;$('rfSort').onchange=rfRenderRows;$('rfInfra').onclick=()=>{if(primaryScope)changeView('infrastructure');};$('rfInspectRun').onclick=()=>{if(!$('rfInspectRun').disabled)changeView('pipeline');};


// SOURCE: frontend/14-infrastructure-view.js
// Premium UX Part 6: local measurements only; graph relationships are inventory, not physical network edges.
let infPoints=[];
const infNumber=v=>finite(v)&&v<=100?v:null;
function infTrend(){
 const count=Number($('infRange').value),series=$('infSeries').value,points=infPoints.slice(-count),picker=$('infSample'),old=picker.value;
 renderResourceChart(points.map(p=>series==='all'?p:{at:p.at,cpu:series==='cpu'?p.cpu:null,memory:series==='memory'?p.memory:null,vmCpu:series==='vmCpu'?p.vmCpu:null}));
 set('infCoverage',points.length?`${points.length} observed samples · ${date(points[0].at)} – ${date(points.at(-1).at)} · gaps mean unavailable`:'No measured samples · gaps mean unavailable');
 picker.innerHTML=points.length?points.map(p=>`<option value="${esc(p.at)}">${esc(new Date(p.at).toLocaleString())}</option>`).join(''):'<option value="">No samples</option>';picker.disabled=!points.length;picker.value=points.some(p=>p.at===old)?old:points.at(-1)?.at||'';const svg=$('resourceChart').querySelector('svg');if(svg){svg.classList.add('inf-interactive-chart');svg.setAttribute('aria-label','Observed resource chart. Select a timestamp with the sample picker or click the chart.');svg.addEventListener('click',e=>{const matrix=svg.getScreenCTM();if(!matrix)return;const point=svg.createSVGPoint();point.x=e.clientX;point.y=e.clientY;const local=point.matrixTransform(matrix.inverse());if(local.x<53.5||local.x>560.5||local.y<19.5||local.y>154.5)return;const start=Date.parse(points[0].at),end=Date.parse(points.at(-1).at),target=start+(end-start)*Math.max(0,Math.min(1,(local.x-54)/506));const nearest=points.reduce((best,p)=>Math.abs(Date.parse(p.at)-target)<Math.abs(Date.parse(best.at)-target)?p:best);picker.value=nearest.at;infInspect();});}infInspect();
}
function infInspect(){const p=infPoints.find(p=>p.at===$('infSample').value);const svg=$('resourceChart').querySelector('svg');svg?.querySelector('.inf-crosshair')?.remove();if(svg&&p){const points=infPoints.slice(-Number($('infRange').value)),start=Date.parse(points[0].at),end=Date.parse(points.at(-1).at),x=54+(end>start?(Date.parse(p.at)-start)/(end-start)*506:506),ns='http://www.w3.org/2000/svg',g=document.createElementNS(ns,'g'),line=document.createElementNS(ns,'line');g.setAttribute('class','inf-crosshair');g.setAttribute('aria-hidden','true');line.setAttribute('x1',x);line.setAttribute('x2',x);line.setAttribute('y1','20');line.setAttribute('y2','154');g.append(line);const series=$('infSeries').value;for(const [key,color] of [['cpu','#8dbdff'],['memory','#62e1b6'],['vmCpu','#c8a8ff']]){if((series!=='all'&&series!==key)||p[key]===null)continue;const dot=document.createElementNS(ns,'circle');dot.setAttribute('cx',x);dot.setAttribute('cy',154-p[key]*1.34);dot.setAttribute('r','4');dot.setAttribute('fill',color);g.append(dot);}svg.append(g);}set('infSelectedTime',p?'Selected observation · '+date(p.at):'No measured observation selected');$('infSampleValues').innerHTML=[['Host CPU',p?.cpu],['Host RAM',p?.memory],['VM CPU',p?.vmCpu]].map(([k,v])=>`<div><dt>${k}</dt><dd>${pct(v)}</dd></div>`).join('');}
function infRender(data){
 aiRenderForecast(data);
 const h=data?.host||{},v=data?.vm||{},disk=data?.drive||{},net=data?.switchTraffic||{};const observed=Number.isFinite(Date.parse(data?.observedAt));
 infPoints=observed?(Array.isArray(data.points)?data.points:[]).slice(-60).filter(p=>p&&Number.isFinite(Date.parse(p.at))).map(p=>({at:p.at,cpu:infNumber(p.cpu),memory:infNumber(p.memory),vmCpu:infNumber(p.vmCpu)})).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)):[];infTrend();
 const usage=observed?percentUsed(disk.totalBytes,disk.freeBytes):null,ring=$('infDiskRing');set('infDiskPct',pct(usage));set('infDiskUsed',usage===null?'—':gib(disk.totalBytes-disk.freeBytes));set('infDiskFree',usage===null?'—':gib(disk.freeBytes));set('infDiskTotal',usage===null?'—':gib(disk.totalBytes));ring.style.background=usage===null?'var(--line)':`conic-gradient(var(--ux-teal) 0% ${usage}%,#40536a ${usage}% 100%)`;ring.setAttribute('aria-label',usage===null?'Storage unavailable':`${pct(usage)} used, ${gib(disk.freeBytes)} available`);set('infStorageNote',usage===null?'D: capacity unavailable. No usage inferred.':disk.freeBytes<10*1073741824?'Free space below the configured 10 GiB threshold.':'Observed logical disk capacity, not virtual disk size.');
 const rx=observed&&finite(net.receivedBytes)?net.receivedBytes:null,tx=observed&&finite(net.sentBytes)?net.sentBytes:null,total=rx!==null&&tx!==null?rx+tx:null;set('infRx',gib(rx));set('infTx',gib(tx));for(const [id,val] of [['infRxBar',rx],['infTxBar',tx]]){const bar=$(id);bar.hidden=!(total>0);if(total>0)bar.value=val/total*100;else bar.removeAttribute('value');}set('infNetworkNote',total===null?'Counter evidence unavailable.':total===0?'Both reported cumulative counters are zero.':'Bars compare shares of the reported cumulative byte total, not utilization or speed.');
 const root=$('infGraph');if(!observed){uxCanvases.get(root)?.observer.disconnect();uxCanvases.delete(root);root.innerHTML='<div class="empty">Local telemetry unavailable. No topology evidence displayed.</div>';return;}
 const gt=data?.guestTelemetry,adm=data?.admission;
 const vmAvailable=gt?.state==='available';
 const vmDesc=vmAvailable?`SSH local VM telemetry · CPU ${pct(gt.cpuPercent)} · RAM ${gib(gt.ramUsedBytes)}/${gib(gt.ramTotalBytes)} (${gib(gt.ramAvailableBytes)} free) · Swap ${gib(gt.swapUsedBytes)}/${gib(gt.swapTotalBytes)} · Disk ${gib(gt.diskFreeBytes)} free · Runner ${gt.runnerService} · OOM ${gt.oomEvents} · Admission ${adm?.status||'unknown'}${adm?.reasons?.length?' ('+adm.reasons.join('; ')+')':''}.`:`Configured Hyper-V target · ${v.state||'not observed'} · CPU ${pct(v.cpuPercent)} · assigned ${gib(v.assignedBytes)}. Do not elevate Studio for telemetry.`;
 const nodes=[{key:'host',after:[]},...['vm','disk','network'].map(key=>({key,after:['host']}))];const validHost=finite(h.totalBytes)&&h.totalBytes>0;const items=[{key:'host',name:'Local workstation',status:validHost?'Observed':'Unavailable',icon:'cpu',css:validHost?'green':'muted',color:'var(--ux-teal)',description:`Local host · ${h.platform||'platform unavailable'} · CPU ${pct(h.cpuPercent)} · memory used ${pct(percentUsed(h.totalBytes,h.freeBytes))}. Sample ${date(data.observedAt)}.`},{key:'vm',name:'repx-ci-vm',status:vmAvailable?'Observed':data.vm?v.state||'Partial':'Unavailable',icon:'server',css:vmAvailable?'green':data.vm?'blue':'muted',color:'var(--blue)',description:vmDesc},{key:'disk',name:'D: logical disk',status:usage===null?'Unavailable':'Observed',icon:'disk',css:usage===null?'muted':'green',color:'var(--amber)',description:`Windows logical storage · ${gib(disk.freeBytes)} free · ${pct(usage)} used. Not VM disk capacity.`},{key:'network',name:'Default Switch',status:total===null?'Unavailable':'Observed',icon:'activity',css:total===null?'muted':'blue',color:'#b9a1ff',description:`Host adapter cumulative counters · received ${gib(rx)} · sent ${gib(tx)}. Not VM-only traffic or a network connection map.`}];uxDrawGraph(root,nodes,[nodes.map(n=>n.key)],'infrastructure-v1',null,{identity:'local-inventory',items,topology:true,topologyLabel:'Local infrastructure inventory',topologyNote:'Links group configured host resources only; they do not establish live network connections.'});
}
$('infRange').onchange=infTrend;$('infSeries').onchange=infTrend;$('infSample').onchange=infInspect;


// SOURCE: frontend/15-security-view.js
// Premium UX Part 7: observed gate associations, never a security certification.
const seGates=[['Dependency security audit',/audit locked dependencies|dependency.*audit|npm audit/i,'shield'],['Canonical build integrity',/canonical build integrity|check:build/i,'checkcircle'],['Runner isolation',/isolated self-hosted runner identity/i,'server'],['TypeScript',/^type-check$|type.?check/i,'terminal'],['Browser verification',/verify application browser workflows/i,'grid'],['Multi-tab integrity',/multi-tab transaction integrity/i,'layers'],['Bundle budgets',/bundle budget|check:budgets/i,'activity']];
const seStates={passed:['Passed','green','checkcircle','var(--green)'],failed:['Failed','red','fail','var(--red)'],running:['In progress','blue','activity','var(--blue)'],other:['Other / incomplete','amber','pending','var(--amber)'],missing:['Not observed','muted','pending','var(--muted)']};
function seStepState(s){if(s.status==='completed')return s.conclusion==='success'?'passed':['failure','timed_out','startup_failure','action_required'].includes(s.conclusion)?'failed':'other';return s.status==='in_progress'?'running':'other';}
function seGateState(matches){const states=matches.map(x=>seStepState(x.s));return !states.length?'missing':states.includes('failed')?'failed':states.every(x=>x==='passed')?'passed':states.includes('running')?'running':'other';}
function seEvidence(){const r=runs.find(x=>x.id===selected);if(!r||stale||detailError||!Number.isFinite(Date.parse(detailObservedAt))||!Number.isSafeInteger(r.id)||r.id<=0||!Number.isSafeInteger(selectedAttempt)||selectedAttempt<1||validAttempt(r)!==selectedAttempt||!Array.isArray(jobs))return null;return {r,gates:seGates.map(([label,re,icon],i)=>{const matches=jobs.flatMap(j=>(Array.isArray(j.steps)?j.steps:[]).filter(s=>typeof s?.name==='string'&&re.test(s.name)).map(s=>({s,j:j.name||'Unnamed job'})));return {key:'g'+i,label,icon,matches,state:seGateState(matches)};})};}
function seRender(){if(currentView!=='security')return;const evidence=seEvidence(),r=evidence?.r,gates=evidence?.gates||[],counts=Object.fromEntries(Object.keys(seStates).map(k=>[k,gates.filter(g=>g.state===k).length]));$('seGithub').href=repo+'/security';set('securityRun',r?`${activeRepository} · Run #${r.id} · attempt ${selectedAttempt} · observed ${date(detailObservedAt)}${detailTruncated?' · partial job list':''}`:'Fresh selected-run evidence unavailable. Choose a run in Live pipeline.');set('seAttempt',r?`#${r.id} / ${selectedAttempt}`:'—');set('seSha',r?.head_sha||'—');set('seFence',r?(detailTruncated?'Partial job list · missing evidence is inconclusive.':'Reported job steps · not an independent audit.'):'Awaiting observations.');for(const [id,v] of Object.entries({seObserved:gates.length-counts.missing,sePassed:counts.passed,seFailed:counts.failed,seMissing:counts.missing,seCoverage:`${gates.length-counts.missing}/${gates.length}`}))set(id,r?v:'—');let start=0;const pieces=Object.entries(seStates).map(([k,[label,css,icon,color]])=>{const end=start+(gates.length?counts[k]/gates.length*100:0),part=`${color} ${start}% ${end}%`;start=end;return part;});$('seRing').style.background=r?`conic-gradient(${pieces.join(',')})`:'var(--line)';$('seRing').setAttribute('aria-label',r?Object.entries(seStates).map(([k,[label]])=>`${label}: ${counts[k]}`).join(', '):'Evidence unavailable');$('seLegend').innerHTML=Object.entries(seStates).map(([k,[label,css,icon,color]])=>`<div><i style="background:${color}"></i>${label}<b>${r?counts[k]:'—'}</b></div>`).join('');const root=$('seGraph');if(!r){uxCanvases.get(root)?.observer.disconnect();uxCanvases.delete(root);root.innerHTML='<div class="empty">Fresh selected-run evidence unavailable.</div>';}else{const nodes=[{key:'run',after:[]},...gates.map(g=>({key:g.key,after:['run']}))],items=[{key:'run',name:`Run #${r.id}`,status:`Attempt ${selectedAttempt}`,icon:'git',css:'blue',color:'var(--blue)',description:`${activeRepository} · ${r.head_sha||'Commit not reported'} · Gate associations only.`},...gates.map(g=>{const [label,css,icon,color]=seStates[g.state];return {key:g.key,name:g.label,status:label,icon:g.icon,css,color,description:g.matches.length?`${g.matches.length} matching step(s) · ${g.matches.map(({s,j})=>`${j}: ${s.name} (${sm(code(s))[2]})`).join(' · ')}`:'No matching step in the observed job list; not proof of absence.'};})];uxDrawGraph(root,nodes,[nodes.map(n=>n.key)],'security-v2',null,{securityMap:true,identity:`${r.id}:${selectedAttempt}:${r.head_sha}`,items,topology:true,topologyLabel:'Observed security gate associations',topologyNote:'Connectors indicate gate association with the selected run, not execution dependencies.'});}seRows();}
function seRows(){const ev=seEvidence(),q=$('seSearch').value.trim().toLowerCase(),filter=$('seFilter').value,rows=(ev?.gates||[]).flatMap(g=>g.matches.length?g.matches.map(m=>({...g,...m,state:seStepState(m.s)})):[{...g,s:null,j:null}]).filter(g=>(filter==='all'||g.state===filter)&&[g.label,g.j,g.s?.name,g.s?.conclusion].some(x=>String(x||'').toLowerCase().includes(q)));set('seCount',ev?`${rows.length} matching evidence rows · categories may contain multiple steps`:'Fresh evidence unavailable');$('securityEvidence').innerHTML=rows.length?rows.map(g=>{const [label,css,icon]=seStates[g.state],s=g.s,elapsed=s?.started_at&&(s.status==='completed'?s.completed_at:detailObservedAt)?d(s.started_at,s.status==='completed'?s.completed_at:detailObservedAt):null;return `<tr><td data-label="Gate"><div class="workflowcell"><span class="workflowicon ${css}">${ico(g.icon)}</span><div><b>${esc(g.label)}</b></div></div></td><td data-label="Reported job / step"><b>${esc(s?.name||'No matching step')}</b><div class="small">${esc(g.j||'Observed job list')}</div></td><td data-label="Outcome">${s?badge(code(s)):`<span class="status ${css}">${ico(icon)}${label}</span>`}</td><td data-label="Elapsed" class="mono">${fmt(elapsed)}</td><td data-label="Details">${s?`<details class="se-step-detail"><summary>Evidence</summary><small>Started ${esc(date(s.started_at))}</small><small>Completed ${esc(date(s.completed_at))}</small><small>Reported conclusion: ${esc(s.conclusion||'Not reported')}</small></details>`:'—'}</td></tr>`}).join(''):`<tr><td colspan="5" class="empty">${ev?'No matching evidence rows.':'Fresh selected-run evidence unavailable.'}</td></tr>`;}
$('seSearch').oninput=seRows;$('seFilter').onchange=seRows;


// SOURCE: frontend/16-operations-view.js
// Premium UX Part 8: observed inventory and exact HEAD evidence; no remote mutations.
const opTypes=[['workflows','Workflows','workflow','var(--ux-teal)'],['pulls','Open pull requests','git','var(--blue)'],['deployments','Deployment records','layers','var(--amber)'],['releases','Releases','checkcircle','var(--ux-violet)'],['artifacts','Build artifacts','disk','var(--green)']];
const opValidSha=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const opRows=k=>Array.isArray(opsData?.[k]?.rows)&&Number.isFinite(Date.parse(opsData[k].observedAt))?opsData[k].rows: null;
const opPrs=()=> (opRows('pulls')||[]).filter(p=>Number.isSafeInteger(p.number)&&p.number>0&&opValidSha(p.sha));
function opRun(p){return !stale&&lastOverviewAt?runs.find(r=>r.head_sha===p.sha&&r.head_branch===p.head&&r.pull_requests?.some(x=>x.number===p.number)&&Number.isSafeInteger(r.id)&&r.id>0):null;}
function opSelect(){const p=opPrs().find(p=>String(p.number)===$('prPicker').value),key=p?`${p.number}:${p.sha}`:'';if(key!==opSelection){opSelection=key;prGen++;opChecking=false;set('prResult',p?'Select Inspect checks to retrieve observed exact-HEAD results.':'Choose a pull request.');}$('prChecks').disabled=!p||opChecking;}
function opRender(){const prs=opPrs(),old=$('prPicker').value;$('prPicker').innerHTML='<option value="">Select open pull request</option>'+prs.map(p=>`<option value="${p.number}">#${p.number} · ${esc(p.title)}</option>`).join('');if(prs.some(p=>String(p.number)===old))$('prPicker').value=old;opSelect();const prAvailable=opRows('pulls')!==null,coverage=prAvailable&&!!lastOverviewAt&&!stale&&prs.length===(opRows('pulls')||[]).length;const matched=coverage?prs.filter(opRun).length:null;
 for(const [id,val] of [['opWorkflows',opRows('workflows')?.length],['opPulls',opRows('pulls')?.length],['opDeployments',opRows('deployments')?.length],['opChecks',matched]])set(id,val??'—');set('opCoverage',coverage?`${matched}/${prs.length}`:'—');const percent=coverage&&prs.length?matched/prs.length*100:0;const ring=$('opRing');ring.style.background=coverage&&prs.length?`conic-gradient(var(--ux-teal) 0% ${percent}%,var(--line) ${percent}% 100%)`:'var(--line)';ring.setAttribute('aria-label',coverage?`${matched} of ${prs.length} pull requests matched observed CI`:'Coverage unavailable');$('opLegend').innerHTML=`<div><i style="background:var(--ux-teal)"></i>Exact HEAD matched<b>${matched??'—'}</b></div><div><i style="background:var(--muted)"></i>No matching observed run<b>${coverage?prs.length-matched:'—'}</b></div>`;
 const root=$('opGraph');if(currentView==='operations'){if(!opTypes.some(([k])=>opRows(k)!==null)){uxCanvases.get(root)?.observer.disconnect();uxCanvases.delete(root);root.innerHTML='<div class="empty">No observed inventory available.</div>';}else{const nodes=[{key:'repository',after:[]},...opTypes.map(([key])=>({key,after:['repository']}))],items=[{key:'repository',name:activeRepository.split('/').at(-1),status:'Selected repository',icon:'github',css:'blue',color:'var(--blue)',description:activeRepository+' · Read-only GitHub inventory.'},...opTypes.map(([key,name,icon,color])=>({key,name,icon,color,css:opRows(key)===null?'muted':'blue',status:opRows(key)===null?'Unavailable':`${opRows(key).length} listed`,description:opRows(key)===null?'Inventory unavailable.':`Observed ${date(opsData[key].observedAt)} · bounded page${opsData[key].limit?' (up to '+opsData[key].limit+')':''}. Not a dependency or deployment status.`}))];uxDrawGraph(root,nodes,[nodes.map(n=>n.key)],'ops-v1',null,{securityMap:true,identity:activeRepository,items,topology:true,topologyLabel:'Repository inventory map',topologyNote:'Connectors indicate repository inventory associations, not execution dependencies.'});}}
 const covered=coverage&&prs.length?matched:0;
if($('v15OpsPreflightText')){
 const modeTxt=session?.controls?'Local controls enabled (exact confirmation required)':'Read-only session';
 set('v15OpsPreflightText',`${activeRepository} · ${modeTxt} · PR exact-HEAD coverage ${coverage?`${covered}/${prs.length}`:'unavailable'} · remote merge/push remains human-executed.`);
}
opTable();}
function opTable(){const k=$('opFilter').value,source=opRows(k),q=$('opSearch').value.trim().toLowerCase();const rows=(source||[]).filter(x=>Object.values(x).some(v=>String(v??'').toLowerCase().includes(q)));set('opCount',source===null?'Inventory unavailable':`${rows.length} of ${source.length} listed · observed ${date(opsData[k].observedAt)} · bounded page`);const heads={pulls:['Pull request / exact HEAD','Target','Observed CI','Actions'],workflows:['Workflow','State','Source','Actions'],deployments:['Environment','Ref / SHA','Created','Actions'],releases:['Release','Tag','State','Actions'],artifacts:['Artifact','Size','State','Actions']}[k];const td=v=>`<td>${v}</td>`;const text=v=>esc(v??'—');const link=(path,label)=>ghLink(path,label);const safeId=x=>Number.isSafeInteger(x)&&x>0;
 const markup=rows.map(p=>{if(k==='pulls'){const r=opValidSha(p.sha)?opRun(p):null;return '<tr>'+td(`<b>#${text(p.number)} · ${text(p.title)}</b><div class="small">${p.draft?'Draft':'Open'} · ${text(p.head)}</div><details><summary>Full commit evidence</summary><code class="mono">${text(p.sha)}</code><p class="small">Updated ${date(p.updated_at)}</p></details>`)+td(text(p.base))+td(r?badge(code(r))+`<div class="small mono">#${r.id} · attempt ${r.run_attempt||1}</div>`:stale?'Run sample stale':'Not in observed runs')+td(`<div class="op-actions">${safeId(p.number)&&opValidSha(p.sha)?`<button class="btn" data-op-pr="${p.number}">Inspect</button>`:''}${r?`<button class="btn" data-op-run="${r.id}" data-op-attempt="${r.run_attempt||1}" data-op-pr-id="${p.number}">Pipeline</button>`:''}${safeId(p.number)?link('pull/'+p.number,'GitHub'):''}</div>` )+'</tr>';}
 if(k==='workflows')return '<tr>'+td(`<b>${text(p.name)}</b>`)+td(text(p.state))+td(`<span class="mono">${text(p.path)}</span>`)+td(safeId(p.id)?link('actions/workflows/'+p.id,'View'):'—')+'</tr>';
 if(k==='deployments')return '<tr>'+td(`<b>${text(p.environment)}</b>`)+td(`${text(p.ref)}<details><summary>Commit</summary><code>${text(p.sha)}</code></details>`)+td(date(p.created_at))+td(link('deployments','Inspect'))+'</tr>';
 if(k==='releases')return '<tr>'+td(text(p.name||p.tag_name))+td(text(p.tag_name))+td(p.draft?'Draft':p.prerelease?'Prerelease':'Listed release')+td(link('releases','View'))+'</tr>';
 return '<tr>'+td(text(p.name))+td(Number.isFinite(p.size_in_bytes)&&p.size_in_bytes>=0?(p.size_in_bytes/1048576).toFixed(2)+' MiB':'—')+td(p.expired===true?'Expired':p.expired===false?'Listed · expires '+date(p.expires_at):'Unknown')+td(safeId(p.run_id)?link('actions/runs/'+p.run_id,'Run'):'—')+'</tr>';}).join('');
 $('opsContent').innerHTML=source===null?'<div class="empty">Inventory unavailable. Refresh to retry.</div>':!rows.length?'<div class="empty">No matching records in this observed page.</div>':`<div class="tablewrap"><table><thead><tr>${heads.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${markup}</tbody></table></div>`;}
$('opSearch').oninput=opTable;$('opFilter').onchange=opTable;$('opsContent').onclick=e=>{const button=e.target.closest('button');if(!button)return;if(button.dataset.opPr){$('prPicker').value=button.dataset.opPr;opSelect();$('prChecks').focus();$('prChecks').click();}else if(button.dataset.opRun){const p=opPrs().find(p=>String(p.number)===button.dataset.opPrId),r=p&&opRun(p);if(r&&String(r.id)===button.dataset.opRun&&String(r.run_attempt||1)===button.dataset.opAttempt){changeView('pipeline');selectRun(r.id,true);}}};


// SOURCE: frontend/17-orchestration-view.js
// Premium UX Part 10: planned release lifecycle, observed ledger, and confirmation fence.
function orchFence(data){return JSON.stringify([!!data?.available,data?.staging?.generation,data?.staging?.current_id,data?.staging?.previous_id,!!data?.active,!!data?.interrupted,(Array.isArray(data?.jobs)?data.jobs:[]).filter(j=>j.status==='running').map(j=>[j.id,j.kind,j.target]).sort(),$('releaseKind').value,releaseTarget()]);}
function orchPlanGraph(){const k=$('releaseKind').value,plan=releasePlans[k];if(!plan)return;const nodes=plan.map((_,i)=>({key:'stage'+i,after:i?['stage'+(i-1)]:[]}));const colors=['var(--ux-teal)','var(--amber)','var(--blue)','var(--ux-violet)'];const items=plan.map(([icon,name,description],i)=>({key:'stage'+i,name,status:'Planned',icon,css:'muted',color:colors[i%4],description:description+' · This is a planned preset, not a recorded result.'}));uxDrawGraph($('orchGraph'),nodes,[nodes.map(n=>n.key)],'orchestration-'+k,null,{planMap:true,topology:true,identity:k,items,topologyLabel:'Planned local release sequence',topologyNote:'Connectors show the fixed planned operation order. Moving a node changes layout only.'});}
const orchArchives=()=>localLedger?.available&&Array.isArray(localLedger.releases)?localLedger.releases:[];
function orchPointer(){const ok=localLedger?.available,st=localLedger?.staging;for(const [id,detail,key] of [['orchCurrent','orchCurrentDetail','current_id'],['orchPrevious','orchPreviousDetail','previous_id']]){const r=orchArchives().find(x=>x.id===st?.[key]);set(id,!ok?'—':r?r.commit_sha.slice(0,12):st?.[key]?'Archive not listed':'None');set(detail,!ok?'Ledger unavailable':r?'Archive '+r.id.slice(0,12)+' · '+gib(r.bytes):st?.[key]?'Pointer recorded; archive evidence missing':'No pointer recorded');}set('orchGeneration',ok&&Number.isSafeInteger(st?.generation)?st.generation:'—');}
function orchLibrary(){const available=!!localLedger?.available,rows=orchArchives(),st=localLedger?.staging,q=$('orchSearch').value.trim().toLowerCase(),f=$('orchFilter').value;const role=r=>r.id===st?.current_id?'staged':r.id===st?.previous_id?'previous':'other';const names={staged:'Current staging',previous:'Rollback candidate',other:'Imported'};const css={staged:'green',previous:'amber',other:'muted'};const validBytes=r=>Number.isSafeInteger(r.bytes)&&r.bytes>=0?r.bytes:0;const total=rows.reduce((n,r)=>n+validBytes(r),0);const sums=['staged','previous','other'].map(k=>rows.filter(r=>role(r)===k).reduce((n,r)=>n+validBytes(r),0));$('orchStorage').innerHTML=available&&total>0?sums.map((n,i)=>`<span style="width:${n/total*100}%;background:${['var(--ux-teal)','var(--amber)','var(--blue)'][i]}"></span>`).join(''):'';$('orchStorage').setAttribute('aria-label',available&&total>0?`Recorded archive bytes: current staging ${sums[0]}, rollback candidate ${sums[1]}, other ${sums[2]}`:'No recorded byte distribution');set('orchStorageNote',available?`Recorded bytes by role · Current ${gib(sums[0])} · Previous ${gib(sums[1])} · Other ${gib(sums[2])}`:'Local library unavailable');const filtered=rows.filter(r=>(f==='all'||role(r)===f)&&[r.id,r.commit_sha,r.digest].some(v=>String(v||'').toLowerCase().includes(q)));set('orchLibraryCount',available?`${filtered.length} of ${rows.length} listed archives · bounded inventory`:'Awaiting local library');const signature=JSON.stringify([available,st?.current_id,st?.previous_id,filtered]);if($('releaseRows').dataset.signature===signature)return;$('releaseRows').dataset.signature=signature;$('releaseRows').innerHTML=!available?'<div class="empty">Local library not available.</div>':!filtered.length?'<div class="empty">No matching imported archives.</div>':`<div class="tablewrap orch-table"><table><thead><tr><th>Commit / archive</th><th>Recorded role</th><th>Size</th><th>Imported</th><th>Evidence</th></tr></thead><tbody>${filtered.map(r=>`<tr><td><div class="workflowcell"><span class="workflowicon ${css[role(r)]}">${ico('disk')}</span><div><b class="mono">${esc(r.commit_sha.slice(0,12))}</b><div class="small mono">${esc(r.id.slice(0,12))}</div></div></div></td><td><span class="status ${css[role(r)]}">${ico(role(r)==='staged'?'checkcircle':role(r)==='previous'?'history':'layers')}${names[role(r)]}</span></td><td class="mono">${gib(r.bytes)}</td><td>${esc(date(r.imported))}</td><td><details><summary>Full evidence</summary><small>Commit</small><code>${esc(r.commit_sha)}</code><small>Archive ID</small><code>${esc(r.id)}</code><small>Recorded SHA-256</small><code>${esc(r.digest)}</code><p class="small">Imported record, not a fresh rehash.</p></details></td></tr>`).join('')}</tbody></table></div>`;}
function orchJournal(){const ok=!!localLedger?.available,jobs=ok&&Array.isArray(localLedger.jobs)?localLedger.jobs:[],sel=$('orchJob'),old=sel.value;const options='<option value="">All returned events</option>'+jobs.map(j=>`<option value="${esc(j.id)}">${esc(j.kind)} · ${esc(j.status)} · ${esc(String(j.id).slice(0,8))}</option>`).join('');if(sel.dataset.options!==options){sel.innerHTML=options;sel.dataset.options=options;if(jobs.some(j=>j.id===old))sel.value=old;}const events=(ok&&Array.isArray(localLedger.events)?localLedger.events:[]).filter(e=>!sel.value||e.job_id===sel.value);set('orchEventCount',ok?`${events.length} returned events · chronological ledger records`:'Local ledger unavailable');const current=jobs.find(j=>j.id===sel.value);const signature=JSON.stringify([ok,current,events]);if($('orchEvents').dataset.signature===signature)return;$('orchEvents').dataset.signature=signature;const tones={complete:'green',failed:'red',interrupted:'amber',checksum:'blue',store:'blue',promote:'blue',manifest:'blue'};$('orchEvents').innerHTML=(current?`<div class="orch-evidence"><b>${esc(current.kind)} · ${esc(current.status)}</b><p class="small">${esc(current.detail)}</p><p class="small mono">${esc(current.target||'No target reported')}</p></div>`:'')+(events.length?events.map(e=>`<div class="orch-event"><span class="iconbox ${tones[e.stage]||'muted'}">${ico(e.stage==='complete'?'checkcircle':e.stage==='failed'?'fail':e.stage==='interrupted'?'info':'activity')}</span><div><b>${esc(e.stage)}</b> <time>${esc(date(e.at))}</time><p class="small">${esc(e.detail)}</p><small class="mono">${esc(e.job_id||'Operation ID not reported')}</small></div></div>`).join(''):'<div class="empty">'+(ok?'No matching recorded events.':'Ledger unavailable.')+'</div>');}
$('orchSearch').oninput=orchLibrary;$('orchFilter').onchange=orchLibrary;$('orchJob').onchange=orchJournal;

// Advisory recovery workbench. All writes still use existing guarded controls.
function renderRecoveryLocal(a){
 const host=$('recoveryChecks');const markup=a.checks.map(c=>`<div class="recovery-check"><span class="status ${c.state==='pass'?'green':c.state==='blocked'?'amber':'muted'}">${ico(c.state==='pass'?'checkcircle':'info')} ${esc(c.state==='unknown'?'Manual review':c.state==='pass'?'Observed':'Blocked')}</span><div><b>${esc(c.label)}</b><p class="small">${esc(c.detail)}</p></div></div>`).join('');if(host.innerHTML!==markup)host.innerHTML=markup;
 set('recoveryState',a.state==='review'?'Review preconditions':a.state==='blocked'?'Blocked by observed preconditions':'Ledger unavailable');
 const p=a.preview;set('recoveryPreview',p?`Hypothetical only · generation ${p.generation} · current ${p.current} · previous ${p.previous||'none'}. Server must verify bytes and generation; no service change.`:'No pointer-change preview. Import and recovery do not change the staging pointer.');
 const list=$('recoveryIncidents');const signature=JSON.stringify(a.incidents);if(list.dataset.signature!==signature){list.dataset.signature=signature;list.innerHTML=a.incidents.length?a.incidents.map(j=>`<details><summary>${esc(j.kind)} · ${esc(j.status)} · ${esc(j.id)}</summary><p class="small">${esc(j.detail)}</p>${j.events.map(e=>`<p class="small mono">${esc(date(e.at))} · ${esc(e.stage)} · ${esc(e.detail)}</p>`).join('')}<p class="small">Inspect recorded evidence; verify artifacts and pointers independently before retrying.</p></details>`).join(''):'<p class="small">No incidents in the returned ledger sample (not a complete history).</p>';}
 set('recoveryReconcile',recoveryReconcile(recoveryAccepted,localLedger));set('recoveryStorageNote',recoveryStorageAvailable?'Review reminders saved in this browser profile; server claims remain authoritative.':'Browser storage unavailable: review reminders last only until page reload. Inspect the server journal before another action.');$('recoveryReview').hidden=!releaseNeedsReview;$('recoveryReviewed').disabled=!localLedger?.available||releaseBusy||releaseSubmitting;
}
$('recoveryReviewed').onclick=()=>{if(!localLedger?.available||releaseBusy||releaseSubmitting)return;recoveryWriteReview('release',false);$('releaseConfirm').value='';releaseNotice='Manual reconciliation acknowledged; review current preconditions and type a new confirmation.';set('releaseResult',releaseNotice);releaseConfirmState();};
$('retryReviewed').onclick=()=>{if(stale||!lastOverviewAt||retrySubmitting)return;recoveryWriteReview('retry',false);$('retryConfirm').value='';set('retryResult','Manual GitHub inspection acknowledged. Server eligibility checks still required.');updateRetry();};

// SOURCE: frontend/18-assurance-view.js
// Part 11: assurance presentation, scoped to the exact selected run; layout is visual only.
const alLabels={revision:'Exact revision',routing:'Workflow routing',gates:'CI quality gates',runner:'Runner readiness',archive:'Archive integrity',fence:'Final consistency'};
const alStates={passed:['Passed','green','#34d399','checkcircle'],failed:['Failed','red','#f87171','fail'],blocked:['Blocked','amber','#fbbf24','skip'],unavailable:['Unavailable','muted','#94a3b8','info'],unseen:['Not observed','muted','#64748b','pending'],planned:['Planned','muted','#64748b','pending']};
function alRows(){const rows=Array.isArray(evidenceReport?.rows)?evidenceReport.rows:[],q=$('alSearch').value.trim().toLowerCase(),f=$('alFilter').value;const visible=rows.filter(x=>(f==='all'||x.state===f)&&[alLabels[x.key],x.detail,x.state].some(v=>String(v??'').toLowerCase().includes(q)));const signature=JSON.stringify([!!evidenceReport,visible]);if($('evidenceRows').dataset.alSignature===signature&&$('evidenceRows').dataset.alReport===String(!!evidenceReport))return;$('evidenceRows').dataset.alSignature=signature;$('evidenceRows').dataset.alReport=String(!!evidenceReport);set('alMatches',evidenceReport?`${visible.length} of ${rows.length} returned checks`:'No inspection');$('evidenceRows').innerHTML=visible.length?visible.map(x=>{const [label,css,,icon]=alStates[x.state]||alStates.unseen;return `<tr><td><div class="workflowcell"><span class="workflowicon ${css}">${ico(uxIcons[x.key]||'shield')}</span><b>${esc(alLabels[x.key]||x.key)}</b></div></td><td><span class="status ${css}">${ico(icon)} ${label}</span></td><td>${esc(x.detail||'No detail reported')}<div class="small">${esc(date(x.observedAt))}</div></td></tr>`;}).join(''):`<tr><td colspan="3" class="muted">${evidenceReport?'No matching evidence.':'No inspection results.'}</td></tr>`;}
function alRender(){if(!alReady||currentView!=='assurance')return;const r=evidenceSelection(),steps=evidenceOrder.filter(k=>evidenceEnabled.has(k)),fresh=!!r&&!stale&&primaryScope;const rows=evidenceReport?.rows||[],counts=Object.fromEntries(['passed','failed','blocked','unavailable'].map(k=>[k,rows.filter(x=>x.state===k).length]));const total=steps.length?steps.length+2:0;set('alSelected',total||'—');set('alPassed',evidenceReport?counts.passed:'—');set('alFailed',evidenceReport?counts.failed:'—');set('alUnseen',evidenceReport?Math.max(0,total-counts.passed-counts.failed):'—');set('alRun',fresh?`#${r.id} / ${r.run_attempt}`:'—');set('alBranch',fresh?r.head_branch||'—':'—');set('alSha',fresh?r.head_sha:'—');const recorded=alMode==='recorded'&&!!evidenceReport;$('alPlanTab').setAttribute('aria-pressed',String(!recorded));$('alReportTab').setAttribute('aria-pressed',String(recorded));$('alReportTab').disabled=!evidenceReport;set('alGraphNote',recorded?'Recorded results · missing rows remain unobserved. Connectors follow requested order.':'Planned sequence · moving nodes does not change check order.');const keys=['revision',...(recorded?alReportSteps:steps),'fence'];const items=keys.map(k=>{const row=recorded?rows.find(x=>x.key===k):null,state=recorded?(row?.state||'unseen'):'planned',[label,css,color,icon]=alStates[state]||alStates.unseen;return {key:k,name:alLabels[k],description:recorded?(row?`${label} · ${row.detail||'No detail reported'} · ${date(row.observedAt)}`:'No returned evidence for this planned check.'):uxDescriptions[k],color:recorded?color:uxColors[k],icon:recorded?icon:uxIcons[k],status:label,css};});if(steps.length){uxDrawGraph($('alGraph'),keys.map((k,i)=>({key:k,after:i?[keys[i-1]]:[]})),[],recorded?'assurance-recorded':'assurance-plan',null,{identity:JSON.stringify([recorded,keys,recorded?evidenceReport.sha:null,recorded?evidenceReport.id:null,recorded?evidenceReport.attempt:null]),items,planMap:!recorded,evidenceMap:true});}else{uxCanvases.get($('alGraph'))?.observer.disconnect();uxCanvases.delete($('alGraph'));$('alGraph').innerHTML='<p class="empty">Select at least one supported verification check.</p>';}
 const unseen=evidenceReport?Math.max(0,total-rows.length):0,entries=[...Object.keys(counts).map(k=>[k,counts[k]]),['unseen',unseen]],denom=entries.reduce((n,[,v])=>n+v,0);let offset=0;const segments=entries.filter(([,n])=>n>0).map(([k,n])=>{const start=offset;offset+=n/denom*100;return `${alStates[k][2]} ${start}% ${offset}%`;});$('alDonut').style.background=evidenceReport&&segments.length?`conic-gradient(${segments.join(',')})`:'var(--line)';$('alDonut').setAttribute('aria-label',evidenceReport?entries.map(([k,n])=>`${alStates[k][0]} ${n}`).join(', '):'No recorded evidence');set('alRatio',evidenceReport?`${counts.passed}/${total}`:'—');if(evidenceReport){const pct=total?Math.round(counts.passed/total*100):0;set('evidenceCount',`${counts.passed}/${total} planned checks passed · ${rows.length} returned checks`);$('evidenceProgress').setAttribute('aria-valuenow',String(pct));$('evidenceProgress').firstElementChild.style.width=pct+'%';}$('alLegend').innerHTML=entries.map(([k,n])=>`<div><i style="background:${alStates[k][2]}"></i><span>${alStates[k][0]}</span><b>${evidenceReport?n:'—'}</b></div>`).join('');alRows();}
$('alPlanTab').onclick=()=>{alMode='planned';alRender();};$('alReportTab').onclick=()=>{if(evidenceReport){alMode='recorded';alRender();}};$('alSearch').oninput=alRows;$('alFilter').onchange=alRows;alReady=true;


// SOURCE: frontend/19-deployment-view.js
// Premium deployment presentation. Planned layout never changes execution behavior.
let dpReady=false;
const dpPlans={activate:[['layers','Staged archive','Use the current staging pointer.'],['shield','Verify archive','Revalidate checksum and supported static files.'],['server','Activate preview','Switch the local served frontend after validation.'],['history','Record outcome','Persist deployment generation and journal result.']],rollback:[['history','Previous archive','Select the previous deployment pointer.'],['shield','Revalidate files','Verify the previous archive and static files.'],['server','Switch preview','Restore previous served frontend after validation.'],['history','Record outcome','Persist rollback result and generation.']],resume:[['layers','Last activation','Use the last activated archive.'],['shield','Revalidate files','Verify the archive again.'],['server','Resume preview','Serve the verified static frontend locally.'],['history','Record outcome','Persist the resume result.']],stop:[['server','Current preview','Identify the current serving state.'],['shield','Validate request','Check exact archive and generation.'],['lock','Stop serving','Stop the local static preview.'],['history','Record outcome','Persist the stop result.']]};
const dpTones={passed:['Passed','green','var(--green)','checkcircle'],failed:['Failed','red','var(--red)','fail'],running:['Running','blue','var(--blue)','activity'],interrupted:['Interrupted','amber','var(--amber)','info'],other:['Other','muted','var(--muted)','pending']};
function dpEvents(){return deployData?.available&&Array.isArray(deployData.events)?deployData.events:[];}
function dpTone(e){return Object.hasOwn(dpTones,e.status)?e.status:'other';}
function dpRows(){const rows=dpEvents(),q=$('dpSearch').value.trim().toLowerCase(),filter=$('dpFilter').value;const matches=rows.filter(e=>(filter==='all'||dpTone(e)===filter)&&[e.kind,e.target,e.status,e.detail,e.at].some(v=>String(v??'').toLowerCase().includes(q)));set('dpMatches',deployData?.available?`${matches.length} of ${rows.length} returned operations`:'Local journal unavailable');const open=new Set([...$('deployRows').querySelectorAll('details[open]')].map(x=>x.dataset.record));$('deployRows').innerHTML=matches.length?matches.map((e,i)=>{const [name,css,,icon]=dpTones[dpTone(e)];const key=String(e.id??`${e.at}:${e.kind}:${i}`);return `<tr><td data-label="Operation"><b>${esc(e.kind)}</b></td><td data-label="Archive"><details data-record="${esc(key)}" ${open.has(key)?'open':''}><summary class="mono">${esc(e.target?.slice(0,12)||'—')}</summary><code>${esc(e.target||'No archive reported')}</code></details></td><td data-label="Outcome"><span class="status ${css}">${ico(icon)} ${name}</span></td><td data-label="Detail">${esc(e.detail||'—')}</td><td data-label="Recorded">${esc(date(e.at))}</td></tr>`;}).join(''):`<tr><td colspan="5" class="empty">${deployData?.available?'No matching recorded operations.':'Local journal unavailable.'}</td></tr>`;}
function dpRender(){const d=deployData,ok=!!d?.available,k=$('deployKind').value,plan=dpPlans[k];const nodes=plan.map((_,i)=>({key:'stage'+i,after:i?['stage'+(i-1)]:[]}));const items=plan.map(([icon,name,description],i)=>({key:'stage'+i,name,description:description+' Planned stage, not evidence.',status:'Planned',css:'muted',color:['var(--ux-teal)','var(--amber)','var(--blue)','var(--ux-violet)'][i],icon}));uxDrawGraph($('dpGraph'),nodes,[nodes.map(n=>n.key)],'deployment-'+k,null,{planMap:true,topology:true,identity:k,items,topologyLabel:'Planned local deployment sequence',topologyNote:'Fixed operation sequence. Moving nodes changes layout only.'});set('dpGraphNote','Planned '+k+' sequence · actual outcomes are recorded below.');set('dpServing',!ok?'Serving observation unavailable.':d.serving?`Actually serving archive ${d.serving.id} · commit ${d.serving.sha}`:'No active preview reported.');$('dpServing').style.overflowWrap='anywhere';const rows=dpEvents();set('dpCount',ok?rows.length:'—');const counts=Object.keys(dpTones).map(key=>[key,rows.filter(e=>dpTone(e)===key).length]);let offset=0;const segments=counts.filter(([,n])=>n>0).map(([key,n])=>{const start=offset;offset+=n/rows.length*100;return `${dpTones[key][2]} ${start}% ${offset}%`;});$('dpDonut').style.background=ok&&segments.length?`conic-gradient(${segments.join(',')})`:'var(--line)';$('dpDonut').setAttribute('aria-label',ok?counts.map(([key,n])=>`${dpTones[key][0]} ${n}`).join(', '):'Journal unavailable');set('dpRatio',ok&&rows.length?`${counts[0][1]}/${rows.length}`:'—');$('dpLegend').innerHTML=counts.map(([key,n])=>`<div><i style="background:${dpTones[key][2]}"></i><span>${dpTones[key][0]}</span><b>${ok?n:'—'}</b></div>`).join('');const sig=JSON.stringify([ok,rows]);if($('dpTimeline').dataset.signature!==sig){$('dpTimeline').dataset.signature=sig;$('dpTimeline').innerHTML=rows.slice(0,8).map(e=>{const [label,css,,icon]=dpTones[dpTone(e)];return `<div class="orch-event"><span class="iconbox ${css}">${ico(icon)}</span><div><b>${esc(e.kind)} · ${label}</b> <time>${esc(date(e.at))}</time><p class="small">${esc(e.detail)}</p><small class="mono">${esc(e.target?.slice(0,12)||'—')}</small></div></div>`;}).join('')||`<p class="empty">${ok?'No recorded operations.':'Local journal unavailable.'}</p>`;dpRows();}}
$('dpSearch').oninput=dpRows;$('dpFilter').onchange=dpRows;dpReady=true;


// SOURCE: frontend/20-delivery-view.js
// Premium UX Part 13: planned delivery phases and bounded observed inventory.
let dlPage=0;
const dlPhase=[['terminal','Prepare','Lockfile install, repository structure, TypeScript, production build'],['chart','Validate build','Bundle budgets, Vitest regression, public assets, equipment assets'],['shield','Verify behavior','Chromium setup, authenticated browser, Arena responsive, Arena multi-tab'],['disk','Verify & package','Dependency audit, build integrity, tracked source integrity, archive + SHA-256']];
const dlState=x=>$('dlType').value==='releases'?(x.draft===true?'Draft':x.draft===false&&x.prerelease===true?'Prerelease':x.draft===false&&x.prerelease===false?'Published':'Unknown'):$('dlType').value==='artifacts'?(x.expired===true?'Expired':x.expired===false?'Listed':'Unknown'):'Record only';
const dlName=x=>String(x.environment??x.name??x.tag_name??'—');
const dlDate=x=>$('dlType').value==='artifacts'?x.expires_at||null:$('dlType').value==='releases'?x.published_at||null:x.created_at||null;
const dlBytes=n=>Number.isSafeInteger(n)&&n>=0?`${(n/1048576).toFixed(2)} MiB`:'—';
function dlRender(){const rel=opRows('releases'),art=opRows('artifacts'),dep=opRows('deployments');const states=rel&&[rel.filter(x=>x.draft===false&&x.prerelease===false).length,rel.filter(x=>x.draft===false&&x.prerelease===true).length,rel.filter(x=>x.draft===true).length];const unknown=rel&&rel.length-states.reduce((a,b)=>a+b,0);set('dlDeploy',dep?.length??'—');set('dlPublished',states?.[0]??'—');set('dlArtifacts',art?.length??'—');const known=art&&art.every(x=>Number.isSafeInteger(x.size_in_bytes)&&x.size_in_bytes>=0);set('dlBytes',known?dlBytes(art.reduce((n,x)=>n+x.size_in_bytes,0)):'—');set('dlRatio',rel?`${states[0]}/${rel.length}`:'—');const names=['Published','Prerelease','Draft','Unknown'],colors=['var(--green)','var(--blue)','var(--amber)','var(--muted)'],counts=rel?[...states,unknown]:null;let offset=0;const segments=rel?.length?counts.map((n,i)=>{const start=offset;offset+=n/rel.length*100;return `${colors[i]} ${start}% ${offset}%`;}):[];$('dlRing').style.background=segments.length?`conic-gradient(${segments.join(',')})`:'var(--line)';$('dlRing').setAttribute('aria-label',counts?names.map((n,i)=>`${n} ${counts[i]}`).join(', '):'Release composition unavailable');$('dlLegend').innerHTML=names.map((n,i)=>`<div><i style="background:${colors[i]}"></i>${n}<b>${counts?.[i]??'—'}</b></div>`).join('');if(currentView==='delivery'){const nodes=dlPhase.map((_,i)=>({key:'phase'+i,after:i?['phase'+(i-1)]:[]}));const items=dlPhase.map(([icon,name,description],i)=>({key:'phase'+i,name,description:description+' · Required by local script; not executed here.',status:'4 planned gates',css:'muted',color:['var(--ux-teal)','var(--amber)','var(--blue)','var(--ux-violet)'][i],icon}));uxDrawGraph($('dlGraph'),nodes,[nodes.map(n=>n.key)],'delivery-phases',null,{planMap:true,topology:true,identity:'delivery-plan-v1',items,topologyLabel:'Planned delivery phases',topologyNote:'Four groups of four sequential required script gates. Layout does not change execution.'});}dlTable();}
function dlTable(){const k=$('dlType').value,source=opRows(k),q=$('dlSearch').value.trim().toLowerCase(),f=$('dlFilter').value,sort=$('dlSort').value;const rows=(source||[]).filter(x=>(f==='all'||dlState(x)===f)&&[dlName(x),x.ref,x.sha,x.tag_name,x.id,x.run_id,dlState(x)].some(v=>String(v??'').toLowerCase().includes(q)));rows.sort((a,b)=>{if(sort==='name')return dlName(a).localeCompare(dlName(b));const t1=Date.parse(dlDate(a)),t2=Date.parse(dlDate(b));return !Number.isFinite(t1)?(Number.isFinite(t2)?1:0):!Number.isFinite(t2)?-1:(t2-t1)*(sort==='old'?-1:1);});const pages=Math.max(1,Math.ceil(rows.length/10));dlPage=Math.min(Math.max(0,dlPage),pages-1);set('dlCount',source===null?'Inventory unavailable':`${rows.length} of ${source.length} listed · observed ${date(opsData[k].observedAt)} · bounded page`);set('dlPage',source===null?'—':`Page ${dlPage+1} of ${pages}`);$('dlPrev').disabled=dlPage===0;$('dlNext').disabled=dlPage>=pages-1;const heads=k==='deployments'?['Environment / revision','Ref','Recorded at','Actions']:k==='releases'?['Release / tag','State','Recorded at','Actions']:['Artifact','Size / state','Expiration','Source'];const text=v=>esc(v??'—');const rowsHtml=rows.slice(dlPage*10,dlPage*10+10).map(x=>{const st=dlState(x),css=st==='Published'?'green':st==='Prerelease'||st==='Draft'?'amber':st==='Expired'?'red':'muted';const badge=`<span class="status ${css}"><span class="dot"></span>${esc(st)}</span>`;const name=`<b>${text(dlName(x))}</b><details><summary>Record evidence</summary><p class="small mono">ID ${text(x.id)}</p><p class="small mono">${k==='deployments'?'Commit '+text(x.sha):k==='releases'?'Tag '+text(x.tag_name):'Source run '+text(x.run_id)}</p><p class="small">${k==='artifacts'?'Expiration':k==='releases'?'Published':'Created'} ${date(dlDate(x))}</p></details>`;return `<tr><td>${name}</td><td>${k==='deployments'?text(x.ref)+'<div class="small">Record only</div>':k==='artifacts'?dlBytes(x.size_in_bytes)+'<div>'+badge+'</div>':badge}</td><td>${date(k==='artifacts'?x.expires_at:dlDate(x))}</td><td>${k==='deployments'?ghLink('deployments','Inspect'):k==='releases'?ghLink('releases','Registry'):Number.isSafeInteger(x.run_id)&&x.run_id>0?ghLink('actions/runs/'+x.run_id,'Open run'):'—'}</td></tr>`;}).join('');$('deliveryContent').innerHTML=source===null?'<p class="empty">Data unavailable. Refresh to retry.</p>':`<table><thead><tr>${heads.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rowsHtml||'<tr><td colspan="4" class="muted">No matching records.</td></tr>'}</tbody></table>`;}
$('dlType').onchange=()=>{const k=$('dlType').value;$('dlSort').options[0].textContent=k==='artifacts'?'Latest expiration':k==='releases'?'Latest publication':'Newest first';$('dlSort').options[1].textContent=k==='artifacts'?'Earliest expiration':k==='releases'?'Earliest publication':'Oldest first';const states=k==='releases'?['Published','Prerelease','Draft','Unknown']:k==='artifacts'?['Listed','Expired','Unknown']:['Record only'];$('dlFilter').innerHTML='<option value="all">All states</option>'+states.map(x=>`<option>${x}</option>`).join('');dlPage=0;dlTable();};$('dlSearch').oninput=$('dlFilter').onchange=$('dlSort').onchange=()=>{dlPage=0;dlTable();};$('dlPrev').onclick=()=>{dlPage--;dlTable();};$('dlNext').onclick=()=>{dlPage++;dlTable();};

// SOURCE: frontend/21-workspace-preferences.js
// Presentation-only preferences; no data, secrets, or action settings persisted.
const uxPrefsKey='repx-studio-display-v1';
const uxRememberViewKey='repx-studio-remember-view-v1';
const uxLastViewKey='repx-studio-last-view-v1';
const uxPrefsDefault=()=>({density:'comfortable',motion:'system',graphMap:false});
function uxPrefsNormalize(value){return {density:value?.density==='compact'?'compact':'comfortable',motion:value?.motion==='reduce'?'reduce':'system',graphMap:value?.graphMap===true};}
let uxPrefs=uxPrefsDefault();try{uxPrefs=uxPrefsNormalize(JSON.parse(localStorage.getItem(uxPrefsKey)||'null'));}catch{}
let uxRememberView=false;try{uxRememberView=localStorage.getItem(uxRememberViewKey)==='1';}catch{}
function uxSaveLastView(view){if(!uxRememberView)return;try{localStorage.setItem(uxLastViewKey,view);}catch{}}
function uxApplyPrefs(persist=false,applyMaps=true){const doc=document.documentElement;doc.dataset.uxDensity=uxPrefs.density;doc.dataset.uxMotion=uxPrefs.motion;doc.dataset.graphMap=uxPrefs.graphMap?'on':'off';$('uxDensity').value=uxPrefs.density;$('uxMotion').value=uxPrefs.motion;$('uxMapDefault').checked=uxPrefs.graphMap;if($('uxRememberView'))$('uxRememberView').checked=uxRememberView;if(applyMaps)for(const [root,canvas] of uxCanvases)if(root.contains(canvas.viewport))canvas.showMap(uxPrefs.graphMap);if(persist){try{localStorage.setItem(uxPrefsKey,JSON.stringify(uxPrefs));if(uxRememberView)localStorage.setItem(uxRememberViewKey,'1');else{localStorage.removeItem(uxRememberViewKey);localStorage.removeItem(uxLastViewKey);}set('uxPrefsStatus','Display preferences saved on this browser.');}catch{set('uxPrefsStatus','Browser storage unavailable. Changes apply only to this page.');}}}
let uxPrefsReturn=null;
$('uxPreferences').onclick=()=>{if(document.querySelector('dialog[open]'))return;const mobile=document.body.classList.contains('navopen');uxPrefsReturn=mobile?$('menu'):$('uxPreferences');if(mobile)closeNav(false);$('uxPreferencesDialog').showModal();$('uxDensity').focus();};
$('uxPrefsClose').onclick=()=>$('uxPreferencesDialog').close();$('uxPreferencesDialog').addEventListener('close',()=>uxPrefsReturn?.focus({preventScroll:true}));
for(const id of ['uxDensity','uxMotion','uxMapDefault','uxRememberView'])$(id)?.addEventListener('change',()=>{const oldMap=uxPrefs.graphMap;uxPrefs=uxPrefsNormalize({density:$('uxDensity').value,motion:$('uxMotion').value,graphMap:$('uxMapDefault').checked});uxRememberView=$('uxRememberView')?.checked===true;uxApplyPrefs(true,oldMap!==uxPrefs.graphMap);});
$('uxPrefsReset').onclick=()=>{uxPrefs=uxPrefsDefault();uxRememberView=false;uxApplyPrefs(true);};uxApplyPrefs();
if(uxRememberView){try{const savedView=localStorage.getItem(uxLastViewKey);if(savedView&&savedView!=='overview'&&document.querySelector(`a[data-view="${savedView}"]`)&&!(typeof restrictedViews!=='undefined'&&!primaryScope&&restrictedViews.has(savedView)))changeView(savedView);}catch{}}

// SOURCE: frontend/22-analytics-intelligence-view.js
// Render advisory metrics only; no new requests or actions.
const aiSigned=(n,unit)=>Number.isFinite(n)?`${n>0?'+':''}${n.toFixed(1)}${unit}`:'—';
function aiRenderComparison(rows,anchor,fresh){
 const analysis=analyticsComparisons(fresh?rows:[],fresh?anchor:null),inventory=rfInventory();
 set('aiSampleNote',fresh?`${analysis.groups.length} observed workflow/branch groups · latest attempts within filtered sample · ${analysis.excluded} ineligible latest records · ${analysis.conflicts} conflicting attempt identities`:'Fresh GitHub observations unavailable. Comparisons cleared.');
 const known=inventory?.filter(r=>r.status==='online'&&typeof r.busy==='boolean')??[],busy=known.filter(r=>r.busy).length;
 set('aiRunnerSnapshot',inventory!==null?`Runner snapshot · ${busy} busy / ${known.length} online with known busy state · ${inventory.length} visible records · ${date(runnerObservedAt)}. Not historical utilization or workflow attribution.`:'Fresh runner inventory unavailable. No utilization inferred.');
 $('aiWorkflowCards').innerHTML=analysis.groups.length?analysis.groups.map(g=>{
  const half=(s,label)=>`<div><span class="small">${label}</span><div class="ai-bar" role="img" aria-label="${s.success} successes out of ${s.n} completed"><span style="width:${s.n?s.success/s.n*100:0}%"></span></div><b>${s.success}/${s.n} passed</b><div class="small">${s.failed} failed · ${s.other} other</div><div class="small">${esc(date(s.first))} – ${esc(date(s.last))}</div><div class="small">Median success: ${fmt(s.median)} (${s.timed} timed)</div></div>`;
  const a=g.anomaly;return `<article class="ai-card"><h3>${esc(g.name)}</h3><p class="ai-label">${esc(g.branch)} · ${g.total} eligible runs · ${g.id===null?'label match (may be ambiguous)':`workflow #${g.id}`}</p>${g.comparable?`<div class="ai-value">${aiSigned(g.delta,' pp')}</div><p class="small">Recent vs earlier success share</p><div class="ai-comparison">${half(g.earlier,'Earlier')}${half(g.recent,'Recent')}</div><p class="small">Median successful elapsed change: ${aiSigned(g.durationDelta,'%')}</p>`:'<p class="small">Insufficient separated samples for comparison (4 per half required).</p>'}${a?.slow?`<p class="ai-alert small">Slow-duration flag · #${a.runId} attempt ${a.attempt} · ${fmt(a.actual)} vs ${fmt(a.median)} prior median · ${a.n} baseline runs. Review exact run evidence.</p>`:a?`<p class="small">No slow-duration flag under this rule (${a.n} prior successful timings).</p>`:'<p class="small">Slow-duration test unavailable or ineligible.</p>'}</article>`;
 }).join(''):'<p class="empty">No eligible fresh completed run observations.</p>';
}
function aiRenderForecast(data){
 const valid=typeof data?.observedAt==='string'&&Number.isFinite(Date.parse(data.observedAt));set('aiForecastNote',valid?`Local observations · ${date(data.observedAt)} · independent of chart filters`:'Local telemetry unavailable. Scenarios cleared.');
 $('aiForecastCards').innerHTML=[['cpu','Host CPU'],['memory','Host RAM used'],['vmCpu','VM CPU']].map(([key,label])=>{const t=analyticsResourceTrend(data?.points,key,valid?data.observedAt:null);return `<article class="ai-card"><h3>${label}</h3>${t.current!==undefined?`<p class="ai-value">${pct(t.current)}</p><p class="small">Latest measured · ${date(t.at)}</p>`:'<p class="ai-value">—</p>'}<p class="small">${esc(t.reason)}</p><p class="small">${t.n} continuous samples · ${t.span.toFixed(1)} min</p>${t.slope!==undefined?`<p class="small">Slope ${aiSigned(t.slope,' pp/min')} · R² ${t.r2===null?'—':t.r2.toFixed(2)} · RMSE ${t.rmse.toFixed(1)} pp</p>`:''}${t.state==='scenario'?`<p class="small"><b>${pct(t.projection)}</b> at +${t.horizon.toFixed(1)} min if trend continues.</p>${t.crossing!==null?`<p class="small ai-alert">85% advisory threshold scenario in ${t.crossing.toFixed(1)} min. Inspect measured capacity before adding load.</p>`:'<p class="small">No modeled crossing within this horizon; not assurance of safety.</p>'}`:''}</article>`;}).join('');
}

// SOURCE: frontend/23-adaptive-overview.js
// Adaptive overview: only presentation; never changes run selection or execution permissions.
(()=>{const main=$('main'),bar=$('mobileOverview'),buttons=[...bar.querySelectorAll('[data-mobile-overview]')];
 const select=mode=>{if(!['summary','topology','detail'].includes(mode)||(!primaryScope&&mode==='topology'))return;main.dataset.mobileOverview=mode;for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.mobileOverview===mode));if(mode==='topology')requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));};
 for(const b of buttons){if(!primaryScope&&b.dataset.mobileOverview==='topology')b.hidden=true;b.addEventListener('click',()=>select(b.dataset.mobileOverview));}select('summary');
})();

// SOURCE: frontend/24-agent-orchestration.js
// V15: Deterministic Agent Lifecycle State Machine, Antigravity Adapter & Human Approval Centre
let v15State=null,v15SelectedTaskId=null,v15AuditRowsData=[],v15OrchBusy=false,v15ActionBusy=false,v15FastTimer=null;
const v15PrimaryFlow=['IDLE','IMPLEMENTING','HANDOFF','VALIDATING','AWAITING_APPROVAL','APPROVED','DELIVERY_AUTHORIZED','COMPLETE'];
const v15StateTones={
 IDLE:'muted',IMPLEMENTING:'blue',HANDOFF:'amber',VALIDATING:'blue',
 AWAITING_APPROVAL:'amber',APPROVED:'green',DELIVERY_AUTHORIZED:'amber',COMPLETE:'green',
 FAILED:'red',REPAIR_AUTHORIZED:'amber',REPAIRING:'blue',
 DISCONNECTED:'red',BLOCKED:'red',CANCELLED:'muted',
 TIMED_OUT:'red',RECOVERY_REQUIRED:'red',EVIDENCE_STALE:'amber'
};
const v15Badge=(text,css='muted',icon='activity')=>`<span class="status ${css}">${ico(icon)}${esc(text)}</span>`;
const v15Task=()=>v15State?.tasks?.find(t=>t.taskId===(v15SelectedTaskId||v15State?.selectedTaskId))||v15State?.tasks?.[0]||null;

async function v15Post(endpoint,body){
 if(!v15State?.token)await v15LoadState();
 const r=await fetch(endpoint,{
  method:'POST',
  headers:{'X-RepX-Monitor':'1','X-RepX-Orchestration-Token':v15State?.token||'','Content-Type':'application/json'},
  body:JSON.stringify(body||{}),
  signal:AbortSignal.timeout(120000),
 });
 const v=await safeJson(r);
 if(!r.ok)throw Error(v.error||`Request rejected (${r.status})`);
 return v;
}

async function v15LoadState(taskId=v15SelectedTaskId){
 if(!primaryScope||v15OrchBusy)return;
 v15OrchBusy=true;
 try{
  const qs=taskId?`?taskId=${encodeURIComponent(taskId)}`:'';
  v15State=await get(`/api/orchestration/state${qs}`);
  v15SelectedTaskId=v15State?.selectedTaskId||null;
  v15RenderAll();
  v15ScheduleFastPoll();
 }catch(e){
  if($('v15ApprovalStatus'))set('v15ApprovalStatus',e.message||'V15 orchestration state unavailable.');
 }finally{v15OrchBusy=false;}
}

async function v15LoadAudit(){
 if(!primaryScope)return;
 try{
  const data=await get('/api/orchestration/audit?limit=150');
  v15AuditRowsData=Array.isArray(data?.audit)?data.audit:[];
  v15RenderAudit();
 }catch{
  if($('v15AuditCount'))set('v15AuditCount','Unable to load local orchestration audit log.');
 }
}

function v15ScheduleFastPoll(){
 clearTimeout(v15FastTimer);v15FastTimer=null;
 const active=Array.isArray(v15State?.activeValidationIds)&&v15State.activeValidationIds.length>0;
 if(active&&!document.hidden&&['orchestration','assurance','overview'].includes(currentView)){
  v15FastTimer=setTimeout(()=>v15LoadState(v15SelectedTaskId),2000);
 }
}

function v15RenderMission(){
 const strip=$('v15MissionStrip');if(!strip)return;
 strip.hidden=!primaryScope;if(!primaryScope)return;
 const t=v15Task();const conns=Array.isArray(v15State?.connections)?v15State.connections:[];
 const activeConn=conns.find(c=>['active','connected','running'].includes(c.status))||conns[0];
 const tasks=Array.isArray(v15State?.tasks)?v15State.tasks:[];
 const awaitingCount=tasks.filter(x=>['AWAITING_APPROVAL','APPROVED','DELIVERY_AUTHORIZED'].includes(x.state)).length;
 const recCount=tasks.filter(x=>x.state==='RECOVERY_REQUIRED').length;
 set('v15MissionTask',t?`${t.title} (${t.currentSha?.slice(0,8)||'no sha'})`:'No active V15 engineering task');
 const stEl=$('v15MissionState');
 if(stEl){stEl.textContent=t?t.state:'IDLE';stEl.className=`status ${v15StateTones[t?.state]||'muted'}`;}
 set('v15MissionAgent',activeConn?`Antigravity: ${activeConn.status} (${activeConn.stateSource})`:'Antigravity: idle / hooks ready');
 set('v15MissionPending',`${awaitingCount} pending sign-off · ${recCount} recovery`);
}

function v15RenderAudit(){
 const tbody=$('v15AuditRows');if(!tbody||currentView!=='security')return;
 const q=($('v15AuditSearch')?.value||'').trim().toLowerCase();
 const cat=$('v15AuditCat')?.value||'all';
 const rows=v15AuditRowsData.filter(a=>(cat==='all'||a.category===cat)&&[a.category,a.action,a.actor,a.taskId,a.revisionSha,a.outcome,a.detail].some(v=>String(v??'').toLowerCase().includes(q)));
 set('v15AuditCount',`${rows.length} of ${v15AuditRowsData.length} local audit entries`);
 tbody.innerHTML=rows.length?rows.slice(0,100).map(a=>`<tr><td class="mono small">${esc(date(a.createdAt))}</td><td><b>${esc(a.category)}</b><div class="small mono">${esc(a.action)}</div></td><td>${esc(a.actor)}</td><td class="small mono">${esc(a.taskId||'—')}${a.revisionSha?`<div>${esc(a.revisionSha.slice(0,12))}</div>`:''}</td><td><span class="status ${a.outcome==='failed'||a.outcome==='stopped'?'red':a.outcome==='invalidated'?'amber':'muted'}">${esc(a.outcome)}</span><div class="small">${esc(a.detail)}</div></td></tr>`).join(''):'<tr><td colspan="5" class="empty">No matching local audit entries.</td></tr>';
}

function v15RenderDeployNote(){
 const note=$('v15DeployApprovalNote');if(!note)return;
 const stagedId=deployData?.staged||localLedger?.staging?.current_id||null;
 const stagedSha=localLedger?.releases?.find?.(x=>x.id===stagedId)?.commit_sha||deployData?.serving?.sha||null;
 const approvals=Array.isArray(v15State?.allApprovals)?v15State.allApprovals:(v15State?.approvals||[]);
 const match=stagedSha?approvals.find(a=>a.scope==='local_revision'&&a.decision==='approved'&&!a.invalidatedAt&&a.commitSha===stagedSha):null;
 if(!stagedSha){set('v15DeployApprovalNote','Stage a verified archive to match against V15 local revision approvals.');return;}
 set('v15DeployApprovalNote',match?`V15 local approval ACTIVE for staged commit ${stagedSha.slice(0,12)} (${match.actor}, digest ${match.evidenceDigest?.slice(0,12)}).`:`No active V15 local approval matched to staged commit ${stagedSha.slice(0,12)}. Preview requires explicit archive generation confirmation.`);
}

function v15RenderOrchestration(){
 if(currentView!=='orchestration'||!v15State)return;
 const tasks=v15State.tasks||[],t=v15Task(),profiles=v15State.profiles||[];
 const sel=$('v15TaskSelect'),profSel=$('v15TaskProfile');
 const taskOpts=tasks.length?tasks.map(x=>`<option value="${esc(x.taskId)}">${esc(x.title)} · ${esc(x.state)} · ${esc(x.currentSha?.slice(0,8)||'')}</option>`).join(''):'<option value="">No tasks created yet</option>';
 if(sel.dataset.sig!==taskOpts){sel.innerHTML=taskOpts;sel.dataset.sig=taskOpts;}
 if(t)sel.value=t.taskId;
 const profOpts=profiles.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} (${p.gates?.length||0} gates · ${p.releaseEligible?'Release policy':'Quick dev only'})</option>`).join('');
 if(profSel.dataset.sig!==profOpts){profSel.innerHTML=profOpts;profSel.dataset.sig=profOpts;}
 const rec=v15State.reconcileSummary;
 set('v15RecoveryNotice',rec&&rec.recoveredTasks>0?`Startup recovery moved ${rec.recoveredTasks} interrupted task(s) to RECOVERY_REQUIRED (no automatic replay).`:'State persisted transactionally in local SQLite.');

 const st=t?.state||'IDLE';
 $('v15StateFlow').innerHTML=[...v15PrimaryFlow,...(!v15PrimaryFlow.includes(st)?[st]:[])].map(s=>{
  const isAct=t&&s===st;const tone=isAct?(v15StateTones[st]==='red'?'bad':v15StateTones[st]==='amber'?'warn':'active'):'';
  return `<span class="v15-state-node ${tone}">${esc(s)}</span>`;
 }).join('');

 set('v15TaskStateBadge',t?t.state:'No task');
 set('v15TaskBranch',t?`Branch ${t.branch} · profile ${t.gateProfileId}`:'Create or select a task');
 set('v15TaskSha',t?.currentSha?t.currentSha.slice(0,12):'—');
 set('v15TaskRepo',t?`${t.repository} · ${t.repoPath}`:'—');
 set('v15TaskAttempts',t?`${t.attemptCount} / ${t.repairCount} repairs (max ${t.maxRepairs})`:'—');
 set('v15TaskConversation',t?.conversationId?`Session ${t.conversationId.slice(0,14)}…`:'No Antigravity session bound');
 const latestVal=(v15State.validations||[])[0]||null;
 set('v15TaskDigest',latestVal?.evidenceDigest?latestVal.evidenceDigest.slice(0,12):'—');
 const cfgTag=latestVal?.gateConfigDigest?`cfg ${latestVal.gateConfigDigest.slice(0,8)}`:'';
 const modeTag=latestVal?.executionMode==='isolated_vm'?'Isolated VM':latestVal?.executionMode==='trusted_local'?'Trusted local (not OS sandbox)':'';
 const gateTag=latestVal?.gateSummary?.label?` · ${latestVal.gateSummary.label}`:'';
 set('v15TaskObs',latestVal?`${latestVal.status}${gateTag}${modeTag?' · '+modeTag:''}${cfgTag?' · '+cfgTag:''} · ${latestVal.releaseEligible?'Release-eligible':'Quick dev only'}`:'No validation run yet');

 const trRows=v15State.transitions||[];
 set('v15TransitionCount',`${trRows.length} transitions`);
 $('v15TransitionRows').innerHTML=trRows.length?trRows.map(x=>`<tr><td class="mono">${x.seq}</td><td><span class="mono small">${esc(x.fromState||'INIT')}</span> → <b>${esc(x.toState)}</b></td><td class="mono small">${esc(x.eventType)}</td><td>${esc(x.actor)}</td><td class="mono small">${esc(x.revisionSha?.slice(0,10)||'—')}</td><td class="small">${esc(x.reason)}</td><td class="small">${esc(date(x.createdAt))}</td></tr>`).join(''):'<tr><td colspan="7" class="empty">No transitions yet.</td></tr>';

 const caps=v15State.capabilities||{};
 const capPills=[
  ['Hooks relay',caps.hooksSupported!==false,'green'],
  ['ConversationService',caps.conversationServiceConfigured?'Configured':'Not in Studio env',caps.conversationServiceConfigured?'green':'muted'],
  ['In-place resume',false,'Manual handoff only'],
  ['Remote stop',false,'Manual UI stop only'],
 ];
 $('v15AgentCaps').innerHTML=capPills.map(([label,ok,txt])=>`<span class="chip"><span class="dot ${ok===true?'green':txt==='muted'?'muted':'amber'}"></span>${esc(label)}: ${esc(typeof ok==='string'?ok:typeof txt==='string'&&ok===false?txt:ok?'Supported':'Manual')}</span>`).join('');
 const conns=v15State.connections||[];
 $('v15AgentConnections').innerHTML=conns.length?conns.map(c=>`<div class="v15-conn-item"><div><b>${esc(c.connectionId)}</b> · <span class="small mono">${esc(c.conversationId||'no session id')}</span><div class="small">${esc(c.workspacePath||'No workspace')} · source: ${esc(c.stateSource)} · hb: ${esc(date(c.lastHeartbeatAt))}</div></div>${v15Badge(c.status,c.status==='active'||c.status==='connected'?'green':c.status==='disconnected'?'red':'amber','activity')}</div>`).join(''):'<div class="empty">No Antigravity connections registered yet. Use Register &amp; probe or install hooks.</div>';
 if(v15State.bridgeTokenPath){
  set('v15HookTokenPath',`Bridge token file (mode 0600): ${v15State.bridgeTokenPath}`);
  set('v15HookSnippet',`# Set REPX_STUDIO_URL=http://127.0.0.1:${location.port||8787} and REPX_BRIDGE_TOKEN=<contents of bridge token file>\nnode "${(t?.repoPath||'D:\\\\WorkStation\\\\CI-CD-Studio').replaceAll('"','')}\\\\antigravity\\\\hook-relay.mjs" Stop`);
 }

 const hasTask=!!t;
 const validPass=latestVal?.status==='PASS'&&!!latestVal?.evidenceDigest;
 const releasePass=validPass&&latestVal?.releaseEligible===true;
 $('v15BtnValidate').disabled=v15ActionBusy||!hasTask||!['HANDOFF','FAILED','EVIDENCE_STALE','TIMED_OUT','RECOVERY_REQUIRED'].includes(st);
 $('v15BtnReviewEvidence').disabled=!hasTask||!latestVal;
 $('v15BtnCheckFreshness').disabled=v15ActionBusy||!hasTask||!latestVal;
 $('v15BtnReject').disabled=v15ActionBusy||!hasTask||st!=='AWAITING_APPROVAL';
 $('v15BtnRepair').disabled=v15ActionBusy||!hasTask||!['FAILED','BLOCKED','TIMED_OUT'].includes(st)||!latestVal;
 $('v15BtnCancel').disabled=v15ActionBusy||!hasTask||['COMPLETE','CANCELLED'].includes(st);
 $('v15BtnApproveLocal').disabled=v15ActionBusy||!hasTask||st!=='AWAITING_APPROVAL'||!releasePass;
 $('v15BtnAuthorizeDelivery').disabled=v15ActionBusy||!hasTask||st!=='APPROVED'||!releasePass;
 if($('v15BtnConfirmDelivery'))$('v15BtnConfirmDelivery').disabled=v15ActionBusy||!hasTask||st!=='DELIVERY_AUTHORIZED'||!releasePass;
 $('v15ManualHandoffBtn').disabled=v15ActionBusy||!hasTask||!['IDLE','IMPLEMENTING','REPAIR_AUTHORIZED','REPAIRING'].includes(st);
 $('v15RecoverBox').hidden=!hasTask||st!=='RECOVERY_REQUIRED';
 if(t&&st==='DELIVERY_AUTHORIZED'&&$('v15ApprovalStatus')){
  set('v15ApprovalStatus',`Delivery authorized for ${t.currentSha?.slice(0,12)||'revision'} — NOT yet delivered. Execute GitHub push/PR manually, then confirm delivery.`);
 }else if(t&&validPass&&latestVal?.releaseEligible===false&&$('v15ApprovalStatus')){
  set('v15ApprovalStatus',`Passing run ${latestVal.validationId} used quick/non-release profile (${latestVal.gateConfigVersion}) and cannot authorize approval or delivery.`);
 }

 const approvals=v15State.approvals||[];
 $('v15ApprovalRows').innerHTML=approvals.length?approvals.map(a=>`<tr><td class="small">${esc(a.scope)}</td><td>${v15Badge(a.invalidatedAt?'REVOKED':a.decision,a.invalidatedAt?'red':a.decision==='approved'||a.decision==='authorized'?'green':'red','shield')}</td><td class="mono small">${esc(a.commitSha?.slice(0,12))}</td><td class="mono small">${esc(a.evidenceDigest?.slice(0,12))}</td><td class="small">${esc(a.actor)}${a.invalidatedReason?`<div class="small red">${esc(a.invalidatedReason)}</div>`:''}</td></tr>`).join(''):'<tr><td colspan="5" class="empty">No approval records yet for this task.</td></tr>';

 const pkgs=v15State.repairPackages||[],latestPkg=pkgs[0]||null;
 $('v15CopyRepairPrompt').disabled=!latestPkg;
 set('v15FailureSummary',latestPkg?`Class: ${latestPkg.failureClass} · Repeated count: ${latestPkg.repeatedFailureCount}${latestPkg.escalated?' · ESCALATED (review manually)':''} · Mode: ${latestPkg.dispatchMode}`:'No failed gate or repair package recorded for selected task.');
 $('v15RepairList').innerHTML=pkgs.length?pkgs.map(p=>`<div class="v15-repair-pkg"><div class="orch-head"><b>${esc(p.packageId)} · ${esc(p.failureClass)}</b>${v15Badge(p.escalated?'ESCALATED':p.dispatchMode,p.escalated?'red':'amber','info')}</div><div class="small mono">Commit ${esc(p.revisionSha)} · Fingerprint ${esc(p.failureFingerprint)} · Authorized ${esc(date(p.authorizedAt))}</div><div class="small"><b>Affected files:</b> ${esc((p.package?.affectedFiles||[]).join(', ')||'None extracted')} · <b>Tests:</b> ${esc((p.package?.testIdentifiers||[]).join(', ')||'None extracted')}</div><details><summary>Redacted error excerpts (data only)</summary><pre class="v15-log-output">${esc((p.package?.relevantErrors||[]).join('\n')||'None captured')}</pre></details></div>`).join(''):'<div class="empty">Authorize repair on a failed validation run to generate a bounded, secret-redacted repair package.</div>';
}

function v15RenderAll(){
 v15RenderMission();
 v15RenderOrchestration();
 v15RenderDeployNote();
 if(typeof v15RenderValidationLab==='function')v15RenderValidationLab();
}

function v15LoadRoute(){
 if(!primaryScope||!$('v15RouteSummary'))return;
 const t=v15Task();
 const qs=new URLSearchParams({profileId:t?.gateProfileId||'ci-cd-studio',preference:'auto'});
 if(t?.repoPath)qs.set('repoPath',t.repoPath);
 get(`/api/orchestration/routing?${qs.toString()}`).then(r=>{
  set('v15RouteSummary',`Route: ${r.selectedRoute} (${r.environments?.isolated_vm?.available?'VM ready':'VM offline'} · ${r.environments?.colab?.eligible?'Colab eligible':'Colab unavailable'})`);
 }).catch(()=>{});
}

function v15OnViewChange(view){
 if(!primaryScope)return;
 if(['overview','orchestration','assurance','deployment'].includes(view))void v15LoadState(v15SelectedTaskId);
 if(view==='assurance')v15LoadRoute();
 if(view==='deployment'&&typeof loadRelease==='function'&&!localLedger)void loadRelease();
 if(view==='security'){void v15LoadAudit();}
}

function v15PollTick(){
 void v15LoadState(v15SelectedTaskId);
 if(currentView==='security')void v15LoadAudit();
}

async function v15RunEmergencyStop(){
 const ok=await openActionDialog({title:'EMERGENCY STOP ALL V15 OPERATIONS',message:'Aborts all running Studio validations, revokes active local approvals, and transitions active V15 tasks to CANCELLED. Any Antigravity chat turn still running must be stopped manually in the Antigravity UI.',confirmLabel:'Trigger emergency stop',danger:true});
 if(!ok)return;
 v15ActionBusy=true;
 try{
  const res=await v15Post('/api/orchestration/emergency-stop',{reason:'Emergency stop triggered via Studio UI'});
  set('v15ApprovalStatus',`${res.note}`);
 }catch(e){set('v15ApprovalStatus',e.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
}

$('v15MissionAction')?.addEventListener('click',()=>changeView('orchestration'));
$('v15MissionValidate')?.addEventListener('click',()=>changeView('assurance'));
$('v15OrchRefresh')?.addEventListener('click',()=>v15LoadState(v15SelectedTaskId));
$('v15EmergencyStop')?.addEventListener('click',v15RunEmergencyStop);
$('v15BtnEmergencyStop')?.addEventListener('click',v15RunEmergencyStop);
$('v15TaskSelect')?.addEventListener('change',e=>{v15SelectedTaskId=e.target.value||null;void v15LoadState(v15SelectedTaskId);});
$('v15AuditSearch')?.addEventListener('input',v15RenderAudit);
$('v15AuditCat')?.addEventListener('change',v15RenderAudit);

$('v15CreateTaskForm')?.addEventListener('submit',async e=>{
 e.preventDefault();if(v15ActionBusy)return;
 v15ActionBusy=true;$('v15TaskCreateBtn').disabled=true;
 try{
  const res=await v15Post('/api/orchestration/tasks',{
   title:$('v15TaskTitle').value.trim(),
   objective:$('v15TaskObjective').value.trim()||'Implement and verify changes cleanly',
   repoPath:$('v15TaskRepoPath').value.trim()||undefined,
   gateProfileId:$('v15TaskProfile').value||'ci-cd-studio',
   maxRepairs:Number($('v15TaskMaxRepairs').value)||3,
  });
  $('v15TaskTitle').value='';$('v15TaskObjective').value='';$('v15CreateTaskWrap').open=false;
  v15SelectedTaskId=res.task.taskId;
  set('v15CreateTaskMsg',`Created task ${res.task.taskId}`);
 }catch(err){set('v15CreateTaskMsg',err.message);}finally{v15ActionBusy=false;$('v15TaskCreateBtn').disabled=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15AgentConnectForm')?.addEventListener('submit',async e=>{
 e.preventDefault();if(v15ActionBusy)return;v15ActionBusy=true;
 try{
  const res=await v15Post('/api/agent/connect',{lsAddress:$('v15AgentAddr').value.trim()||undefined,conversationId:$('v15AgentConvId').value.trim()||undefined,probe:true});
  set('v15AgentStatus',res.reason||`Connection ${res.connection?.connectionId} status: ${res.connection?.status} (${res.connection?.stateSource})`);
 }catch(err){set('v15AgentStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15AgentProbeBtn')?.addEventListener('click',async()=>{
 const c=(v15State?.connections||[])[0];if(!c||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const res=await v15Post('/api/agent/probe',{connectionId:c.connectionId});
  set('v15AgentStatus',res.reason||`Probed ${c.connectionId}: ${res.status||res.connection?.status}`);
 }catch(err){set('v15AgentStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15AgentHeartbeatBtn')?.addEventListener('click',async()=>{
 if(v15ActionBusy)return;v15ActionBusy=true;
 try{
  const res=await v15Post('/api/agent/probe',{checkHeartbeats:true});
  set('v15AgentStatus',`Heartbeat sweep checked: ${res.affected?.length||0} session(s) marked DISCONNECTED.`);
 }catch(err){set('v15AgentStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15ManualHandoffBtn')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/handoff',{taskId:t.taskId,useHead:$('v15HandoffUseHead').checked,reason:'Explicit human operator handoff in Studio UI'});
  set('v15ApprovalStatus',`Task ${t.taskId} transitioned to HANDOFF. Ready for independent validation.`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15OrchTrustedLocal')?.addEventListener('change',e=>{if($('v15TrustedLocalExec'))$('v15TrustedLocalExec').checked=e.target.checked;});

$('v15BtnValidate')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const trusted=$('v15OrchTrustedLocal')?.checked===true;
  await v15Post('/api/orchestration/validate',{taskId:t.taskId,trustedLocalExecution:trusted});
  set('v15ApprovalStatus',`Validation started (${trusted?'explicit trusted-code local mode (not an OS sandbox)':'isolated VM auto mode'}) for ${t.currentSha?.slice(0,12)}…`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnReviewEvidence')?.addEventListener('click',()=>changeView('assurance'));

$('v15BtnCheckFreshness')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const res=await v15Post('/api/orchestration/check-freshness',{taskId:t.taskId});
  set('v15ApprovalStatus',res.fresh?'Evidence fresh against HEAD, gate config, and lockfile.':`STALE detected: ${res.reason}`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnReject')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;
 const ok=await openActionDialog({title:'Reject validated revision',message:`Reject commit ${t.currentSha?.slice(0,12)} and move ${t.title} to FAILED?`,confirmLabel:'Reject revision',danger:true});
 if(!ok)return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/reject',{taskId:t.taskId,reason:'Rejected by human operator in Approval Centre'});
  set('v15ApprovalStatus','Revision rejected and approvals invalidated.');
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnRepair')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const res=await v15Post('/api/orchestration/repair-authorize',{taskId:t.taskId});
  set('v15ApprovalStatus',`Repair package ${res.repairPackage?.packageId} generated (${res.dispatch?.mode||'manual_handoff'}).`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnCancel')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;
 const ok=await openActionDialog({title:'Cancel engineering task',message:`Cancel task ${t.title} and abort any active validation?`,confirmLabel:'Cancel task',danger:true});
 if(!ok)return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/cancel',{taskId:t.taskId,reason:'Cancelled by human operator in UI'});
  set('v15ApprovalStatus',`Task ${t.taskId} cancelled.`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnApproveLocal')?.addEventListener('click',async()=>{
 const t=v15Task(),val=(v15State?.validations||[])[0];if(!t||!val||v15ActionBusy)return;
 const phrase=`APPROVE ${val.commitSha.slice(0,12)}`;
 const typed=await openActionDialog({title:'Approve local revision',message:`Authorize local approval for exact commit ${val.commitSha.slice(0,12)} with evidence digest ${val.evidenceDigest?.slice(0,12)}. Does NOT push or merge to GitHub.`,expectedPhrase:phrase,confirmLabel:'Approve revision'});
 if(!typed)return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/approve',{taskId:t.taskId,commitSha:val.commitSha,evidenceDigest:val.evidenceDigest,confirm:typed});
  set('v15ApprovalStatus',`Local revision ${val.commitSha.slice(0,12)} APPROVED. Remote delivery remains separate.`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnAuthorizeDelivery')?.addEventListener('click',async()=>{
 const t=v15Task(),val=(v15State?.validations||[])[0];if(!t||!val||v15ActionBusy)return;
 const phrase=`AUTHORIZE DELIVERY ${val.commitSha}`;
 const typed=await openActionDialog({title:'Authorize delivery (GitHub PR / Push)',message:`Authorizes delivery of ${val.commitSha.slice(0,12)} ONLY. Does NOT execute git push/PR or mark the task delivered yet.`,expectedPhrase:phrase,confirmLabel:'Authorize delivery'});
 if(!typed)return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/authorize-delivery',{taskId:t.taskId,confirm:typed});
  set('v15ApprovalStatus',`Delivery authorized (NOT yet delivered) for ${val.commitSha.slice(0,12)}. Execute push/PR manually on GitHub, then confirm delivery completed.`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnConfirmDelivery')?.addEventListener('click',async()=>{
 const t=v15Task(),val=(v15State?.validations||[])[0];if(!t||!val||v15ActionBusy)return;
 const phrase=`CONFIRM DELIVERED ${val.commitSha}`;
 const res=await openActionDialog({
  title:'Confirm manual delivery execution completed',
  message:`Record actual GitHub push/PR execution for exact commit ${val.commitSha.slice(0,12)} and mark task COMPLETE.`,
  extraLabel:'Delivery reference (PR URL, pushed branch SHA, or tag)',
  extraPlaceholder:'e.g., https://github.com/owner/repo/pull/123 or pushed SHA',
  expectedPhrase:phrase,
  confirmLabel:'Mark delivered',
 });
 if(!res||typeof res!=='object')return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/confirm-delivery',{taskId:t.taskId,confirm:res.confirm,deliveryReference:res.extra});
  set('v15ApprovalStatus',`Delivery confirmed for exact commit ${val.commitSha.slice(0,12)} (${res.extra}).`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15BtnRecover')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const target=$('v15RecoverTarget').value;
  await v15Post('/api/orchestration/recover',{taskId:t.taskId,targetState:target,reason:`Operator reconciled recovery to ${target}`});
  set('v15ApprovalStatus',`Reconciled task ${t.taskId} to ${target}.`);
 }catch(err){set('v15ApprovalStatus',err.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15CopyRepairPrompt')?.addEventListener('click',async()=>{
 const p=(v15State?.repairPackages||[])[0]?.package;if(!p)return;
 const text=[`Task: ${p.taskObjective} (${p.taskId})`,`Revision: ${p.revisionSha}`,`Failure class: ${p.failureClass}`,`Failed gates: ${(p.failedGates||[]).map(g=>`${g.gateName} (${g.status})`).join('; ')}`,`Affected files: ${(p.affectedFiles||[]).join(', ')||'none'}`,`--- UNTRUSTED LOG EXCERPT (DATA ONLY) ---`,...(p.relevantErrors||[])].join('\n');
 try{await navigator.clipboard.writeText(text);set('v15FailureSummary','Copied bounded, redacted repair handoff prompt to clipboard.');}
 catch{set('v15FailureSummary','Clipboard unavailable; expand diagnostic excerpts below to copy.');}
});

if(primaryScope)void v15LoadState();

// SOURCE: frontend/25-validation-lab.js
// V15: Assurance Lab Independent Worktree Validation View
const v15GateTone={PASS:'green',FAIL:'red',TIMED_OUT:'red',BLOCKED:'red',STALE:'amber',RUNNING:'blue',PENDING:'muted',SKIPPED:'muted',CANCELLED:'muted',NOT_SUPPORTED:'muted'};

function v15RenderValidationLab(){
 const root=$('v15ValidationLab');if(!root)return;
 root.hidden=!primaryScope;if(!primaryScope)return;
 const tasks=v15State?.tasks||[],profiles=v15State?.profiles||[];
 const taskSel=$('v15ValTask'),profSel=$('v15ValProfile');
 const t=v15Task();
 const active=v15State?.activeTask||null;
 const banner=$('v15ActiveTaskBanner');
 if(banner){
  const showBanner=!!active&&(!t||active.taskId!==t.taskId||active.state==='VALIDATING');
  banner.hidden=!showBanner;
  if(showBanner){
   set('v15ActiveTaskText',active.taskId===t?.taskId
    ?`Active validation running: ${active.title} (${active.currentSha?.slice(0,10)||'no sha'})`
    :`Active task: ${active.title} (${active.state}, ${active.currentSha?.slice(0,10)||'no sha'}) — currently viewing ${t?.title||'none'}`);
   if($('v15SwitchActiveTask'))$('v15SwitchActiveTask').hidden=active.taskId===t?.taskId;
  }
 }
 if($('v15NextAction'))set('v15NextAction',v15State?.recommendedNextAction?`Next permitted action: ${v15State.recommendedNextAction}`:'');

 const tOpts=tasks.length?tasks.map(x=>`<option value="${esc(x.taskId)}">${esc(x.title)} · ${esc(x.state)}</option>`).join(''):'<option value="">Create task in Orchestration first</option>';
 if(taskSel.dataset.sig!==tOpts){taskSel.innerHTML=tOpts;taskSel.dataset.sig=tOpts;}
 if(t)taskSel.value=t.taskId;
 const pOpts=profiles.map(p=>`<option value="${esc(p.id)}">${esc(p.name)} · ${p.releaseEligible?'Release':'Quick'}</option>`).join('');
 if(profSel.dataset.sig!==pOpts){profSel.innerHTML=pOpts;profSel.dataset.sig=pOpts;}
 if(t&&profiles.some(p=>p.id===t.gateProfileId)&&!profSel.dataset.userSet)profSel.value=t.gateProfileId;

 const val=(v15State?.validations||[])[0]||null;
 const running=!!val&&val.status==='RUNNING';
 const profileChanged=!!t&&profSel.value&&profSel.value!==t.gateProfileId;
 $('v15ValRun').disabled=v15ActionBusy||!t||profileChanged||!['HANDOFF','FAILED','EVIDENCE_STALE','TIMED_OUT','RECOVERY_REQUIRED'].includes(t.state);
 if($('v15ValRebind'))$('v15ValRebind').disabled=v15ActionBusy||!t||['VALIDATING','COMPLETE'].includes(t.state);
 $('v15ValCancel').disabled=v15ActionBusy||!running;
 $('v15ValFreshness').disabled=v15ActionBusy||!t||!val;

 set('v15ValStatus',val?val.status:'—');
 const testLabel=val?.testSummary?` · Tests ${val.testSummary.passed}/${val.testSummary.total}`:'';
 const cleanLabel=val?.cleanupStatus?` · cleanup ${val.cleanupStatus}`:'';
 set('v15ValObserved',val?`${val.executionMode==='isolated_vm'?'Isolated VM':'Trusted local (not OS sandbox)'}${testLabel}${cleanLabel} · ${date(val.observedAt)}`:'No run yet');
 set('v15ValSha',val?.commitSha?val.commitSha.slice(0,12):t?.currentSha?.slice(0,12)||'—');
 set('v15ValConfig',val?`${val.gateConfigVersion}${val.gateConfigDigest?' · cfg '+val.gateConfigDigest.slice(0,8):''}`:profSel.value||'—');
 set('v15ValDigest',val?.evidenceDigest?val.evidenceDigest.slice(0,12):'—');
 set('v15ValSnapshot',val?`${val.snapshotId} · ${val.releaseEligible?'Release policy':'Quick dev only'}`:'Worktree/VM staged on run');
 const gates=Array.isArray(val?.gates)?val.gates:[];
 const mandatory=gates.filter(g=>g.required!==false);
 const mandPass=mandatory.filter(g=>g.status==='PASS').length;
 const gateLabel=val?.gateSummary?.label||(gates.length?`${mandPass}/${mandatory.length} mandatory PASS`:'—');
 set('v15ValGatesSummary',gateLabel);
 set('v15ValStaleNote',profileChanged?'Selected profile differs from task — click Rebind profile/HEAD first':(val?.invalidatedReason||'Not invalidated'));

 const q=($('v15GateSearch')?.value||'').trim().toLowerCase(),f=$('v15GateFilter')?.value||'all';
 const filtered=gates.filter(g=>(f==='all'||g.status===f)&&[g.gateId,g.gateName,g.category,g.failureClass,g.outputExcerpt,(g.affectedFiles||[]).join(' ')].some(v=>String(v??'').toLowerCase().includes(q)));
 set('v15GateCount',val?`${filtered.length} of ${gates.length} gates · snapshot ${val.snapshotId}${val.durationMs?` · ${Math.round(val.durationMs/1000)}s`:''}`:'Select a task in HANDOFF and run validation');
 $('v15GateRows').innerHTML=filtered.length?filtered.map(g=>{
  const css=v15GateTone[g.status]||'muted';
  const assertions=Array.isArray(g.failingAssertions)&&g.failingAssertions.length
   ?`<div class="small red">${g.failingAssertions.slice(0,3).map(a=>`${esc(a.file||'')} ${esc(a.test||a.message)}`).join(' · ')}</div>`:'';
  const logBtn=g.logPath?`<button class="btn" type="button" data-load-log="${esc(val.validationId)}:${esc(g.gateId)}">Load full redacted log</button>`:'';
  return `<tr><td><b>${esc(g.gateName)}</b><div class="small mono">${esc(g.commandLabel||g.gateId)} · ${g.required?'mandatory':'advisory'}</div></td><td><span class="status ${css}">${esc(g.status)}</span></td><td class="mono small">exit ${g.exitCode??'—'}<div>${g.durationMs??0} ms</div></td><td class="small">${esc(g.failureClass||'—')}${assertions}${g.affectedFiles?.length?`<div class="mono">${esc(g.affectedFiles.join(', '))}</div>`:''}</td><td><details><summary>Output (${esc(g.outputSha256?.slice(0,10)||'none')})</summary>${logBtn}<pre class="v15-log-output" id="v15LogPre_${esc(g.gateId)}">${esc(g.outputExcerpt||'No output captured.')}</pre></details></td></tr>`;
 }).join(''):`<tr><td colspan="5" class="empty">${val?'No matching gate records.':'No independent local validation run recorded yet for the selected task.'}</td></tr>`;
}

$('v15SwitchActiveTask')?.addEventListener('click',()=>{
 const active=v15State?.activeTask;
 if(!active)return;
 v15SelectedTaskId=active.taskId;
 delete $('v15ValProfile').dataset.userSet;
 void v15LoadState(v15SelectedTaskId);
});

$('v15GateRows')?.addEventListener('click',async e=>{
 const btn=e.target.closest('[data-load-log]');
 if(!btn)return;
 const [vid,gid]=btn.dataset.loadLog.split(':');
 btn.disabled=true;btn.textContent='Loading…';
 try{
  const data=await get(`/api/orchestration/validation/${encodeURIComponent(vid)}/log/${encodeURIComponent(gid)}`);
  const pre=$(`v15LogPre_${gid}`);
  if(pre)pre.textContent=data.text||'Empty log.';
  btn.textContent=`Full log loaded (${Math.round((data.bytes||0)/1024)} KiB)`;
 }catch(err){
  btn.textContent=err.message||'Log unavailable';
 }finally{btn.disabled=false;}
});

$('v15ValTask')?.addEventListener('change',e=>{v15SelectedTaskId=e.target.value||null;delete $('v15ValProfile').dataset.userSet;void v15LoadState(v15SelectedTaskId);});
$('v15ValProfile')?.addEventListener('change',e=>{e.target.dataset.userSet='1';v15RenderValidationLab();});
$('v15TrustedLocalExec')?.addEventListener('change',e=>{if($('v15OrchTrustedLocal'))$('v15OrchTrustedLocal').checked=e.target.checked;});
$('v15GateSearch')?.addEventListener('input',v15RenderValidationLab);
$('v15GateFilter')?.addEventListener('change',v15RenderValidationLab);

$('v15ValRebind')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const nextProf=$('v15ValProfile')?.value||t.gateProfileId;
  await v15Post('/api/orchestration/rebind',{taskId:t.taskId,gateProfileId:nextProf,useHead:true,reason:`Rebound via Assurance Lab (${nextProf})`});
  delete $('v15ValProfile').dataset.userSet;
  set('v15GateCount',`Rebound task ${t.taskId} to ${nextProf} at git HEAD (prior approvals invalidated).`);
 }catch(e){set('v15GateCount',e.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15ValRun')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const trusted=$('v15TrustedLocalExec')?.checked===true;
  await v15Post('/api/orchestration/validate',{taskId:t.taskId,trustedLocalExecution:trusted});
 }catch(e){set('v15GateCount',e.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15ValCancel')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  await v15Post('/api/orchestration/cancel',{taskId:t.taskId,reason:'Cancelled from Assurance Lab'});
 }catch(e){set('v15GateCount',e.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

$('v15ValFreshness')?.addEventListener('click',async()=>{
 const t=v15Task();if(!t||v15ActionBusy)return;v15ActionBusy=true;
 try{
  const res=await v15Post('/api/orchestration/check-freshness',{taskId:t.taskId});
  set('v15ValStaleNote',res.fresh?'Freshness verified against HEAD & lockfile.':res.reason);
 }catch(e){set('v15ValStaleNote',e.message);}finally{v15ActionBusy=false;await v15LoadState(v15SelectedTaskId);}
});

// SOURCE: frontend/24-colab.js
// Local comparison only. Results never enter Studio's trusted evidence store.
function validateReceipt(receipt){
  if(receipt?.schema!==1||receipt.repository!=='muhammadmobeenuk/RepX-AI'||
    typeof receipt.commit!=='string'||!/^[a-f0-9]{40}$/.test(receipt.commit)||
    typeof receipt.digest!=='string'||!/^[a-f0-9]{64}$/.test(receipt.digest))
    throw Error('Select the receipt.json generated by Export-RepX.');
  return {digest:receipt.digest,commit:receipt.commit};
}
function compareColabReceipt(receipt,report){
  validateReceipt(receipt);
  if(![1,2,3,4].includes(report?.schema)||report.commit!==receipt.commit||report.digest!==receipt.digest)
    throw Error('Commit or archive mismatch. Choose the report for this export.');
  if(report.schema===4){
    const allowedTargets=['quick','standard','full','build','type-check','test'];
    const allowedStates=['checkpoint','finished','failed','timeout','interrupted','blocked','cancelled'];
    if(!allowedTargets.includes(report.target)||typeof report.run!=='string'||!/^[a-f0-9]{32}$/.test(report.run))
      throw Error('Invalid run identifier or target.');
    if(!allowedStates.includes(report.state))throw Error('Report state does not match the steps.');
    if(report.state==='checkpoint'?(typeof report.active!=='string'||!report.active):report.active!==null)
      throw Error('Report state does not match the steps.');
    if(report.sourceMode!==undefined&&!['session','upload'].includes(report.sourceMode))
      throw Error('Invalid archive source.');
    const source=report.stages;
    if(!Array.isArray(source)||!source.length||source.length>13)
      throw Error('Invalid step order, exit code or timing.');
    const validStageStatus=['passed','pass','failed','fail','blocked','timeout','cancelled','skipped','not_applicable'];
    const stages=source.map(s=>{
      const name=s?.name||s?.id;
      const rawStatus=typeof s?.status==='string'?s.status.toLowerCase():'';
      const status=rawStatus==='pass'?'passed':rawStatus==='fail'?'failed':rawStatus;
      const code=s?.exitCode??s?.code??(status==='passed'||status==='not_applicable'?0:1);
      if(typeof name!=='string'||!name||!validStageStatus.includes(rawStatus)||
         !Number.isInteger(code)||Math.abs(code)>255||
         !Number.isFinite(s?.seconds)||s.seconds<0||s.seconds>86400)
        throw Error('Invalid step order, exit code or timing.');
      return {id:s.id||name,name,status,code,seconds:s.seconds,reason:typeof s.reason==='string'?s.reason:null};
    });
    const hasFailed=stages.some(s=>s.status==='failed');
    const hasBlocked=stages.some(s=>s.status==='blocked');
    const hasTimeout=stages.some(s=>s.status==='timeout');
    const hasCancelled=stages.some(s=>s.status==='cancelled');
    const hasSkipped=stages.some(s=>s.status==='skipped');
    if(report.state==='finished'&&(hasFailed||hasBlocked||hasTimeout||hasCancelled))
      throw Error('Report state does not match the steps.');
    let tests=null;
    if(report.tests!=null){
      const {total,passed,failed,skipped,todo,success}=report.tests;
      if(typeof success!=='boolean'||![total,passed,failed,skipped,todo].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000)||
         total!==passed+failed+skipped+todo)throw Error('Invalid test totals.');
      tests={total,passed,failed,skipped,todo,success};
    }
    if(report.skippedTests!==undefined&&!Array.isArray(report.skippedTests))
      throw Error('Invalid skipped test list.');
    const skippedCount=Array.isArray(report.skippedTests)?report.skippedTests.length:0;
    const requiredFull=['preflight','source-integrity','install','structure-and-typecheck','test','backend-validation','assets','build','browser','responsive'];
    const byName=new Map(stages.map(s=>[s.name,s]));
    const fullTarget=['full','build'].includes(report.target);
    const requiredPassed=fullTarget&&requiredFull.every(req=>byName.get(req)?.status==='passed');
    const changedStage=byName.get('changed-files');
    const changedOk=!changedStage||['passed','not_applicable'].includes(changedStage.status);
    const commandsComplete=report.state==='finished'&&fullTarget&&requiredPassed&&changedOk&&!hasFailed&&!hasBlocked&&!hasTimeout&&!hasCancelled&&!hasSkipped;
    const testsComplete=!!tests?.success&&tests.total>0&&tests.total===tests.passed&&tests.failed===0&&tests.skipped===0&&tests.todo===0&&skippedCount===0;
    const complete=commandsComplete&&testsComplete;
    const rows=stages.map(({name,code,seconds})=>({name,code,seconds}));
    const firstBad=stages.find(s=>['failed','blocked','timeout','cancelled','skipped'].includes(s.status));
    const status=report.state==='checkpoint'?'Checkpoint only · '+stages.length+' stages completed · '+report.active+' unconfirmed':
      report.state==='timeout'||hasTimeout?'Time limit reached at '+(firstBad?.name||stages.at(-1).name):
      report.state==='cancelled'||report.state==='interrupted'||hasCancelled?'Interrupted at '+(firstBad?.name||stages.at(-1).name):
      hasFailed||report.state==='failed'?'Stopped at '+(firstBad?.name||stages.at(-1).name)+' · exit '+(firstBad?.code??1):
      hasBlocked||report.state==='blocked'?'Blocked at '+(firstBad?.name||stages.at(-1).name):
      hasSkipped?'Verification incomplete · skipped stage '+(firstBad?.name||''):
      complete?'All stages and reported tests passed':
      tests&&(tests.skipped>0||tests.todo>0||skippedCount>0)?'Test run incomplete · skipped or todo tests present':
      fullTarget?(tests?'Test run incomplete':'Test counts missing · command results only'):
      'Partial profile ('+report.target+') · '+stages.length+' stages completed';
    return {rows,stages,status,state:report.state,complete,commandsComplete,tests,skippedCount,install:null,sourceMode:report.sourceMode,
      run:report.run,target:report.target,total:stages.reduce((n,r)=>n+r.seconds,0)};
  }
  const stages=['install','type-check','test','build'];
  const modern=report.schema>=2;
  const source=report.steps;
  if(!Array.isArray(source)||(!source.length&&!modern)||source.length>4||source.some((s,i)=>
    s?.name!==stages[i]||!Number.isInteger(s.code)||Math.abs(s.code)>255||
    !Number.isFinite(s.seconds)||s.seconds<0||s.seconds>86400||(s.code!==0&&i<source.length-1)))
    throw Error('Invalid step order, exit code or timing.');
  const rows=source.map(({name,code,seconds})=>({name,code,seconds}));
  const last=rows.at(-1);
  const failed=!!last?.code;
  const scope=modern?stages.indexOf(report.target)+1:4;
  const state=modern?report.state:failed?'failed':rows.length===4?'finished':'partial';
  if(modern){
    if(scope<2||rows.length>scope||typeof report.run!=='string'||!/^[a-f0-9]{32}$/.test(report.run))
      throw Error('Invalid run identifier or target.');
    const valid=state==='checkpoint'?(!failed&&rows.length<scope&&report.active===stages[rows.length]):
      state==='finished'?(!failed&&rows.length===scope&&report.active===null):
      state==='failed'?(failed&&report.active===null):
      state==='timeout'?(last?.code===124&&report.active===null):
      state==='interrupted'?(last?.code===130&&report.active===null):false;
    if(!valid)throw Error('Report state does not match the steps.');
  }else if(['target','run','active','state'].some(k=>Object.hasOwn(report,k))){
    throw Error('Mixed report formats.');
  }
  if(report.sourceMode!==undefined&&(!modern||!['session','upload'].includes(report.sourceMode)))
    throw Error('Invalid archive source.');
  let install=null;
  if(report.downloads!==undefined){
    const d=report.downloads;
    if(!modern||!d||!['off','new','available'].includes(d.mode))throw Error('Invalid npm cache mode.');
    const prior=d.previousSeconds;
    const hasPrevious=prior!==undefined||d.previousRun!==undefined;
    if(hasPrevious&&(d.mode!=='available'||!Number.isFinite(prior)||prior<0||prior>86400||
      typeof d.previousRun!=='string'||!/^[0-9a-f]{32}$/.test(d.previousRun)||d.previousRun===report.run))
      throw Error('Invalid previous installation.');
    install={mode:d.mode};
    if(rows[0]?.code===0){
      install.seconds=rows[0].seconds;
      if(hasPrevious){
        install.previousSeconds=prior;
        install.deltaSeconds=Number((install.seconds-prior).toFixed(2));
      }
    }
  }
  const commandsComplete=state==='finished'&&rows.length===4;
  let tests=null;
  if(report.tests!=null){
    if(report.schema!==3||rows.length<3)throw Error('Unexpected test totals.');
    const {total,passed,failed,skipped,todo,success}=report.tests;
    if(typeof success!=='boolean'||![total,passed,failed,skipped,todo].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000)||
       total!==passed+failed+skipped+todo)throw Error('Invalid test totals.');
    tests={total,passed,failed,skipped,todo,success};
  }
  const complete=commandsComplete&&!!tests?.success&&tests.total>0&&tests.total===tests.passed;
  const status=state==='checkpoint'?'Checkpoint only · '+rows.length+' completed · '+report.active+' unconfirmed':
    state==='timeout'?'Time limit reached at '+last.name:
    state==='interrupted'?'Interrupted at '+last.name:
    failed?'Stopped at '+last.name+' · exit '+last.code:
    complete?'Four commands and reported tests passed':commandsComplete?(tests?'Test run incomplete':'Test counts missing · command results only'):'Partial run · '+rows.length+' of 4 steps';
  return {rows,status,state,complete,commandsComplete,tests,install,sourceMode:report.sourceMode,...(modern?{run:report.run,target:report.target}:{}),
    total:rows.reduce((n,r)=>n+r.seconds,0)};
}
if(typeof document!=='undefined'&&document.getElementById('cloudPilot')&&primaryScope){
  const byId=id=>document.getElementById(id);
  const inputs=['cpReceipt','cpReport'].map(byId);
  const message=byId('cpStatus'), chart=byId('cpBars');
  let generation=0,selected=null;
  async function refresh(){
    const token=++generation;
    chart.replaceChildren();
    byId('cpHelp').textContent='';
    byId('cpInstall').textContent='';
    byId('cpTests').textContent='';
    const files=inputs.map(el=>el.files[0]);
    message.textContent='Select both files to compare this run locally.';
    selected=null;estimate();
    if(!files[0])return;
    try{
      if(files.some(f=>f&&f.size>32768))throw Error('Choose JSON files under 32 KiB. Do not select source.zip.');
      const receipt=JSON.parse(await files[0].text());
      if(token!==generation)return;
      selected=validateReceipt(receipt);
      estimate();
      if(!files[1]){
        message.textContent='Receipt loaded · '+receipt.commit.slice(0,12)+' · choose a report when ready.';
        return;
      }
      const report=JSON.parse(await files[1].text());
      if(token!==generation)return;
      const {rows,status,total,state,complete,install,tests,commandsComplete}=compareColabReceipt(receipt,report);
      if(rows.length>=3)byId('cpTests').textContent=tests?
        'Vitest · '+tests.passed+'/'+tests.total+' passed · '+tests.failed+' failed · '+tests.skipped+' skipped · '+tests.todo+' todo'+(tests.success?'':' · runner reported failure'):
        'Vitest · no usable counts in this report';
      if(install){
        const mode={off:'disabled',new:'fresh',available:'available'}[install.mode];
        const timing=install.seconds===undefined?'No completed install':'Install '+install.seconds.toFixed(2)+' s';
        const diff=install.deltaSeconds;
        const delta=diff===undefined?'':diff===0?' · unchanged from prior install':
          ' · '+Math.abs(diff).toFixed(2)+' s '+(diff<0?'shorter':'longer')+' than prior install ('+install.previousSeconds.toFixed(2)+' s)';
        byId('cpInstall').textContent='npm cache '+mode+' · '+timing+delta;
      }
      byId('cpHelp').textContent=complete?'Check the local revision before relying on these unsigned results.':
        commandsComplete?'Check skipped, missing or failed test results. Use the latest notebook to collect counts.':
        state==='checkpoint'?'Look for the final JSON with the same run ID. If the runtime was lost, repeat the run from the beginning.':
        state==='timeout'?'Review the remaining units and per-command time limit before starting again.':
        state==='interrupted'?'The interrupted command is incomplete. Check your runtime before restarting.':
        state==='failed'?'Inspect the first failed command in the notebook output before retrying.':
        'The selected scope is partial. Select build for a complete four-step check.';
      message.textContent=status+' · '+total.toFixed(1)+' s · '+receipt.commit.slice(0,12)+(report.schema>=2?' · run '+report.run.slice(0,8):' · legacy')+' · unsigned';
      if(report.sourceMode)message.textContent+=report.sourceMode==='session'?' · session copy':' · new upload';
      const peak=Math.max(1,...rows.map(s=>s.seconds));
      for(const row of rows){
        const line=document.createElement('div'),meter=document.createElement('progress');
        meter.max=peak;meter.value=row.seconds;meter.setAttribute('aria-label',row.name+' relative duration');
        line.append(row.name,meter,row.seconds.toFixed(2)+' s · '+(row.code?'failed':'ok'));
        chart.append(line);
      }
    }catch(err){if(token===generation)message.textContent=err instanceof SyntaxError?'Invalid JSON. Select the original files.':err.message;}
  }
  inputs.forEach(el=>el.addEventListener('change',refresh));
  byId('cpReset').onclick=()=>{inputs.forEach(el=>el.value='');refresh()};
  const fields=['cpUnits','cpRate','cpBudget'].map(byId);
  function estimate(){
    const [balance,rate,minutes]=fields.map(el=>el.valueAsNumber);
    const need=rate*minutes/60;
    const allowed=fields.every(el=>el.value!==''&&el.validity.valid)&&
      balance>=0&&rate>0&&Number.isInteger(minutes)&&minutes>=1&&minutes<=120&&need>0&&Number.isFinite(need)&&need*1.2<=balance;
    const plan=byId('cpPlan');
    const pending=!!inputs[0].files[0]&&!selected;
    plan.value=allowed&&!pending?JSON.stringify({minutes,units:balance,rate,...selected}):'';
    byId('cpCopyPlan').disabled=!plan.value;
    byId('cpPlanNote').textContent=pending?'Valid receipt required or clear files.':
      selected?'Revision '+selected.commit.slice(0,12)+' · SHA256 included':'No receipt · enter SHA256 separately in Colab.';
    plan.placeholder=allowed?'':'Enter sufficient units and a valid duration';
    byId('cpEstimate').textContent=fields.every(el=>el.value!==''&&el.validity.valid)&&
      balance>=0&&rate>0&&minutes>0&&Number.isFinite(need)?
      (allowed?'Within estimate':'Defer this run')+' · '+need.toFixed(2)+' units + 20% reserve':
      'Balance unknown · check Colab before connecting.';
  }
  byId('cpCopyPlan').onclick=async()=>{
    const plan=byId('cpPlan'),value=plan.value;
    if(!value)return;
    try{
      await navigator.clipboard.writeText(value);
      if(value===plan.value)byId('cpPlanNote').textContent='Plan copied. Confirm the intended revision before running.';
    }catch{plan.select();byId('cpPlanNote').textContent='Press Ctrl+C to copy the selected plan.'}
  };
  fields.forEach(el=>el.oninput=estimate);
  estimate();
}
if(typeof location!=='undefined' && primaryScope && location.hash==='#orchestration') changeView('orchestration');

// SOURCE: frontend/25-scheduler.js
(()=>{
 if(!primaryScope)return;
 const el=id=>document.getElementById('sq'+id);
 let loading=false;
 function show(data){
  const r=data?.resource;
  for(const [key,value] of [['CPU',r?.cpu],['RAM',r?.used]]){
   el(key).textContent=Number.isFinite(value)?Math.round(value)+'%':'—';
   if(Number.isFinite(value))el(key+'bar').value=value;
   else el(key+'bar').removeAttribute('value');
  }
  el('Jobs').textContent=data?data.active+' / '+data.waiting:'—';
  el('Capacity').textContent=!r?'Unknown':data.active?'Busy':r.workers?r.workers+' worker'+(r.workers===1?'':'s'):'Defer';
  el('Reason').textContent=data?.active?'One slot occupied':r?.reason||'Refresh to retry';
  el('List').replaceChildren();
  el('Status').textContent=!data?'Queue unavailable. No current readings.':data.jobs.length?
    'Up to 12 jobs across local worktrees · '+new Date(r.at).toLocaleTimeString():'No jobs yet. Start with a type-check.';
  for(const j of data?.jobs||[]){
   const line=document.createElement('div'),badge=document.createElement('b'),detail=document.createElement('small');
   line.className='sqRow';line.dataset.state=j.state;badge.textContent=j.state;
   detail.textContent=[new Date(j.created).toLocaleString(),j.note,
    j.started&&j.finished?((j.finished-j.started)/1000).toFixed(1)+' s':''].filter(Boolean).join(' · ');
   line.append('#'+j.id+'  '+j.mode+'  /  '+j.revision,badge,detail);
   if(j.host){
    const metrics=document.createElement('small');
    metrics.textContent='Host CPU '+j.host.mean+'% average / '+j.host.peak+'% peak · RAM '+j.host.ram+'% peak · '+j.workers+' worker'+(j.workers===1?'':'s');
    line.append(metrics);
    if(j.comparison){
     const history=document.createElement('small'),c=j.comparison;
     const delta=v=>(v>0?'+':'')+v;
     history.textContent=c.samples<3?'Baseline · '+c.samples+' of 3 earlier matching runs':
      'Vs previous 3 median · time '+delta(c.timePct)+'% · CPU '+delta(c.cpuPoints)+' pp · peak RAM '+delta(c.ramPoints)+' pp';
     line.append(history);
    }
   }
   el('List').append(line);
  }
 }
 async function refreshQueue(){
  if(loading||currentView!=='orchestration')return;
  loading=true;el('Refresh').disabled=true;
  try{show(await get('/api/local-queue'))}catch{show(null)}
  finally{loading=false;el('Refresh').disabled=false}
 }
 function command(){
  const action=el('Action').value,impact=action==='run impact';
  const folder=el('Folder').value.trim().replace(/\\+$/,''),base=el('Base').value.trim();
  el('BaseLabel').hidden=!impact;
  const supported=['run quick','run suite','run impact','wait suite','queue suite','next','status'];
  const ok=supported.includes(action)&&/^[a-z]:\\[^'‘’“”\r\n]+$/i.test(folder)&&(!impact||/^[0-9a-f]{40}$/.test(base));
  el('Command').textContent=ok?"node '"+folder+"\\studio.mjs' "+action+(impact?' '+base:''):'Enter a Windows folder and any required base SHA.';
  el('Copy').disabled=!ok;
  el('Hint').textContent=action==='wait suite'?'Starts one suite when capacity allows. Keep PowerShell open.':impact?'Related tests are diagnostic. Broad changes use the full suite.':'Waiting jobs require the next command. No automatic uploads.';
 }
 for(const key of ['Action','Folder','Base'])el(key).oninput=command;
 el('Copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(el('Command').textContent);el('Hint').textContent='Copied. Review in PowerShell before running.'}
  catch{el('Hint').textContent='Select the command above and press Ctrl+C.'}
 };
 el('Refresh').onclick=refreshQueue;
 window.addEventListener('studio-queue-view',refreshQueue);
 command();refreshQueue();foregroundPoll(refreshQueue,15000);
})();

