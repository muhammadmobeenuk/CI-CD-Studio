import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {RELEASE_VERSION,API_PROTOCOL_VERSION} from '../release-info.mjs';
import {defaultDataDir} from '../history.mjs';
const exec=promisify(execFile);
const REPO='muhammadmobeenuk/RepX-AI';
const shaOk=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const positive=n=>Number.isSafeInteger(n)&&n>0;
const array=Array.isArray;
const SCOPE_MAX_MS=90000;
const uniqueIds=rows=>array(rows)&&rows.every(r=>positive(r?.id))&&new Set(rows.map(r=>r.id)).size===rows.length;
const validJobs=rows=>uniqueIds(rows)&&rows.every(j=>array(j.steps)&&j.steps.every(s=>positive(s?.number))&&new Set(j.steps.map(s=>s.number)).size===j.steps.length);
const jobSignature=rows=>JSON.stringify(rows.map(j=>[j.id,j.status??null,j.conclusion??null,j.steps.map(s=>[s.number,s.status??null,s.conclusion??null]).sort((a,b)=>a[0]-b[0])]).sort((a,b)=>a[0]-b[0]));
const num=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const age=(t,now)=>typeof t==='string'&&Number.isFinite(Date.parse(t))?now-Date.parse(t):Infinity;
function createLocalRequester(base){
 return async function local(endpoint,headers={'x-repx-monitor':'1'}){
  const response=await fetch(base+endpoint,{headers,redirect:'error',signal:AbortSignal.timeout(35000)});
  let body=null;try{body=await response.json();}catch{}
  return {status:response.status,body,headers:response.headers};
 };
}
async function readGitHub(endpoint){
 const {stdout}=await exec('gh',['api','--hostname','github.com','--method','GET',endpoint],{timeout:25000,maxBuffer:8*1024*1024,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_DEBUG:'',GH_NO_UPDATE_NOTIFIER:'1',NO_COLOR:'1'}});
 return JSON.parse(stdout);
}
function readLifecycleState(dataDir,port){
 if(!dataDir)return null;
 try{
  const raw=readFileSync(path.join(dataDir,`studio-state-${port}.json`),'utf8');
  return JSON.parse(raw);
 }catch{return null;}
}
export async function inspect({request,github=readGitHub,now=Date.now,platform=process.platform,port=8787,dataDir=null,allowStopped=false}={}){
 const base=`http://127.0.0.1:${port}`;
 const req=request||createLocalRequester(base);
 const checks=[];const add=(name,status,detail,extra={})=>checks.push({name,status,detail,...extra});
 const get=async(endpoint)=>{const r=await req(endpoint);if(r.status!==200||!r.body)throw Error('response unavailable');return r.body;};
 const guarded=async(name,fn)=>{try{await fn();}catch{add(name,'FAIL','Read failed or response invalid. Inspect locally; no CLI output included.');}};
 let session;
 try{session=await get('/api/session');}catch{
  const state=readLifecycleState(dataDir,port);
  if(state?.state==='stopped_intentionally'){
   const detail=`Studio at 127.0.0.1:${port} is intentionally stopped (${state.stoppedAt||'time unknown'}), not a startup failure.`;
   add('Read-only Studio session',allowStopped?'REVIEW':'FAIL',detail,{stoppedIntentionally:true,lifecycleState:state.state});
   return finish({stoppedIntentionally:true,lifecycleState:state.state});
  }
  const extraDetail=state?.state?` Lifecycle state: ${state.state}${state.lastError?' ('+state.lastError+')':''}.`:'';
  add('Read-only Studio session','FAIL',`Cannot reach Studio at 127.0.0.1:${port}. Start the normal monitor first.${extraDetail}`,state?.state?{lifecycleState:state.state}:{});
  return finish(state?.state?{lifecycleState:state.state}:{});
 }
 if(session.releaseVersion!==RELEASE_VERSION||session.repository!==REPO||session.controls!==false||session.reviewedReruns!==false||session.deployment!==false||session.nonce!==null){add('Read-only Studio session','FAIL','Unexpected repository or control mode. Stop and start Start-CI-Monitor.cmd.');return finish();}
 add('Read-only Studio session','PASS','Expected release and repository; remote mutation controls disabled. Local workspace edits remain available.');
 await guarded('Required API header',async()=>{const r=await req('/api/session',{});add('Required API header',r.status===403?'PASS':'FAIL',`HTTP ${r.status}`);});
 await guarded('Cross-origin rejection',async()=>{const r=await req('/api/session',{'x-repx-monitor':'1',origin:'https://acceptance.invalid','sec-fetch-site':'cross-site'});add('Cross-origin rejection',r.status===403?'PASS':'FAIL',`HTTP ${r.status}`);});
 await guarded('Security response headers',async()=>{const r=await req('/api/session');const h=r.headers;const ok=h?.get('x-frame-options')==='DENY'&&h.get('x-content-type-options')==='nosniff'&&h.get('cache-control')==='no-store'&&h.get('content-security-policy')?.includes("frame-ancestors 'none'");add('Security response headers',ok?'PASS':'FAIL','Frame, cache, content type and CSP checks.');});
 let overview;
 await guarded('GitHub observation',async()=>{const candidate=await get('/api/overview');if(!uniqueIds(candidate.runs)||!candidate.runs.every(r=>positive(r?.id)&&positive(r?.run_attempt)&&shaOk(r?.head_sha)))throw Error('invalid run records');overview=candidate;const ms=age(overview.observedAt,now());add('GitHub observation',ms>=-5000&&ms<=SCOPE_MAX_MS?'PASS':'REVIEW',`${overview.runs.length} observed runs; ${Number.isFinite(ms)?Math.round(ms/1000)+'s old':'timestamp unavailable'}.`);});
 if(overview){
  add('Runner inventory',array(overview.runners)&&overview.runners.some(r=>r?.name==='repx-ci-vm')?'PASS':'REVIEW',array(overview.runners)?`${overview.runners.length} visible runners; ${overview.runners.filter(r=>r?.name==='repx-ci-vm'&&r.status==='online').length} expected runner online.`:'Runner permission or connectivity unavailable.');
  const selected=overview.runs.find(r=>r.status==='completed')||overview.runs[0];
  if(selected){
   let identityVerified=false,completed=false;
   if(age(overview.observedAt,now())< -5000||age(overview.observedAt,now())>SCOPE_MAX_MS){add('Exact run identity','REVIEW','Overview outside current security window; refresh and repeat.');}
   else await guarded('Exact run identity',async()=>{const actual=await github(`repos/${REPO}/actions/runs/${selected.id}`);const ok=actual.id===selected.id&&actual.head_sha===selected.head_sha;const attempt=actual.run_attempt===selected.run_attempt;const known=positive(actual.workflow_id)&&positive(selected.workflow_id);const workflowMatch=known&&actual.workflow_id===selected.workflow_id;identityVerified=ok&&attempt&&workflowMatch;completed=selected.status==='completed'&&actual.status==='completed';add('Exact run identity',!ok||(known&&!workflowMatch)?'FAIL':attempt&&workflowMatch?'PASS':'REVIEW',!ok?'Run ID or SHA mismatch.':known&&!workflowMatch?'Workflow ID mismatch.':!known?'Stable workflow ID unavailable; inspect source and refresh.':attempt?`Run ${selected.id}, workflow ${selected.workflow_id}, attempt ${selected.run_attempt}, SHA ${selected.head_sha.slice(0,12)} verified.`:'Run attempt changed during inspection; refresh and repeat.');});
   if(identityVerified)await guarded('Observed job inventory',async()=>{if(age(overview.observedAt,now())>SCOPE_MAX_MS){add('Observed job inventory','REVIEW','Observation expired during comparison; refresh and repeat.');return;}const j=await get(`/api/runs/${selected.id}/jobs`);if(!validJobs(j.jobs))throw Error('invalid job response');if(j.attempt!==selected.run_attempt||j.truncated!==false){add('Observed job inventory','REVIEW','Attempt changed or inventory incomplete.');return;}const actual=await github(`repos/${REPO}/actions/runs/${selected.id}/attempts/${selected.run_attempt}/jobs?per_page=100`);if(!validJobs(actual.jobs)||!Number.isSafeInteger(actual.total_count)||actual.total_count<actual.jobs.length)throw Error('invalid upstream job response');if(actual.total_count!==actual.jobs.length||!completed||!j.jobs.length||!j.jobs.every(x=>x.status==='completed')||!actual.jobs.every(x=>x.status==='completed')){add('Observed job inventory','REVIEW','Incomplete, empty or changing job inventory; compare a completed attempt.');return;}const same=jobSignature(j.jobs)===jobSignature(actual.jobs);add('Observed job inventory',same?'PASS':'FAIL',same?`${j.jobs.length} completed jobs and their step outcomes agree with the exact GitHub attempt.`:'Completed job IDs or step outcomes differ from the exact GitHub attempt.');});
   else add('Observed job inventory','REVIEW','Skipped because run identity is not verified.');
  }else add('Exact run identity','REVIEW','No observed runs available for comparison.');
 }
 await guarded('Runtime security limits',async()=>{const h=await get('/api/health');const ok=h.releaseVersion===RELEASE_VERSION&&h.version===API_PROTOCOL_VERSION&&h.repository===REPO&&h.mode==='read-only'&&h.security?.scopeMaxAgeSeconds===90&&h.upstream?.limit===4&&h.upstream?.limitPerMinute===40&&num(h.upstream.active)&&h.upstream.active<=4&&num(h.upstream.requestsLastMinute)&&h.upstream.requestsLastMinute<=40&&num(h.cache?.bytes)&&h.cache.bytes<=h.cache.limitBytes;add('Runtime security limits',ok?'PASS':'FAIL','Read-only mode, 90-second scope, upstream and cache bounds.');});
 await guarded('Local history',async()=>{const a=await get('/api/archive');add('Local history',a.historyError===false?'PASS':'FAIL','History endpoint readable; check UI counts separately.');add('Background observer',a.backgroundState==='connected'?'PASS':'REVIEW',a.backgroundState==='connected'?'Background connection reported.':`Observer state: ${['waiting','disabled','unavailable'].includes(a.backgroundState)?a.backgroundState:'unknown'}.`);});
 await guarded('Infrastructure measurements',async()=>{const i=await get('/api/infrastructure');const h=i.host;const ok=num(h?.totalBytes)&&h.totalBytes>0&&num(h?.freeBytes)&&h.freeBytes<=h.totalBytes;add('Infrastructure measurements',ok?'PASS':'FAIL','Host memory range validation.');if(platform==='win32'){const d=i.drive;add('D: drive telemetry',d&&num(d.totalBytes)&&d.totalBytes>0&&num(d.freeBytes)&&d.freeBytes<=d.totalBytes?'PASS':'REVIEW',d?'Drive response present.':'Unavailable; do not elevate Studio.');add('Hyper-V telemetry',i.vm&&['observed','partial'].includes(i.vmState)?(i.vmState==='observed'?'PASS':'REVIEW'):'REVIEW',i.vm?'VM data present; compare to Hyper-V Manager.':'Unavailable; do not elevate Studio.');}else add('Windows integration','REVIEW','Not running on Windows.');});
 await guarded('Release library inventory',async()=>{const d=await get('/api/local-delivery');add('Release library inventory',d.available===true?'PASS':'REVIEW',d.available===true?'Library endpoint available; compare migration counts manually.':'No local release library available.');});
 await guarded('Notification feed',async()=>{await get('/api/notifications');add('Notification feed','PASS','Local feed readable; actual desktop delivery requires manual verification.');});
 return finish();
 function finish(extra={}){const counts={PASS:0,FAIL:0,REVIEW:0};for(const c of checks)counts[c.status]++;return {version:RELEASE_VERSION+'-acceptance',observedAt:new Date(now()).toISOString(),repository:REPO,port,result:counts.FAIL?'FAIL':counts.REVIEW?'REVIEW':'AUTOMATED_CHECKS_PASS',...extra,counts,checks,manualRequired:['Compare real GitHub status and job steps in browser.','Check tray alert delivery and reconnect behavior.','Compare Windows Task Manager and Hyper-V readings; no elevation.','Verify offline backup, recovery inspection export, migration counts and staging generation if applicable.','Review all 14 workspaces using V15-START-HERE.md; check graph storage, SHA-256, keyboard/screen reader and sustained performance.','Review billing externally; no remote writes performed.','Actual deployment, retry and cancellation are not tested.']};}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const arg=prefix=>process.argv.find(x=>x.startsWith(prefix))?.slice(prefix.length)||null;
 const portRaw=arg('--port=');
 const port=portRaw&&/^\d+$/.test(portRaw)?Number(portRaw):8787;
 const dataDir=arg('--data-dir=')||defaultDataDir();
 const reportDir=arg('--report-dir=')||path.join(dataDir,'acceptance-reports');
 const allowStopped=process.argv.includes('--allow-stopped');
 const report=await inspect({port,dataDir,allowStopped});
 await mkdir(reportDir,{recursive:true});
 const file=path.join(reportDir,`acceptance-${new Date().toISOString().replace(/[:.]/g,'-')}.json`);
 await writeFile(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.table(report.checks);
 console.log(`Result: ${report.result}\nReport: ${file}\nManual acceptance still required.`);
 process.exitCode=report.counts.FAIL?1:report.counts.REVIEW?2:0;
}
