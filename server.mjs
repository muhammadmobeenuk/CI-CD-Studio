import http from 'node:http';
import {RELEASE_VERSION,API_PROTOCOL_VERSION} from './release-info.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createHistory,defaultDataDir,defaultDeliveryDir,defaultHistoryPath,defaultOrchestrationPath} from './history.mjs';
import {createInfrastructure} from './infrastructure.mjs';
import {createReleaseEngine,validSha} from './release-engine.mjs';
import {verifyRetry} from './retry-policy.mjs';
import {createPipelines} from './pipelines.mjs';
import {createDeployment} from './deployment.mjs';
import {executeEvidence,validateEvidence} from './evidence.mjs';
import {snapshot as queueSnapshot,sample as sampleLoad} from './scheduler/engine.mjs';
import {PRIMARY,validRepository,loadWorkspaces,workspaceHistoryPath} from './workspaces.mjs';
import {createOrchestrationStore} from './orchestration-store.mjs';
import {applyTransition,TASK_STATES} from './state-machine.mjs';
import {createAntigravityAdapter} from './antigravity-adapter.mjs';
import { createValidationEngine, parseCanonicalGitHubRemote, summarizeGates } from './validation-engine.mjs';
import { evaluateExecutionRoute } from './centre/execution-router.mjs';
import { profileLayout } from './autopilot/profile-layout.mjs';
import { readState } from './autopilot/state-io.mjs';
import { getBudgetSummary } from './autopilot/budget.mjs';
import {sanitizeLog,redactSecrets} from './redact.mjs';
export {sanitizeLog,redactSecrets};
const exec=promisify(execFile);
export const REPO=PRIMARY;
const HOST='127.0.0.1';
async function githubLog(job,repository=REPO){
 const {stdout}=await exec('gh',['run','view','--repo',`github.com/${repository}`,'--job',String(job),'--log'],{timeout:30000,maxBuffer:4*1024*1024,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_DEBUG:'',GH_NO_UPDATE_NOTIFIER:'1',NO_COLOR:'1'}});
 return sanitizeLog(stdout);
}
const files=await Promise.all(['index.html','app.js','favicon.svg','colab/RepX-Colab.ipynb'].map(n=>readFile(new URL(n,import.meta.url))));
const safeArray=x=>Array.isArray(x)?x:[];
const validId=x=>Number.isSafeInteger(x)&&x>0;
// Exclude every occurrence of a conflicting identifier, even if one row is valid.
function uniqueRows(rows,key){const seen=new Set(),duplicates=new Set();for(const row of rows){const id=key(row);if(seen.has(id))duplicates.add(id);seen.add(id);}return rows.filter(row=>validId(key(row))&&!duplicates.has(key(row)));}
const runFields=r=>({id:r.id,workflow_id:validId(r.workflow_id)?r.workflow_id:null,display_title:r.display_title,name:r.name,head_branch:r.head_branch,head_sha:r.head_sha,status:r.status,conclusion:r.conclusion,run_started_at:r.run_started_at,created_at:r.created_at,updated_at:r.updated_at,event:r.event,run_attempt:validId(r.run_attempt)?r.run_attempt:null,pull_requests:safeArray(r.pull_requests).filter(p=>validId(p.number)).map(p=>({number:p.number}))});
const stepFields=s=>({number:s.number,name:s.name,status:s.status,conclusion:s.conclusion,started_at:s.started_at,completed_at:s.completed_at});
async function github(endpoint,method='GET'){
 const {stdout}=await exec('gh',['api','--hostname','github.com','--method',method,endpoint],{timeout:25000,maxBuffer:8*1024*1024,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_DEBUG:'',GH_NO_UPDATE_NOTIFIER:'1'}});
 return stdout.trim()?JSON.parse(stdout):null;
}
const DEFAULT_STUDIO_DIR=path.dirname(fileURLToPath(import.meta.url));
function hasLegacyDeliveryData(legacyDir){
 try{
  const ledger=path.join(legacyDir,'release-ledger.sqlite');
  if(!existsSync(ledger))return false;
  const db=new DatabaseSync(ledger,{readOnly:true});
  try{
   const releases=db.prepare('SELECT COUNT(*) AS n FROM releases').get()?.n||0;
   const jobs=db.prepare('SELECT COUNT(*) AS n FROM jobs').get()?.n||0;
   const st=db.prepare('SELECT current_id,previous_id,generation FROM staging WHERE singleton=1').get();
   return releases>0||jobs>0||Boolean(st?.current_id||st?.previous_id||(st?.generation||0)>0);
  }finally{db.close();}
 }catch{return false;}
}
function resolveOrCreateBridgeToken(dataDir,providedToken){
 if(typeof providedToken==='string'&&providedToken.length>=16)return providedToken;
 if(dataDir){
  try{
   mkdirSync(dataDir,{recursive:true,mode:0o700});
   const tokenFile=path.join(dataDir,'agent-bridge-token');
   if(existsSync(tokenFile)){
    const existing=readFileSync(tokenFile,'utf8').trim();
    if(existing.length>=16)return existing;
   }
   const generated=randomBytes(32).toString('hex');
   writeFileSync(tokenFile,generated+'\n',{mode:0o600});
   return generated;
  }catch{}
 }
 return randomBytes(32).toString('hex');
}
function tokensEqual(a,b){
 if(typeof a!=='string'||typeof b!=='string'||!a||!b)return false;
 const ba=Buffer.from(a,'utf8'),bb=Buffer.from(b,'utf8');
 return ba.length===bb.length&&timingSafeEqual(ba,bb);
}
const ALLOWED_POST_PATHS=new Set([
 '/api/cancel','/api/local-delivery','/api/retry-reviewed','/api/evidence','/api/pipelines','/api/deployment',
 '/api/agent/events','/api/agent/connect','/api/agent/probe',
 '/api/orchestration/tasks','/api/orchestration/rebind','/api/orchestration/handoff','/api/orchestration/validate',
 '/api/orchestration/check-freshness','/api/orchestration/reject','/api/orchestration/repair-authorize',
 '/api/orchestration/approve','/api/orchestration/authorize-delivery','/api/orchestration/confirm-delivery',
 '/api/orchestration/cancel','/api/orchestration/recover','/api/orchestration/emergency-stop',
]);
export function createMonitor({port=8787,request=github,now=Date.now,controls=false,readLog=githubLog,historyPath=':memory:',background=false,infrastructure=createInfrastructure(),releaseDirectory=null,reviewedReruns=false,repository=REPO,workspaces=null,deploymentEnabled=false,previewPort=8791,dataDir=null,instanceId=null,studioDir=DEFAULT_STUDIO_DIR,legacyDeliveryPending=false,orchestrationPath=null,bridgeToken=null,agentFetch=globalThis.fetch,readRemoteCi=null,probeVm=null,runVmGate=null}={}){
 if(!validRepository(repository))throw Error('Invalid repository scope');
 const specialized=repository===REPO;
 if(!specialized&&(controls||reviewedReruns||releaseDirectory||deploymentEnabled))throw Error('Additional repositories are read-only; specialized controls unavailable');
 const startedAtMs=now();
 const startedAt=new Date(startedAtMs).toISOString();
 const scopedWorkspaces=workspaces??[{repository,port}];
 const history=createHistory(historyPath);const pipelines=specialized?createPipelines(historyPath===':memory:'?':memory:':historyPath+'.pipelines.sqlite'):null;const delivery=releaseDirectory?createReleaseEngine(releaseDirectory):null;let deployment=null;let evidenceBusy=false,evidenceLast=0;let retryBusy=false;let retryLast=0;let historyError=false,lastBackgroundAt=null,backgroundState=background?'waiting':'disabled',backgroundBusy=false,backgroundTimer=null,heartbeatTimer=null;
 const orchDbPath=specialized?(orchestrationPath||(dataDir?path.join(path.resolve(dataDir),'orchestration.sqlite'):(historyPath===':memory:'?':memory:':path.join(path.dirname(historyPath),'orchestration.sqlite')))):null;
 const orchestration=specialized?createOrchestrationStore(orchDbPath):null;
 const reconcileSummary=orchestration?orchestration.reconcileOnStartup():null;
 const antigravity=orchestration?createAntigravityAdapter(orchestration,{now,fetchImpl:agentFetch}):null;
 const validationEngine=orchestration?createValidationEngine(orchestration,{dataDir,studioDir,now,readRemoteCi,probeVm,runVmGate}):null;
 const activeValidationPromises=new Set();
 const activeRepairLocks=new Set();
 const nonce=randomBytes(32).toString('hex');
 const orchestrationToken=randomBytes(32).toString('hex');
 const resolvedBridgeToken=specialized?resolveOrCreateBridgeToken(dataDir,bridgeToken):null;
 let cancelBusy=false;let lastCancel=0;let lastManualRefresh=0;let lastInfraRefresh=0;let observedJobs=new Map();let observedPulls=new Map();
 const cache=new Map(),pending=new Map();let allowedRuns=new Map(),runScopeAt=null,pullScopeAt=null;const SCOPE_TTL=90000;let cooldownUntil=0;const issued=[];let upstreamActive=0,cacheBytes=0;const CACHE_CAP=16*1024*1024;
 function dropCache(key){const old=cache.get(key);if(old)cacheBytes-=old.bytes;cache.delete(key);}
 function storeCache(key,entry){dropCache(key);entry.bytes=Buffer.byteLength(JSON.stringify(entry.data)??'null');if(entry.bytes>CACHE_CAP)return;while(cache.size>=100||cacheBytes+entry.bytes>CACHE_CAP)dropCache(cache.keys().next().value);cache.set(key,entry);cacheBytes+=entry.bytes;}
 async function upstream(endpoint,method='GET'){if(now()<cooldownUntil)throw Error('GitHub polling paused');while(issued.length&&now()-issued[0]>=60000)issued.shift();if(upstreamActive>=4||issued.length>=(specialized?40:20))throw Error('Local upstream budget exceeded');issued.push(now());upstreamActive++;try{return endpoint.startsWith('log:')?await readLog(Number(endpoint.slice(4)),repository):await request(endpoint,method);}catch(e){if(/rate limit|secondary rate|HTTP 429/i.test(String(e.message)))cooldownUntil=now()+60000;throw e;}finally{upstreamActive--;}}
 function scopeFresh(at){return Number.isFinite(at)&&now()>=at&&now()-at<=SCOPE_TTL;}
 function runScope(id){return scopeFresh(runScopeAt)?allowedRuns.get(id):undefined;}
 function runAttempt(id){return runScope(id)?.attempt;}
 function pullScope(id){return scopeFresh(pullScopeAt)?observedPulls.get(id):undefined;}
 function clearRunScope(){allowedRuns.clear();observedJobs.clear();runScopeAt=null;}
 const origin=`http://${HOST}:${port}`;
 const timestamp=ms=>new Date(ms).toISOString();
 async function gh(key,endpoint,ttl){
  const old=cache.get(key);if(old&&now()>=old.time&&now()-old.time<ttl)return old;
  if(pending.has(key))return pending.get(key);
  const task=(async()=>{const data=await upstream(endpoint);const entry={data,time:now()};if(!key.startsWith('log:')&&ttl>0)storeCache(key,entry);return entry;})();
  pending.set(key,task);try{return await task;}finally{pending.delete(key);}
 }
 let overviewTask=null;
 function overview(){
  if(!overviewTask)overviewTask=readOverview().catch(e=>{clearRunScope();throw e;}).finally(()=>{overviewTask=null;});
  return overviewTask;
 }
 async function readOverview(){
    const [runs,runners]=await Promise.all([gh('runs',`repos/${repository}/actions/runs?per_page=50`,15000),gh('runners',`repos/${repository}/actions/runners?per_page=100`,30000).catch(()=>null)]);
    if(!Array.isArray(runs.data?.workflow_runs))throw Error('Invalid response');
    const list=runs.data.workflow_runs.filter(r=>validId(r.id)).slice(0,50).map(runFields);const next=new Map(),duplicates=new Set();for(const r of list){if(next.has(r.id)||duplicates.has(r.id)){duplicates.add(r.id);next.delete(r.id);continue;}if(validId(r.run_attempt))next.set(r.id,{attempt:r.run_attempt,sha:r.head_sha??null});else duplicates.add(r.id);}for(const [id,v] of next){const old=runScope(id);if(old?.attempt===v.attempt&&old.sha===v.sha)next.set(id,old);}allowedRuns=next;runScopeAt=runs.time;for(const [id,v] of observedJobs)if(runScope(id)!==v.scope)observedJobs.delete(id);
    const fleet=Array.isArray(runners?.data?.runners)?runners.data.runners.slice(0,100).map(r=>({name:r.name,status:r.status,busy:r.busy,os:r.os,labels:safeArray(r.labels).map(l=>l.name)})):null;
    try{history.observe(list.filter(r=>next.has(r.id)),timestamp(runs.time));historyError=false;}catch{historyError=true;}
    return {runs:list.filter(r=>next.has(r.id)),excludedAmbiguousRuns:list.filter(r=>!next.has(r.id)).length,runners:fleet,observedAt:timestamp(runs.time),runnersObservedAt:fleet?timestamp(runners.time):null,runLimit:50,runnerLimit:100};
 }
 async function backgroundPoll(){if(backgroundBusy)return;backgroundBusy=true;try{const snapshot=await overview();lastBackgroundAt=snapshot.observedAt;backgroundState='connected';}catch{backgroundState='unavailable';}finally{backgroundBusy=false;}}
 const server=http.createServer({requestTimeout:35000,headersTimeout:10000,maxHeaderSize:8192},async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'");
  const send=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));};
  const boundPort=server.address()?.port||port;
  const allowedHosts=new Set([`${HOST}:${boundPort}`,`localhost:${boundPort}`]);
  const allowedOrigins=new Set([`http://${HOST}:${boundPort}`,`http://localhost:${boundPort}`]);
  const urlObj=new URL(req.url,'http://127.0.0.1');
  const pathname=urlObj.pathname;
  const forceRefresh=urlObj.searchParams.get('refresh')==='1'||req.headers['x-repx-refresh']==='1';
  const portfolioNavigation=req.method==='GET'&&pathname==='/'&&req.headers['sec-fetch-site']==='same-site'&&req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document';
  if(!allowedHosts.has(req.headers.host)||(req.headers.origin&&(!allowedOrigins.has(req.headers.origin)||req.headers.origin!==`http://${req.headers.host}`))||(['cross-site','same-site'].includes(req.headers['sec-fetch-site'])&&!portfolioNavigation))return send(403,{error:'Local same-origin access required'});
  if(req.method!=='GET'&&!(req.method==='POST'&&ALLOWED_POST_PATHS.has(pathname)))return send(405,{error:'Unsupported operation'});
  if(req.method==='GET'&&(pathname==='/favicon.ico'||pathname==='/favicon.svg')){res.writeHead(200,{'Content-Type':'image/svg+xml'});return res.end(files[2]);}
  if(req.method==='GET'&&pathname==='/RepX-Colab.ipynb'&&repository===PRIMARY){
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="RepX-Colab.ipynb"'});
    return res.end(files[3]);
  }
  if(pathname==='/'||pathname==='/index.html'||pathname==='/app.js'){const js=pathname==='/app.js';res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});return res.end(js?files[1]:files[0].toString('utf8').replace('STUDIO_INSTALL_PATH',()=>path.dirname(fileURLToPath(import.meta.url)).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')).replaceAll('https://github.com/muhammadmobeenuk/RepX-AI','https://github.com/'+repository).replace('data-repository="muhammadmobeenuk/RepX-AI"','data-repository="'+repository+'"').replace('id="workspaceName">RepX-AI','id="workspaceName">'+repository.split('/')[1]));}
  if(!pathname.startsWith('/api/'))return send(404,{error:'Not found'});
  if(req.headers['x-repx-monitor']!=='1')return send(403,{error:'Monitor request header required'});
  try{
   if(req.method==='GET'&&pathname==='/api/local-queue'){
    if(!specialized)return send(403,{error:'Primary repository only'});
    const resource=await sampleLoad();
    return send(200,{...queueSnapshot(),resource});
   }
   if(pathname==='/api/pipelines'){
    if(!pipelines)return send(403,{error:'Pipeline designer is restricted to the reviewed primary repository'});
    if(req.method==='GET')return send(200,pipelines.snapshot());
    if(!allowedOrigins.has(req.headers.origin))return send(403,{error:'Same-origin pipeline request required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    let raw='';req.setEncoding('utf8');for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>4096)return send(413,{error:'Request too large'});}
    let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'Invalid JSON'});}
    try{
     if(b?.action==='save')return send(201,pipelines.save(b.plan));
     if(b?.action==='remove'){pipelines.remove(b.planId);return send(200,{removed:true});}
     if(b?.action!=='run')return send(400,{error:'Unsupported pipeline action'});
     if(evidenceBusy||(evidenceLast&&now()-evidenceLast<10000))return send(429,{error:'Evidence inspection busy or cooling down'});
     if(!validId(b.target?.id)||!validId(b.target?.attempt)||!validSha(b.target?.sha)||runAttempt(b.target.id)!==b.target.attempt||runScope(b.target.id)?.sha!==b.target.sha)return send(409,{error:'Select a current observed run attempt'});
     evidenceBusy=true;try{evidenceLast=now();let seq=0;const result=await pipelines.run(b.planId,b.target,{read:async endpoint=>(await gh(`pipeline:${b.target.id}:${b.target.attempt}:${++seq}:${endpoint}`,endpoint,0)).data,verifyArchive:delivery?.verifyArchive,now});return send(200,result);}finally{evidenceBusy=false;}
    }catch(e){return send(e.safe?e.status:500,{error:e.safe?e.message:'Local pipeline operation unavailable'});}
   }
   if(req.method==='POST'&&pathname==='/api/evidence'){
    if(!specialized)return send(403,{error:'RepX-specific evidence policy is not approved for this repository'});
    if(!allowedOrigins.has(req.headers.origin))return send(403,{error:'Same-origin evidence request required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    if(evidenceBusy||(evidenceLast&&now()-evidenceLast<10000))return send(429,{error:'Evidence inspection busy or cooling down'});
    evidenceBusy=true;try{let raw='';req.setEncoding('utf8');for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>4096)return send(413,{error:'Request too large'});}let b;try{b=validateEvidence(JSON.parse(raw));}catch{return send(400,{error:'Invalid evidence plan'});}if(runAttempt(b.id)!==b.attempt||runScope(b.id)?.sha!==b.sha)return send(409,{error:'Select a current observed run attempt'});evidenceLast=now();let seq=0;const result=await executeEvidence(b,{read:async endpoint=>(await gh(`evidence:${b.id}:${b.attempt}:${++seq}:${endpoint}`,endpoint,0)).data,verifyArchive:delivery?.verifyArchive,now});return send(200,result);}finally{evidenceBusy=false;}
   }
   if(req.method==='GET'&&pathname==='/api/health'){while(issued.length&&now()-issued[0]>=60000)issued.shift();const mem=process.memoryUsage();const tasks=orchestration?orchestration.listTasks(100):[];return send(200,{version:API_PROTOCOL_VERSION,releaseVersion:RELEASE_VERSION,repository,mode:deployment?'preview':controls?'controls':'read-only',pid:process.pid,instanceId:instanceId||null,studioDir,dataDir:dataDir||null,startedAt,uptimeSeconds:Math.max(0,Math.floor((now()-startedAtMs)/1000)),memory:{rssBytes:mem.rss,heapUsedBytes:mem.heapUsed,heapTotalBytes:mem.heapTotal},schemaVersions:{history:history.schemaVersion??1,pipelines:pipelines?.schemaVersion??null,orchestration:orchestration?.schemaVersion??null,release:delivery?.schemaVersion??null,preview:deployment?.schemaVersion??null},orchestration:{activeTasks:tasks.filter(t=>!['COMPLETE','CANCELLED','IDLE'].includes(t.state)).length,validatingCount:tasks.filter(t=>t.state==='VALIDATING').length,recoveryRequiredCount:tasks.filter(t=>t.state==='RECOVERY_REQUIRED').length,reconcileSummary},legacyDeliveryPending:!!legacyDeliveryPending,cache:{entries:cache.size,bytes:cacheBytes,limitBytes:CACHE_CAP},upstream:{active:upstreamActive,limit:4,requestsLastMinute:issued.length,limitPerMinute:specialized?40:20,cooldownUntil:now()<cooldownUntil?timestamp(cooldownUntil):null},backgroundState,lastBackgroundAt,historyError,security:{scopeMaxAgeSeconds:SCOPE_TTL/1000,runScopeFresh:scopeFresh(runScopeAt),pullScopeFresh:scopeFresh(pullScopeAt),runScopeCount:scopeFresh(runScopeAt)?allowedRuns.size:0,logScopeCount:scopeFresh(runScopeAt)?[...observedJobs.values()].filter(x=>scopeFresh(x.at)).length:0},observedAt:timestamp(now())});}
   if(pathname.startsWith('/api/agent/')||pathname.startsWith('/api/orchestration/')||pathname==='/api/validation/profiles'){
    if(!specialized||!orchestration||!antigravity||!validationEngine)return send(403,{error:'Orchestration is restricted to the primary repository workspace'});
    const readJson=async(limit=16384)=>{
     if(req.headers['content-type']!=='application/json')throw Object.assign(Error('JSON required'),{safe:true,status:415});
     let raw='';req.setEncoding('utf8');
     for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>limit)throw Object.assign(Error('Request too large'),{safe:true,status:413});}
     try{return JSON.parse(raw||'{}');}catch{throw Object.assign(Error('Invalid JSON'),{safe:true,status:400});}
    };
    const requireOperatorToken=()=>{
     if(!allowedOrigins.has(req.headers.origin)||!tokensEqual(req.headers['x-repx-orchestration-token'],orchestrationToken)){
      throw Object.assign(Error('Same-origin local orchestration token required'),{safe:true,status:403});
     }
    };
    const assertValidationOwnership=(task,val,{requireCurrentSha=true,requireCurrentAttempt=false}={})=>{
     if(!val)throw Object.assign(Error('Validation run not found'),{safe:true,status:404});
     if(val.taskId!==task.taskId)throw Object.assign(Error(`Validation ${val.validationId} belongs to another task (${val.taskId})`),{safe:true,status:403});
     if(val.repository!==task.repository)throw Object.assign(Error(`Validation repository mismatch (${val.repository} != ${task.repository})`),{safe:true,status:409});
     if(val.repoPath&&task.repoPath&&path.resolve(val.repoPath)!==path.resolve(task.repoPath))throw Object.assign(Error('Validation repository path differs from task binding'),{safe:true,status:409});
     if(requireCurrentSha&&val.commitSha!==task.currentSha)throw Object.assign(Error(`Validation commit ${val.commitSha?.slice(0,12)} does not match task current revision ${task.currentSha?.slice(0,12)}`),{safe:true,status:409});
     if(requireCurrentAttempt&&task.currentAttemptId&&val.attemptId!==task.currentAttemptId)throw Object.assign(Error(`Validation attempt (${val.attemptId}) does not match current attempt (${task.currentAttemptId})`),{safe:true,status:409});
    };
    const assertConnectionOwnership=(task,connectionId)=>{
     if(!connectionId)return null;
     const conn=orchestration.getConnection(connectionId);
     if(!conn)throw Object.assign(Error(`Antigravity connection not found: ${connectionId}`),{safe:true,status:404});
     if(conn.workspacePath&&task.repoPath&&path.resolve(conn.workspacePath).toLowerCase()!==path.resolve(task.repoPath).toLowerCase()){
      throw Object.assign(Error(`Connection ${connectionId} is bound to workspace ${conn.workspacePath}, not task repo ${task.repoPath}`),{safe:true,status:409});
     }
     return conn;
    };
    const assertRepoProfileIdentity=async(repoPath,matchedProfile)=>{
     if(!matchedProfile?.repository||matchedProfile.allowLocalOnlyRepo)return;
     if(!['repx-ai','repx-ai-quick','ci-cd-studio'].includes(matchedProfile.id))return;
     const safeDir=path.resolve(repoPath).replace(/\\/g,'/');
     let remote='';
     try{
      const {stdout}=await exec('git',['-c',`safe.directory=${safeDir}`,'-C',repoPath,'remote','get-url','origin'],{timeout:5000,windowsHide:true});
      remote=stdout.trim();
     }catch{}
     if(remote){
      const parsed=parseCanonicalGitHubRemote(remote);
      if(!parsed||parsed.fullName.toLowerCase()!==matchedProfile.repository.toLowerCase()){
       throw Object.assign(Error(`Repository at ${repoPath} (${parsed?parsed.fullName:remote}) does not match gate profile "${matchedProfile.id}" (${matchedProfile.repository})`),{safe:true,status:409});
      }
     }
    };
    const recommendedNextActionFor=(task,latestVal)=>{
     if(!task)return 'Create or bind an engineering task first.';
     switch(task.state){
      case 'IDLE':return 'Begin implementation or run handoff when a clean commit is ready.';
      case 'IMPLEMENTING':
      case 'REPAIRING':return 'Commit changes cleanly and run handoff before validation.';
      case 'HANDOFF':return 'Submit validation for the exact bound commit.';
      case 'VALIDATING':return 'Validation is running; inspect progress or wait for completion.';
      case 'AWAITING_APPROVAL':return latestVal?.releaseEligible?'Review passing evidence and approve local revision.':'Passing quick check only; rebind to release profile for approval.';
      case 'APPROVED':return 'Authorize remote delivery when ready for manual GitHub push/PR.';
      case 'DELIVERY_AUTHORIZED':return 'Execute manual GitHub push/PR and confirm delivery reference.';
      case 'FAILED':
      case 'TIMED_OUT':
      case 'BLOCKED':return 'Inspect failing assertions, fix the cause on a new commit, rebind and revalidate (or authorize repair).';
      case 'EVIDENCE_STALE':return 'Rebind task to current clean HEAD and revalidate.';
      case 'RECOVERY_REQUIRED':return 'Inspect process/git state and reconcile recovery before continuing.';
      case 'CANCELLED':return 'Task cancelled; create a new task or rebind if resuming work.';
      case 'COMPLETE':return 'Task complete.';
      default:return 'Inspect task state.';
     }
    };
    try{
     if(req.method==='GET'&&pathname==='/api/validation/profiles'){
      return send(200,{profiles:validationEngine.listProfiles(),profileErrors:validationEngine.listProfileErrors(),observedAt:timestamp(now())});
     }
     if(req.method==='GET'&&pathname==='/api/orchestration/audit'){
      const limit=Math.min(500,Math.max(1,Number(urlObj.searchParams.get('limit')||100)));
      return send(200,{audit:orchestration.listAudit(limit),observedAt:timestamp(now())});
     }
     if(req.method==='GET'&&pathname==='/api/orchestration/routing'){
      const repoPathParam=urlObj.searchParams.get('repoPath')?path.resolve(urlObj.searchParams.get('repoPath')):null;
      const profileParam=urlObj.searchParams.get('profileId')||'ci-cd-studio';
      const prefParam=urlObj.searchParams.get('preference')||'auto';
      const authRemote=urlObj.searchParams.get('authorizedRemote')==='1';
      const profiles=validationEngine.listProfiles();
      const prof=profiles.find(p=>p.id===profileParam);
      const repoName=urlObj.searchParams.get('repository')||prof?.repository||repository;
      const [hostLoad,vmProbe]=await Promise.all([sampleLoad().catch(()=>null),validationEngine.probeIsolatedVm().catch(()=>({available:false,reason:'VM probe unavailable'}))]);
      const autoHome=profileLayout('primary').home;
      const cfg=readState(path.join(autoHome,'config.json'),{})||{};
      const conn=readState(path.join(autoHome,'connection.json'),null);
      const budgetSummary=getBudgetSummary(cfg,{homeDir:autoHome});
      const colabStatus={connected:Boolean(cfg?.enabled&&existsSync(path.join(autoHome,'account.json'))),shapes:Array.isArray(conn?.shapes)?conn.shapes:[],reason:cfg?.enabled?'':'Colab automation not enabled'};
      return send(200,{...evaluateExecutionRoute({repoPath:repoPathParam,repository:repoName,profileId:profileParam,preference:prefParam,hostLoad,activeLocalRuns:validationEngine.activeValidationIds().length,vmProbe,colabStatus,budgetSummary,authorizedRemote:authRemote}),observedAt:timestamp(now())});
     }
     const logMatch=pathname.match(/^\/api\/orchestration\/validation\/(val-[a-z0-9-]+)\/log\/([a-z0-9_-]+)$/i);
     if(req.method==='GET'&&logMatch){
      if(!dataDir)return send(404,{error:'Persistent log directory unavailable'});
      const [,vid,gid]=logMatch;
      const val=orchestration.getValidationRun(vid);
      if(!val)return send(404,{error:'Validation run not found'});
      const gate=val.gates?.find(g=>g.gateId===gid);
      const logRoot=path.resolve(dataDir,'validation-logs',vid);
      const targetFile=path.resolve(logRoot,`${gid}.log`);
      if(!targetFile.startsWith(logRoot+path.sep)||!existsSync(targetFile))return send(404,{error:'Full redacted log not found for this gate'});
      const rawText=readFileSync(targetFile,'utf8');
      const maxChars=2*1024*1024;
      const text=rawText.length>maxChars?rawText.slice(-maxChars):rawText;
      return send(200,{validationId:vid,gateId:gid,truncated:rawText.length>maxChars,bytes:Buffer.byteLength(rawText,'utf8'),text:redactSecrets(text),outputSha256:gate?.outputSha256||null});
     }
     if(req.method==='GET'&&pathname==='/api/orchestration/state'){
      const tasks=orchestration.listTasks(50);
      const priority={VALIDATING:0,RECOVERY_REQUIRED:1,HANDOFF:2,REPAIRING:3,IMPLEMENTING:4,AWAITING_APPROVAL:5,FAILED:6,TIMED_OUT:7,BLOCKED:8,EVIDENCE_STALE:9,APPROVED:10,DELIVERY_AUTHORIZED:11,REPAIR_AUTHORIZED:12,IDLE:13,COMPLETE:14,CANCELLED:15};
      const activeTask=tasks.slice().sort((a,b)=>(priority[a.state]??99)-(priority[b.state]??99)||Date.parse(b.updatedAt)-Date.parse(a.updatedAt))[0]||null;
      const requestedTaskId=urlObj.searchParams.get('taskId');
      const selectedTaskId=(requestedTaskId&&tasks.some(t=>t.taskId===requestedTaskId))?requestedTaskId:(activeTask?.taskId||tasks[0]?.taskId||null);
      const selectedTask=tasks.find(t=>t.taskId===selectedTaskId)||null;
      const transitions=selectedTaskId?orchestration.listTransitions(selectedTaskId,100):orchestration.listTransitions(null,50);
      const attempts=selectedTaskId?orchestration.listAttempts(selectedTaskId):[];
      const enrichVal=v=>v?{...v,gateSummary:v.gateSummary||summarizeGates(v.gates)}:v;
      const validations=orchestration.listValidationRuns(selectedTaskId,20).map(enrichVal);
      const allValidations=orchestration.listValidationRuns(null,25).map(enrichVal);
      return send(200,{
       token:orchestrationToken,
       states:TASK_STATES,
       tasks,
       selectedTaskId,
       activeTask,
       recommendedNextAction:recommendedNextActionFor(selectedTask,validations[0]||null),
       attempts,
       transitions,
       connections:orchestration.listConnections(),
       capabilities:antigravity.getCapabilitiesSnapshot(),
       validations,
       allValidations,
       activeValidationIds:validationEngine.activeValidationIds(),
       activeValidationDiagnostics:validationEngine.getActiveDiagnostics(),
       repairPackages:orchestration.listRepairPackages(selectedTaskId,20),
       approvals:orchestration.listApprovals(selectedTaskId,30),
       allApprovals:orchestration.listApprovals(null,50),
       profiles:validationEngine.listProfiles(),
       reconcileSummary,
       bridgeTokenPath:dataDir?path.join(dataDir,'agent-bridge-token'):null,
       observedAt:timestamp(now()),
      });
     }
     if(req.method==='POST'&&pathname==='/api/agent/events'){
      if(!tokensEqual(req.headers['x-repx-bridge-token'],resolvedBridgeToken))return send(403,{error:'Valid local agent bridge token required'});
      const b=await readJson(16384);
      return send(200,antigravity.ingestHookEvent(b));
     }
     requireOperatorToken();
     if(pathname==='/api/agent/connect'){
      const b=await readJson(8192);
      const reg=antigravity.registerConnection(b);
      if(b.probe===true){return send(200,await antigravity.probeConnection(reg.connection.connectionId));}
      return send(200,reg);
     }
     if(pathname==='/api/agent/probe'){
      const b=await readJson(4096);
      if(b.checkHeartbeats===true)return send(200,{affected:antigravity.checkHeartbeats(Number(b.staleMs)||120000)});
      return send(200,await antigravity.probeConnection(b.connectionId));
     }
     if(pathname==='/api/orchestration/tasks'){
      const b=await readJson(16384);
      const repoPath=path.resolve(b.repoPath||studioDir);
      if(!existsSync(repoPath))return send(400,{error:'Repository path does not exist on this workstation'});
      let branch=typeof b.branch==='string'&&b.branch.trim()?b.branch.trim():'';
      let commitSha=typeof b.commitSha==='string'&&validSha(b.commitSha)?b.commitSha:'';
      if(!branch||!commitSha){
       try{
        if(!branch){const {stdout}=await exec('git',['-C',repoPath,'rev-parse','--abbrev-ref','HEAD'],{timeout:5000,windowsHide:true});branch=stdout.trim()||'main';}
        if(!commitSha){const {stdout}=await exec('git',['-C',repoPath,'rev-parse','HEAD'],{timeout:5000,windowsHide:true});commitSha=stdout.trim();}
       }catch{}
      }
      if(!validSha(commitSha))return send(400,{error:'A valid 40-character git commit SHA is required'});
      const profileErrors=validationEngine.listProfileErrors();
      if(b.gateProfileId&&profileErrors[b.gateProfileId])return send(400,{error:profileErrors[b.gateProfileId]});
      const profiles=validationEngine.listProfiles();
      const matchedProfile=b.gateProfileId?profiles.find(p=>p.id===b.gateProfileId):profiles.find(p=>p.id==='ci-cd-studio');
      if(b.gateProfileId&&!matchedProfile)return send(400,{error:`Unknown gate profile: ${b.gateProfileId}`});
      const gateProfileId=matchedProfile?.id||'ci-cd-studio';
      const taskRepo=validRepository(b.repository)?b.repository:(validRepository(matchedProfile?.repository)?matchedProfile.repository:repository);
      if(matchedProfile?.repository&&!matchedProfile.allowLocalOnlyRepo&&taskRepo.toLowerCase()!==matchedProfile.repository.toLowerCase()){
       return send(409,{error:`Gate profile "${matchedProfile.id}" is bound to repository "${matchedProfile.repository}", not "${taskRepo}"`});
      }
      await assertRepoProfileIdentity(repoPath,matchedProfile);
      if(b.connectionId){assertConnectionOwnership({repoPath},b.connectionId);}
      const maxRepairs=Number.isSafeInteger(b.maxRepairs)&&b.maxRepairs>=1&&b.maxRepairs<=10?b.maxRepairs:3;
      const taskId=`task-${randomUUID().slice(0,12)}`;
      const attemptId=`att-${randomUUID().slice(0,12)}`;
      const task=orchestration.createTask({
       taskId,
       title:b.title||'Engineering verification task',
       objective:b.objective||'Implement and verify changes against repository quality gates',
       repository:taskRepo,
       repoPath,
       branch:branch||'main',
       baseSha:commitSha,
       currentSha:commitSha,
       state:'IDLE',
       currentAttemptId:attemptId,
       attemptCount:1,
       repairCount:0,
       maxRepairs,
       connectionId:b.connectionId||null,
       conversationId:b.conversationId||null,
       acceptanceCriteria:Array.isArray(b.acceptanceCriteria)?b.acceptanceCriteria.map(String).slice(0,20):['All required repository gates pass in an isolated snapshot'],
       constraints:Array.isArray(b.constraints)?b.constraints.map(String).slice(0,20):['Human approval required before local approval or delivery authorization'],
       gateProfileId,
       initialAttempt:{attemptId,attemptNumber:1,kind:'implementation',revisionSha:commitSha,branch:branch||'main',conversationId:b.conversationId||null},
      });
      orchestration.appendAudit({category:'task',action:'create_task',actor:'human_operator',taskId,revisionSha:commitSha,outcome:'created',detail:`Created task "${task.title}" (${gateProfileId})`});
      if(b.startImplementing!==false){
       const tr=applyTransition(orchestration,{taskId,toState:'IMPLEMENTING',eventType:'task_started',eventId:`start:${taskId}`,actor:'human_operator',reason:'Task started and awaiting implementation handoff',newRevisionSha:commitSha});
       return send(201,{task:tr.task});
      }
      return send(201,{task});
     }
     if(pathname==='/api/orchestration/rebind'){
      const b=await readJson(8192);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(['VALIDATING','COMPLETE'].includes(task.state))return send(409,{error:`Cannot rebind task while in state ${task.state}`});
      const nextRepoPath=b.repoPath?path.resolve(b.repoPath):task.repoPath;
      if(!nextRepoPath||!existsSync(nextRepoPath))return send(400,{error:'Repository path does not exist on this workstation'});
      let nextBranch=typeof b.branch==='string'&&b.branch.trim()?b.branch.trim():task.branch;
      let nextSha=validSha(b.commitSha)?b.commitSha:task.currentSha;
      if(b.useHead===true){
       try{
        const {stdout:headOut}=await exec('git',['-C',nextRepoPath,'rev-parse','HEAD'],{timeout:5000,windowsHide:true});
        if(validSha(headOut.trim()))nextSha=headOut.trim();
        if(!b.branch){
         const {stdout:brOut}=await exec('git',['-C',nextRepoPath,'rev-parse','--abbrev-ref','HEAD'],{timeout:5000,windowsHide:true});
         if(brOut.trim())nextBranch=brOut.trim();
        }
       }catch{}
      }
      if(!validSha(nextSha))return send(400,{error:'Valid 40-character commit SHA required for rebind'});
      const profileErrors=validationEngine.listProfileErrors();
      if(b.gateProfileId&&profileErrors[b.gateProfileId])return send(400,{error:profileErrors[b.gateProfileId]});
      const profiles=validationEngine.listProfiles();
      const nextProfileId=b.gateProfileId||task.gateProfileId;
      const nextMatchedProfile=profiles.find(p=>p.id===nextProfileId);
      if(!nextMatchedProfile)return send(400,{error:`Unknown gate profile: ${nextProfileId}`});
      const nextRepo=validRepository(b.repository)?b.repository:task.repository;
      if(nextMatchedProfile.repository&&!nextMatchedProfile.allowLocalOnlyRepo&&nextRepo.toLowerCase()!==nextMatchedProfile.repository.toLowerCase()){
       return send(409,{error:`Gate profile "${nextMatchedProfile.id}" is bound to repository "${nextMatchedProfile.repository}", not "${nextRepo}"`});
      }
      await assertRepoProfileIdentity(nextRepoPath,nextMatchedProfile);
      const rebindReason=b.reason||`Explicit task rebind (${nextProfileId}, ${nextBranch}@${nextSha.slice(0,12)})`;
      orchestration.invalidateApprovalsForTask(task.taskId,rebindReason,'human_operator');
      orchestration.invalidateValidationsForTask(task.taskId,rebindReason);
      const nextAttemptNum=task.attemptCount+1;
      const newAttemptId=`att-${randomUUID().slice(0,12)}`;
      orchestration.createAttempt({attemptId:newAttemptId,taskId:task.taskId,attemptNumber:nextAttemptNum,kind:'rebind',revisionSha:nextSha,branch:nextBranch,worktreePath:nextRepoPath,conversationId:task.conversationId});
      if(['HANDOFF','AWAITING_APPROVAL','APPROVED','DELIVERY_AUTHORIZED','FAILED','BLOCKED','TIMED_OUT'].includes(task.state)){
       applyTransition(orchestration,{taskId:task.taskId,toState:'EVIDENCE_STALE',eventType:'task_rebound',eventId:`rebind:${task.taskId}:${Date.now()}:${randomUUID().slice(0,6)}`,actor:'human_operator',reason:rebindReason,attemptId:newAttemptId,newRevisionSha:nextSha,taskUpdates:{repository:nextRepo,repoPath:nextRepoPath,branch:nextBranch,gateProfileId:nextProfileId,attemptCount:nextAttemptNum}});
      }else{
       orchestration.updateTaskFields(task.taskId,{repository:nextRepo,repoPath:nextRepoPath,branch:nextBranch,currentSha:nextSha,gateProfileId:nextProfileId,currentAttemptId:newAttemptId,attemptCount:nextAttemptNum});
      }
      orchestration.appendAudit({category:'task',action:'rebind_task',actor:'human_operator',taskId:task.taskId,revisionSha:nextSha,outcome:'rebound',detail:rebindReason});
      return send(200,{task:orchestration.getTask(task.taskId)});
     }
     if(pathname==='/api/orchestration/handoff'){
      const b=await readJson(8192);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      let sha=validSha(b.commitSha)?b.commitSha:task.currentSha;
      if(b.useHead===true&&existsSync(task.repoPath)){
       try{const {stdout}=await exec('git',['-C',task.repoPath,'rev-parse','HEAD'],{timeout:5000,windowsHide:true});if(validSha(stdout.trim()))sha=stdout.trim();}catch{}
      }
      if(!validSha(sha))return send(400,{error:'Valid 40-character commit SHA required for handoff'});
      if(sha!==task.currentSha){
       orchestration.invalidateApprovalsForTask(task.taskId,'Revision changed at manual handoff','human_operator');
       orchestration.invalidateValidationsForTask(task.taskId,'Revision changed at manual handoff');
      }
      const attemptHasValidation=task.currentAttemptId&&orchestration.listValidationRuns(task.taskId,20).some(v=>v.attemptId===task.currentAttemptId&&!['RUNNING','PENDING'].includes(v.status));
      let handoffAttemptId=task.currentAttemptId;
      let handoffAttemptUpdates={};
      if(sha!==task.currentSha&&(['EVIDENCE_STALE','FAILED'].includes(task.state)||attemptHasValidation)){
       const nextAttemptNum=task.attemptCount+1;
       const newAttemptId=`att-${randomUUID().slice(0,12)}`;
       orchestration.createAttempt({attemptId:newAttemptId,taskId:task.taskId,attemptNumber:nextAttemptNum,kind:'handoff',revisionSha:sha,branch:task.branch,worktreePath:task.repoPath,conversationId:task.conversationId});
       handoffAttemptId=newAttemptId;
       handoffAttemptUpdates={attemptCount:nextAttemptNum};
      }
      if(task.state==='IDLE'){
       applyTransition(orchestration,{taskId:task.taskId,toState:'IMPLEMENTING',eventType:'manual_start',eventId:`mstart:${task.taskId}:${Date.now()}`,actor:'human_operator',reason:'Manual implementation start before handoff',attemptId:handoffAttemptId,newRevisionSha:sha,taskUpdates:handoffAttemptUpdates});
      }else if(task.state==='REPAIR_AUTHORIZED'){
       applyTransition(orchestration,{taskId:task.taskId,toState:'REPAIRING',eventType:'manual_repair_start',eventId:`mrep:${task.taskId}:${Date.now()}`,actor:'human_operator',reason:'Manual repair started before handoff',attemptId:handoffAttemptId,newRevisionSha:sha,taskUpdates:handoffAttemptUpdates});
       if(b.beginRepairOnly===true)return send(200,{task:orchestration.getTask(task.taskId)});
      }
      const tr=applyTransition(orchestration,{taskId:task.taskId,toState:'HANDOFF',eventType:'manual_handoff',eventId:`handoff:${task.taskId}:${Date.now()}:${randomUUID().slice(0,6)}`,actor:'human_operator',reason:b.reason||'Explicit human handoff for independent validation',attemptId:handoffAttemptId,newRevisionSha:sha,taskUpdates:handoffAttemptUpdates});
      if(handoffAttemptId)orchestration.updateAttempt(handoffAttemptId,{revisionSha:sha,handoffVerified:true,status:'handoff'});
      return send(200,{task:tr.task});
     }
     if(pathname==='/api/orchestration/validate'){
      const b=await readJson(8192);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(task.state==='VALIDATING'){
       const activeDiag=validationEngine.getActiveDiagnostics().find(d=>d.taskId===task.taskId);
       return send(409,{error:`Validation is already running for task ${task.taskId}`,classification:'RUNNING_VALIDATION',activeValidationId:activeDiag?.validationId||null});
      }
      if(!['HANDOFF','FAILED','EVIDENCE_STALE','TIMED_OUT','RECOVERY_REQUIRED'].includes(task.state)){
       return send(409,{error:`Task must be in HANDOFF, FAILED, EVIDENCE_STALE, TIMED_OUT, or RECOVERY_REQUIRED before validation (current: ${task.state})`});
      }
      if(b.repoPath&&path.resolve(b.repoPath)!==path.resolve(task.repoPath))return send(409,{error:'Validation cannot override task repoPath without /api/orchestration/rebind'});
      if(b.branch&&b.branch!==task.branch)return send(409,{error:'Validation cannot override task branch without /api/orchestration/rebind'});
      if(b.commitSha&&b.commitSha!==task.currentSha)return send(409,{error:'Validation cannot override task commitSha without /api/orchestration/rebind'});
      if(b.profileId&&b.profileId!==task.gateProfileId)return send(409,{error:'Validation cannot override task gateProfileId without /api/orchestration/rebind'});
      if(b.force!==true&&task.state!=='EVIDENCE_STALE'){
       const latestVal=orchestration.listValidationRuns(task.taskId,1)[0];
       const prof=validationEngine.listProfiles().find(p=>p.id===task.gateProfileId);
       if(latestVal&&latestVal.status==='PASS'&&latestVal.commitSha===task.currentSha&&(!prof?.gateConfigDigest||latestVal.gateConfigDigest===prof.gateConfigDigest)){
        const fresh=await validationEngine.verifyEvidenceFreshness({taskId:task.taskId,validationId:latestVal.validationId}).catch(()=>({fresh:false}));
        if(fresh.fresh){
         return send(409,{error:`Fresh passing validation ${latestVal.validationId} already exists for commit ${task.currentSha.slice(0,12)}; pass force=true to re-run.`,classification:'COMPLETED_VALIDATION',validationId:latestVal.validationId});
        }
       }
      }
      let resolveStarted;
      const startedPromise=new Promise(r=>{resolveStarted=r;});
      const runPromise=validationEngine.runValidation({taskId:task.taskId,attemptId:task.currentAttemptId,repoPath:task.repoPath,repository:task.repository,branch:task.branch,commitSha:task.currentSha,profileId:task.gateProfileId,executionMode:b.executionMode||'auto',trustedLocalExecution:b.trustedLocalExecution===true,onStarted:resolveStarted,actor:'human_operator'});
      if(b.wait===true){
       const val=await runPromise;
       return send(200,{validation:val,task:orchestration.getTask(task.taskId)});
      }
      activeValidationPromises.add(runPromise);
      runPromise.catch(()=>{}).finally(()=>activeValidationPromises.delete(runPromise));
      const startedValId=await Promise.race([startedPromise,runPromise.then(v=>v?.validationId)]);
      return send(202,{started:true,taskId:task.taskId,validationId:startedValId||null,state:'VALIDATING'});
     }
     if(pathname==='/api/orchestration/check-freshness'){
      const b=await readJson(4096);
      if(b.validationId&&b.taskId){
       const task=orchestration.getTask(b.taskId);
       if(!task)return send(404,{error:'Task not found'});
       assertValidationOwnership(task,orchestration.getValidationRun(b.validationId),{requireCurrentSha:false});
      }
      return send(200,await validationEngine.verifyEvidenceFreshness({taskId:b.taskId,validationId:b.validationId||null}));
     }
     if(pathname==='/api/orchestration/reject'){
      const b=await readJson(4096);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(task.state!=='AWAITING_APPROVAL')return send(409,{error:`Cannot reject task in state ${task.state}; expected AWAITING_APPROVAL`});
      const val=b.validationId?orchestration.getValidationRun(b.validationId):orchestration.listValidationRuns(task.taskId,1)[0];
      if(val)assertValidationOwnership(task,val,{requireCurrentSha:true});
      const tr=orchestration.transaction(()=>{
       const latest=orchestration.getTask(task.taskId);
       if(!latest||latest.state!=='AWAITING_APPROVAL')throw Object.assign(Error(`Cannot reject task in state ${latest?.state}; expected AWAITING_APPROVAL`),{safe:true,status:409});
       orchestration.invalidateApprovalsForTask(latest.taskId,b.reason||'Rejected by human operator','human_operator');
       if(val){
        orchestration.createApproval({taskId:latest.taskId,attemptId:latest.currentAttemptId,validationId:val.validationId,scope:'local_revision',decision:'rejected',repository:latest.repository,branch:latest.branch,commitSha:val.commitSha,evidenceDigest:val.evidenceDigest||'',gateConfigVersion:val.gateConfigVersion,gateConfigDigest:val.gateConfigDigest||null,note:b.reason||'Revision rejected by operator',actor:'human_operator'});
       }
       return applyTransition(orchestration,{taskId:latest.taskId,toState:'FAILED',eventType:'operator_rejected',eventId:`reject:${latest.taskId}:${Date.now()}`,actor:'human_operator',reason:b.reason||'Revision rejected by human operator',taskUpdates:{lastError:b.reason||'Rejected by operator'}});
      });
      return send(200,{task:tr.task});
     }
     if(pathname==='/api/orchestration/repair-authorize'){
      const b=await readJson(8192);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(activeRepairLocks.has(task.taskId))return send(409,{error:'Concurrent repair authorization already in progress for this task'});
      activeRepairLocks.add(task.taskId);
      try{
       if(!['FAILED','BLOCKED','TIMED_OUT'].includes(task.state))return send(409,{error:`Cannot authorize repair from state ${task.state}`});
       if(task.repairCount>=task.maxRepairs&&b.overrideLimit!==true){
        return send(409,{error:`Maximum repair limit (${task.repairCount}/${task.maxRepairs}) reached. Escalate or review manually before authorizing additional repairs.`});
       }
       const val=b.validationId?orchestration.getValidationRun(b.validationId):orchestration.listValidationRuns(task.taskId,1)[0];
       if(!val)return send(409,{error:'No validation evidence found for repair package generation'});
       assertValidationOwnership(task,val,{requireCurrentSha:true,requireCurrentAttempt:true});
       if(val.status==='PASS')return send(409,{error:'Cannot authorize repair against a passing validation run'});
       const targetConnectionId=b.connectionId||task.connectionId||null;
       if(targetConnectionId)assertConnectionOwnership(task,targetConnectionId);
       const claimKey=`${task.taskId}:${val.validationId}:${task.currentAttemptId||'none'}`;
       const existingPkgs=orchestration.listRepairPackages(task.taskId,50);
       if(orchestration.hasRepairClaim(claimKey)||existingPkgs.some(p=>p.validationId===val.validationId&&(p.dispatchStatus==='claiming'||p.dispatchStatus==='uncertain'))){
        return send(409,{error:'Repair authorization or uncertain dispatch claim already recorded for this validation attempt; reconcile before retrying'});
       }
       const nextAttemptNum=task.attemptCount+1;
       const newAttemptId=`att-${randomUUID().slice(0,12)}`;
       const initialPkg=orchestration.transaction(()=>{
        const attempt=orchestration.createAttempt({attemptId:newAttemptId,taskId:task.taskId,attemptNumber:nextAttemptNum,kind:'repair',revisionSha:val.commitSha,branch:task.branch,conversationId:task.conversationId});
        const built=validationEngine.buildRepairPackage({task,validationRun:val,authorizedBy:'human_operator',attemptId:attempt.attemptId,claimKey,dispatchResult:{mode:'pending',dispatchStatus:'claiming'}});
        applyTransition(orchestration,{taskId:task.taskId,toState:'REPAIR_AUTHORIZED',eventType:'repair_authorized',eventId:`repauth:${task.taskId}:${nextAttemptNum}`,actor:'human_operator',reason:`Repair attempt #${nextAttemptNum} authorized by human operator (${built.failureClass})`,attemptId:attempt.attemptId,taskUpdates:{repairCount:task.repairCount+1,attemptCount:nextAttemptNum}});
        return built;
       });
       const dispatch=await antigravity.dispatchRepair({task,repairPackage:initialPkg,connectionId:targetConnectionId,model:b.model||'flash'});
       if(dispatch.dispatched){
        const pkg=orchestration.updateRepairPackageDispatch(initialPkg.packageId,{dispatchMode:'conversation_service',dispatchStatus:'dispatched',dispatchedConversationId:dispatch.conversationId});
        applyTransition(orchestration,{taskId:task.taskId,toState:'REPAIRING',eventType:'repair_dispatched',eventId:`repdisp:${task.taskId}:${nextAttemptNum}`,actor:'human_operator',reason:`Repair session ${dispatch.conversationId} started via Antigravity ConversationService`,attemptId:newAttemptId,taskUpdates:{conversationId:dispatch.conversationId}});
        return send(200,{task:orchestration.getTask(task.taskId),repairPackage:pkg,dispatch});
       }
       if(dispatch.uncertain){
        const pkg=orchestration.updateRepairPackageDispatch(initialPkg.packageId,{dispatchMode:'uncertain',dispatchStatus:'uncertain',dispatchedConversationId:null,dispatchError:dispatch.error||'Uncertain external agent dispatch'});
        applyTransition(orchestration,{taskId:task.taskId,toState:'RECOVERY_REQUIRED',eventType:'repair_dispatch_uncertain',eventId:`repuncertain:${task.taskId}:${nextAttemptNum}`,actor:'human_operator',reason:`Agent repair dispatch outcome uncertain: ${dispatch.error}`,attemptId:newAttemptId,taskUpdates:{lastError:dispatch.error}});
        return send(502,{error:`Agent dispatch outcome uncertain; task moved to RECOVERY_REQUIRED (duplicate dispatch blocked): ${dispatch.error}`,uncertain:true,task:orchestration.getTask(task.taskId),repairPackage:pkg,dispatch});
       }
       const pkg=orchestration.updateRepairPackageDispatch(initialPkg.packageId,{dispatchMode:'manual_handoff',dispatchStatus:'manual_handoff',dispatchedConversationId:null});
       return send(200,{task:orchestration.getTask(task.taskId),repairPackage:pkg,dispatch});
      }finally{
       activeRepairLocks.delete(task.taskId);
      }
     }
     if(pathname==='/api/orchestration/approve'){
      const b=await readJson(4096);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(task.state!=='AWAITING_APPROVAL')return send(409,{error:`Task must be in AWAITING_APPROVAL to approve revision (current: ${task.state})`});
      const val=b.validationId?orchestration.getValidationRun(b.validationId):orchestration.listValidationRuns(task.taskId,1)[0];
      if(!val||val.status!=='PASS'||!val.evidenceDigest)return send(409,{error:'Passing validation evidence is required for approval'});
      assertValidationOwnership(task,val,{requireCurrentSha:true,requireCurrentAttempt:true});
      if(!val.releaseEligible)return send(409,{error:`Profile "${val.gateConfigVersion}" does not satisfy mandatory release policy (quick/incomplete profiles cannot authorize approval or delivery)`});
      const fresh=await validationEngine.verifyEvidenceFreshness({taskId:task.taskId,validationId:val.validationId});
      if(!fresh.fresh)return send(409,{error:`Evidence invalidated before approval: ${fresh.reason}`});
      if(b.commitSha!==val.commitSha||b.evidenceDigest!==val.evidenceDigest)return send(409,{error:'Approval commit SHA or evidence digest does not match verified evidence'});
      const expectedShort=`APPROVE ${val.commitSha.slice(0,12)}`,expectedFull=`APPROVE ${val.commitSha}`;
      if(b.confirm!==expectedShort&&b.confirm!==expectedFull)return send(400,{error:`Typed confirmation required: ${expectedShort}`});
      const result=orchestration.transaction(()=>{
       const latest=orchestration.getTask(task.taskId);
       if(!latest||latest.state!=='AWAITING_APPROVAL')throw Object.assign(Error(`Task must be in AWAITING_APPROVAL to approve revision (current: ${latest?.state})`),{safe:true,status:409});
       assertValidationOwnership(latest,val,{requireCurrentSha:true,requireCurrentAttempt:true});
       const approval=orchestration.createApproval({taskId:latest.taskId,attemptId:latest.currentAttemptId,validationId:val.validationId,scope:'local_revision',decision:'approved',repository:latest.repository,branch:latest.branch,commitSha:val.commitSha,evidenceDigest:val.evidenceDigest,gateConfigVersion:val.gateConfigVersion,gateConfigDigest:val.gateConfigDigest||null,note:b.note||'Local revision approved by human operator',actor:'human_operator'});
       const tr=applyTransition(orchestration,{taskId:latest.taskId,toState:'APPROVED',eventType:'local_revision_approved',eventId:`approve:${latest.taskId}:${approval.approvalId}`,actor:'human_operator',reason:`Local revision ${val.commitSha.slice(0,12)} approved`,newRevisionSha:val.commitSha,payload:{validationId:val.validationId,evidenceDigest:val.evidenceDigest,gateConfigDigest:val.gateConfigDigest||null,approvalId:approval.approvalId}});
       return {task:tr.task,approval};
      });
      return send(200,result);
     }
     if(pathname==='/api/orchestration/authorize-delivery'){
      const b=await readJson(4096);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(task.state!=='APPROVED')return send(409,{error:`Local revision approval is required before authorizing delivery (current: ${task.state})`});
      const val=b.validationId?orchestration.getValidationRun(b.validationId):orchestration.listValidationRuns(task.taskId,1)[0];
      if(!val||val.status!=='PASS'||!val.evidenceDigest)return send(409,{error:'Verified passing validation run missing'});
      assertValidationOwnership(task,val,{requireCurrentSha:true,requireCurrentAttempt:true});
      if(!val.releaseEligible)return send(409,{error:`Profile "${val.gateConfigVersion}" does not satisfy mandatory release policy for delivery`});
      const fresh=await validationEngine.verifyEvidenceFreshness({taskId:task.taskId,validationId:val.validationId});
      if(!fresh.fresh)return send(409,{error:`Evidence invalidated before delivery authorization: ${fresh.reason}`});
      const expected=`AUTHORIZE DELIVERY ${val.commitSha}`;
      if(b.confirm!==expected)return send(400,{error:`Full exact-SHA confirmation required: ${expected}`});
      const result=orchestration.transaction(()=>{
       const latest=orchestration.getTask(task.taskId);
       if(!latest||latest.state!=='APPROVED')throw Object.assign(Error(`Local revision approval is required before authorizing delivery (current: ${latest?.state})`),{safe:true,status:409});
       assertValidationOwnership(latest,val,{requireCurrentSha:true,requireCurrentAttempt:true});
       const localApproval=orchestration.getValidLocalApproval(latest.taskId,val.commitSha,val.evidenceDigest);
       if(!localApproval||(val.gateConfigDigest&&localApproval.gateConfigDigest!==val.gateConfigDigest))throw Object.assign(Error('Valid unrevoked local approval matching exact revision, evidence digest, and gate config digest is missing'),{safe:true,status:409});
       const deliveryApproval=orchestration.createApproval({taskId:latest.taskId,attemptId:latest.currentAttemptId,validationId:val.validationId,scope:'remote_delivery',decision:'authorized',repository:latest.repository,branch:latest.branch,commitSha:val.commitSha,evidenceDigest:val.evidenceDigest,gateConfigVersion:val.gateConfigVersion,gateConfigDigest:val.gateConfigDigest||null,note:b.note||'Delivery authorized by human operator (awaiting manual GitHub push/PR & explicit delivery confirmation)',actor:'human_operator'});
       const tr=applyTransition(orchestration,{taskId:latest.taskId,toState:'DELIVERY_AUTHORIZED',eventType:'delivery_authorized',eventId:`delivery:${latest.taskId}:${deliveryApproval.approvalId}`,actor:'human_operator',reason:`Remote delivery authorized for exact commit ${val.commitSha.slice(0,12)} (NOT yet delivered; manual push/PR execution required)`,newRevisionSha:val.commitSha,payload:{localApprovalId:localApproval.approvalId,deliveryApprovalId:deliveryApproval.approvalId}});
       return {task:tr.task,approval:deliveryApproval,delivered:false};
      });
      return send(200,result);
     }
     if(pathname==='/api/orchestration/confirm-delivery'){
      const b=await readJson(4096);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(task.state!=='DELIVERY_AUTHORIZED')return send(409,{error:`Delivery must be authorized before confirming delivery completion (current: ${task.state})`});
      const val=b.validationId?orchestration.getValidationRun(b.validationId):orchestration.listValidationRuns(task.taskId,1)[0];
      if(!val||val.status!=='PASS'||!val.evidenceDigest)return send(409,{error:'Verified passing validation run missing'});
      assertValidationOwnership(task,val,{requireCurrentSha:true,requireCurrentAttempt:true});
      const fresh=await validationEngine.verifyEvidenceFreshness({taskId:task.taskId,validationId:val.validationId});
      if(!fresh.fresh)return send(409,{error:`Evidence invalidated before delivery confirmation: ${fresh.reason}`});
      const deliveryReference=String(b.deliveryReference||'').trim().slice(0,300);
      if(!deliveryReference)return send(400,{error:'Execution delivery reference (PR URL, remote push SHA, or release tag) is required to confirm delivery'});
      const expected=`CONFIRM DELIVERED ${val.commitSha}`;
      if(b.confirm!==expected)return send(400,{error:`Full exact-SHA delivery confirmation required: ${expected}`});
      const result=orchestration.transaction(()=>{
       const latest=orchestration.getTask(task.taskId);
       if(!latest||latest.state!=='DELIVERY_AUTHORIZED')throw Object.assign(Error(`Delivery must be authorized before confirming delivery completion (current: ${latest?.state})`),{safe:true,status:409});
       assertValidationOwnership(latest,val,{requireCurrentSha:true,requireCurrentAttempt:true});
       const localApproval=orchestration.getValidLocalApproval(latest.taskId,val.commitSha,val.evidenceDigest);
       const deliveryApproval=orchestration.getValidDeliveryAuthorization(latest.taskId,val.commitSha,val.evidenceDigest);
       if(!localApproval||!deliveryApproval)throw Object.assign(Error('Valid unrevoked local approval and delivery authorization are required'),{safe:true,status:409});
       const confirmation=orchestration.createApproval({taskId:latest.taskId,attemptId:latest.currentAttemptId,validationId:val.validationId,scope:'delivery_confirmed',decision:'delivered',repository:latest.repository,branch:latest.branch,commitSha:val.commitSha,evidenceDigest:val.evidenceDigest,gateConfigVersion:val.gateConfigVersion,gateConfigDigest:val.gateConfigDigest||null,note:`Confirmed delivered (${deliveryReference})`,actor:'human_operator'});
       const tr=applyTransition(orchestration,{taskId:latest.taskId,toState:'COMPLETE',eventType:'delivery_confirmed',eventId:`delivered:${latest.taskId}:${confirmation.approvalId}`,actor:'human_operator',reason:`Delivery confirmed for ${val.commitSha.slice(0,12)}: ${deliveryReference}`,newRevisionSha:val.commitSha,payload:{localApprovalId:localApproval.approvalId,deliveryApprovalId:deliveryApproval.approvalId,deliveryConfirmationId:confirmation.approvalId,deliveryReference}});
       return {task:tr.task,approval:confirmation,delivered:true};
      });
      return send(200,result);
     }
     if(pathname==='/api/orchestration/cancel'){
      const b=await readJson(4096);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      let terminationConfirmed=true;
      const unconfirmedPids=[];
      for(const v of orchestration.listValidationRuns(task.taskId,5)){
       if(v.status==='RUNNING'){
        const res=await validationEngine.cancelValidation(v.validationId,b.reason||'Cancelled by operator');
        if(res&&res.terminationConfirmed===false){terminationConfirmed=false;unconfirmedPids.push(...res.unconfirmedPids);}
       }
      }
      orchestration.invalidateApprovalsForTask(task.taskId,b.reason||'Task cancelled by operator','human_operator');
      const latestTask=orchestration.getTask(task.taskId);
      if(!terminationConfirmed){
       if(latestTask.state!=='RECOVERY_REQUIRED'){
        applyTransition(orchestration,{taskId:task.taskId,toState:'RECOVERY_REQUIRED',eventType:'cancel_unconfirmed',eventId:`cancelerr:${task.taskId}:${Date.now()}`,actor:'human_operator',reason:`Process termination unconfirmed for PID(s): ${unconfirmedPids.join(', ')}`,taskUpdates:{lastError:`Child PIDs unconfirmed: ${unconfirmedPids.join(', ')}`}});
       }
       return send(500,{error:`Unable to confirm child process termination for PID(s): ${unconfirmedPids.join(', ')}`,terminationConfirmed:false,unconfirmedPids,task:orchestration.getTask(task.taskId)});
      }
      if(latestTask.state==='CANCELLED'){
       return send(200,{task:latestTask,terminationConfirmed:true});
      }
      const tr=applyTransition(orchestration,{taskId:task.taskId,toState:'CANCELLED',eventType:'operator_cancelled',eventId:`cancel:${task.taskId}:${Date.now()}`,actor:'human_operator',reason:b.reason||'Cancelled by human operator'});
      return send(200,{task:tr.task,terminationConfirmed:true});
     }
     if(pathname==='/api/orchestration/recover'){
      const b=await readJson(4096);
      const task=orchestration.getTask(b.taskId);
      if(!task)return send(404,{error:'Task not found'});
      if(task.state!=='RECOVERY_REQUIRED')return send(409,{error:`Task is not in RECOVERY_REQUIRED (current: ${task.state})`});
      const targetState=['IDLE','HANDOFF','FAILED','CANCELLED'].includes(b.targetState)?b.targetState:'FAILED';
      const tr=applyTransition(orchestration,{taskId:task.taskId,toState:targetState,eventType:'operator_recovered',eventId:`recover:${task.taskId}:${Date.now()}`,actor:'human_operator',reason:b.reason||`Operator reconciled recovery state -> ${targetState}`,taskUpdates:{lastError:null}});
      return send(200,{task:tr.task});
     }
     if(pathname==='/api/orchestration/emergency-stop'){
      const b=await readJson(4096);
      const activeBeforeStop=new Set(orchestration.listTasks(100).filter(t=>!['COMPLETE','CANCELLED'].includes(t.state)).map(t=>t.taskId));
      const stopRes=await validationEngine.emergencyStopAll(b.reason||'EMERGENCY STOP triggered by human operator');
      const cancelledTasks=[];
      const unconfirmedTasks=[];
      for(const task of orchestration.listTasks(100)){
       orchestration.invalidateApprovalsForTask(task.taskId,'Revoked by EMERGENCY STOP','human_operator');
       if(!['COMPLETE','CANCELLED'].includes(task.state)){
        try{
         const target=stopRes.terminationConfirmed?'CANCELLED':'RECOVERY_REQUIRED';
         const tr=applyTransition(orchestration,{taskId:task.taskId,toState:target,eventType:'emergency_stop',eventId:`estop:${task.taskId}:${Date.now()}:${randomUUID().slice(0,6)}`,actor:'human_operator',reason:stopRes.terminationConfirmed?(b.reason||'Emergency stop triggered by operator'):`Emergency stop left unconfirmed PID(s): ${stopRes.unconfirmedPids.join(', ')}`});
         if(target==='CANCELLED')cancelledTasks.push(tr.task.taskId);
         else unconfirmedTasks.push(tr.task.taskId);
        }catch{}
       }else if(task.state==='CANCELLED'&&activeBeforeStop.has(task.taskId)){
        cancelledTasks.push(task.taskId);
       }
      }
      orchestration.appendAudit({category:'emergency',action:'emergency_stop',actor:'human_operator',outcome:stopRes.terminationConfirmed?'stopped':'partial',detail:`Stopped ${stopRes.stoppedValidations.length} validation(s), cancelled ${cancelledTasks.length} task(s), terminationConfirmed=${stopRes.terminationConfirmed}. Antigravity background sessions must be cancelled manually in Antigravity UI.`});
      return send(stopRes.terminationConfirmed?200:500,{stoppedValidations:stopRes.stoppedValidations,terminationConfirmed:stopRes.terminationConfirmed,unconfirmedPids:stopRes.unconfirmedPids,cancelledTasks,unconfirmedTasks,manualAgentStopRequired:true,note:'Active Studio validations and approvals stopped immediately. Antigravity does not expose programmatic stop; cancel active agent turns in Antigravity UI if needed.'});
     }
     return send(404,{error:'Not found'});
    }catch(e){
     if(e.safe)return send(e.status||400,{error:e.message});
     return send(500,{error:'Local orchestration operation failed'});
    }
   }
   if(req.method==='GET'&&pathname==='/api/infrastructure'){const allowForce=forceRefresh&&(!lastInfraRefresh||now()-lastInfraRefresh>=3000);if(allowForce)lastInfraRefresh=now();return send(200,await infrastructure.sample({force:allowForce}));}
   if(req.method==='GET'&&pathname==='/api/notifications'){return send(200,{...history.notificationSnapshot(),backgroundState,lastBackgroundAt,historyError});}
   if(pathname==='/api/archive'){return send(200,{...history.snapshot(),historyError,backgroundState,lastBackgroundAt,backgroundIntervalSeconds:specialized?60:120});}
   if(pathname==='/api/session')return send(200,{releaseVersion:RELEASE_VERSION,localWorkspaceWrites:specialized,controls,reviewedReruns:controls&&reviewedReruns,localDelivery:!!delivery,nonce:controls||deployment?nonce:null,deployment:!!deployment,repository,specialized,workspaces:scopedWorkspaces});
   if(pathname==='/api/deployment'){
    if(req.method==='GET')return send(200,deployment?deployment.snapshot():{available:false});
    if(!deployment||req.headers['x-repx-session']!==nonce||!allowedOrigins.has(req.headers.origin))return send(403,{error:'Explicit local deployment mode required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    let raw='';req.setEncoding('utf8');for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>2048)return send(413,{error:'Request too large'});}let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'Invalid JSON'});}
    try{return send(202,deployment.start(b));}catch(e){return send(e.safe?e.status:500,{error:e.safe?e.message:'Local preview operation unavailable'});}
   }
   if(req.method==='GET'&&pathname==='/api/local-delivery')return send(200,delivery?{available:true,...delivery.snapshot()}:{available:false});
   if(req.method==='POST'&&['/api/local-delivery','/api/retry-reviewed'].includes(pathname)){
    if(!controls||req.headers['x-repx-session']!==nonce||!allowedOrigins.has(req.headers.origin))return send(403,{error:'Explicit local control session required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    let raw='';req.setEncoding('utf8');for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>4096)return send(413,{error:'Request too large'});}let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'Invalid JSON'});}
    if(pathname==='/api/local-delivery'){if(!delivery)return send(403,{error:'Local library unavailable'});try{return send(202,delivery.start(b));}catch(e){return send(e.safe?e.status:500,{error:e.safe?e.message:'Local delivery operation unavailable'});}}
    if(!reviewedReruns)return send(403,{error:'Reviewed retries disabled'});
    if(retryBusy||cancelBusy||(retryLast&&now()-retryLast<30000))return send(429,{error:'Remote control busy or cooling down'});
    if(!b||!validId(b.id)||!validId(b.attempt)||!validSha(b.sha)||b.confirm!==`RERUN ${b.id} ${b.sha}`||runAttempt(b.id)!==b.attempt||runScope(b.id)?.sha!==b.sha)return send(400,{error:'Exact observed run, attempt and SHA confirmation required'});
    const scope=runScope(b.id);retryBusy=true;try{const denied=await verifyRetry(upstream,b);if(denied)return send(409,{error:denied});if(runScope(b.id)!==scope||scope.sha!==b.sha)return send(409,{error:'Observed run changed; refresh before retry'});retryLast=now();if(!history.claimAction(b.id,b.attempt,'retry',timestamp(now())))return send(409,{error:'A retry was already requested for this attempt. Inspect GitHub; no repeated mutation.'});try{await upstream(`repos/${repository}/actions/runs/${b.id}/rerun`,'POST');}catch{try{history.recordAction(b.id,b.attempt,'retry_uncertain',timestamp(now()));}catch{historyError=true;}dropCache('runs');return send(502,{error:'Rerun outcome unknown. Inspect GitHub before retrying.'});}try{history.recordAction(b.id,b.attempt,'retry_accepted',timestamp(now()));}catch{historyError=true;}dropCache('runs');return send(202,{message:'Rerun requested; wait for a new attempt in GitHub. No result is implied.'});}finally{retryBusy=false;}
   }
   if(pathname==='/api/cancel'&&req.method==='POST'){
    if(!controls||req.headers['x-repx-session']!==nonce||!allowedOrigins.has(req.headers.origin))return send(403,{error:'Cancellation requires local control mode and same-origin session'});
    if(cancelBusy||retryBusy||(lastCancel&&now()-lastCancel<10000))return send(429,{error:'Another cancellation is pending or cooling down'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    cancelBusy=true;try{
     let raw='';req.setEncoding('utf8');for await(const c of req){raw+=c;if(Buffer.byteLength(raw)>2048)return send(413,{error:'Request too large'});}
     let b;try{b=JSON.parse(raw)}catch{return send(400,{error:'Invalid JSON'});}
     if(!b||!validId(b.id)||!validId(b.attempt)||b.confirm!==`CANCEL ${b.id}`||runAttempt(b.id)!==b.attempt||!validSha(runScope(b.id)?.sha))return send(400,{error:'Confirm the observed run, attempt and valid revision'});
     const scope=runScope(b.id);const fresh=await upstream(`repos/${repository}/actions/runs/${b.id}`);
     if(runScope(b.id)!==scope||fresh?.id!==b.id||fresh.run_attempt!==b.attempt||fresh.head_sha!==scope.sha||!['in_progress','queued','waiting','pending','requested'].includes(fresh.status))return send(409,{error:'Run state changed; refresh before cancellation'});
     lastCancel=now();if(!history.claimAction(b.id,b.attempt,'cancel',timestamp(now())))return send(409,{error:'Cancellation was already requested for this attempt. Inspect GitHub.'});try{await upstream(`repos/${repository}/actions/runs/${b.id}/cancel`,'POST');}catch{try{history.recordAction(b.id,b.attempt,'cancel_uncertain',timestamp(now()));}catch{historyError=true;}dropCache('runs');return send(502,{error:'Cancellation outcome unknown. Check GitHub before retrying.'});}try{history.recordAction(b.id,b.attempt,'cancel_accepted',timestamp(now()));}catch{historyError=true;}dropCache('runs');return send(202,{message:'Cancellation requested. GitHub has not yet confirmed completion.'});
    }finally{cancelBusy=false;}
   }
   if(pathname==='/api/operations'){
    const endpoints=[['workflows','actions/workflows?per_page=100'],['pulls','pulls?state=open&per_page=50'],['deployments','deployments?per_page=30'],['releases','releases?per_page=30'],['artifacts','actions/artifacts?per_page=50']];
    // Sequential retrieval respects the shared upstream concurrency limit.
    const out={};for(const [key,url] of endpoints){try{const e=await gh(key,`repos/${repository}/${url}`,60000);const v=e.data;let rows;const source=key==='workflows'?v?.workflows:key==='artifacts'?v?.artifacts:v;if(!Array.isArray(source))throw Error('Invalid inventory response');
     if(key==='workflows')rows=safeArray(v?.workflows).map(x=>({id:x.id,name:x.name,path:x.path,state:x.state}));
     if(key==='pulls')rows=safeArray(v).map(x=>({number:x.number,title:x.title,draft:x.draft,head:x.head?.ref,sha:x.head?.sha,base:x.base?.ref,updated_at:x.updated_at}));
     if(key==='deployments')rows=safeArray(v).map(x=>({id:x.id,environment:x.environment,ref:x.ref,sha:x.sha,created_at:x.created_at}));
     if(key==='releases')rows=safeArray(v).map(x=>({id:x.id,tag_name:x.tag_name,name:x.name,draft:x.draft,prerelease:x.prerelease,published_at:x.published_at}));
     if(key==='artifacts')rows=safeArray(v?.artifacts).map(x=>({id:x.id,name:x.name,size_in_bytes:x.size_in_bytes,expired:x.expired,expires_at:x.expires_at,run_id:x.workflow_run?.id}));
     if(key==='pulls'){rows=uniqueRows(rows,x=>x?.number);const next=new Map();for(const x of rows){if(!validSha(x.sha))continue;const old=pullScope(x.number);next.set(x.number,old?.sha===x.sha?old:{sha:x.sha});}observedPulls=next;pullScopeAt=e.time;}out[key]={rows,observedAt:timestamp(e.time),limit:key==='workflows'?100:['deployments','releases'].includes(key)?30:50};
    }catch{if(key==='pulls'){observedPulls.clear();pullScopeAt=null;}out[key]={rows:null,observedAt:null,error:'Unavailable — check GitHub access or retry.'};}}
    return send(200,out);
   }
   const pm=pathname.match(/^\/api\/pulls\/(\d{1,16})\/checks$/);
   if(pm){const n=Number(pm[1]),scope=pullScope(n),sha=scope?.sha;if(!scope)return send(404,{error:'PR not in observed open inventory'});const p=await gh(`pr:${n}`,`repos/${repository}/pulls/${n}`,10000);if(p.data?.head?.sha!==sha||p.data?.state!=='open'){if(pullScope(n)===scope){observedPulls.delete(n);dropCache('pulls');dropCache(`pr:${n}`);}return send(409,{error:'PR changed; refresh inventory'});}const checks=await gh(`checks:${sha}`,`repos/${repository}/commits/${sha}/check-runs?per_page=100`,10000);const statuses=await gh(`statuses:${sha}`,`repos/${repository}/commits/${sha}/status?per_page=100`,10000);if(!Array.isArray(checks.data?.check_runs)||!Array.isArray(statuses.data?.statuses))throw Error('Invalid check data');if(pullScope(n)!==scope)return send(409,{error:'PR observation changed; refresh inventory'});return send(200,{sha,mergeable:p.data.mergeable,mergeable_state:p.data.mergeable_state,draft:p.data.draft,checks:checks.data.check_runs.map(c=>({name:c.name,status:c.status,conclusion:c.conclusion})),statuses:statuses.data.statuses.map(c=>({name:c.context,state:c.state})),truncated:checks.data.total_count>checks.data.check_runs.length||statuses.data.total_count>statuses.data.statuses.length,observedAt:timestamp(Math.min(p.time,checks.time,statuses.time))});}
   const lm=pathname.match(/^\/api\/runs\/(\d{1,16})\/logs\/(\d{1,16})$/);
   if(lm){const id=Number(lm[1]),job=Number(lm[2]);const scope=runScope(id);const snapshot=observedJobs.get(id);if(!validId(job)||!scope||!validSha(scope.sha)||snapshot?.scope!==scope||!scopeFresh(snapshot.at)||!snapshot.jobs.some(j=>j.id===job&&j.status==='completed'))return send(404,{error:'Select a completed job from the fresh observed attempt'});const entry=await gh(`log:${id}:${scope.attempt}:${scope.sha}:${job}`,`log:${job}`,60000);if(runScope(id)!==scope||observedJobs.get(id)!==snapshot||!scopeFresh(snapshot.at))return send(409,{error:'Run or job observation changed. Refresh overview.'});return send(200,{text:sanitizeLog(entry.data),observedAt:timestamp(entry.time),limit:240000});}
   if(pathname==='/api/overview'){
    if(forceRefresh&&(!lastManualRefresh||now()-lastManualRefresh>=3000)){lastManualRefresh=now();dropCache('runs');dropCache('runners');}
    return send(200,await overview());
   }
   const m=pathname.match(/^\/api\/runs\/(\d{1,16})\/jobs$/);
   if(m){const id=Number(m[1]),scope=runScope(id);if(!validId(id)||!scope)return send(404,{error:'Run not in the fresh observed window. Refresh overview.'});const attempt=scope.attempt;let entry;try{entry=await gh(`jobs:${id}:${attempt}:${scope.sha}`,`repos/${repository}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`,12000);if(!Array.isArray(entry.data?.jobs))throw Error('Invalid response');}catch(e){if(observedJobs.get(id)?.scope===scope)observedJobs.delete(id);throw e;}if(runScope(id)!==scope)return send(409,{error:'Run observation changed. Refresh overview.'});const jobs=uniqueRows(entry.data.jobs,j=>j?.id).filter(j=>(j.run_id===undefined||j.run_id===id)&&(j.run_attempt===undefined||j.run_attempt===attempt)&&(j.head_sha===undefined||j.head_sha===scope.sha)).slice(0,100).map(j=>({id:j.id,name:j.name,status:j.status,conclusion:j.conclusion,runner_name:j.runner_name,started_at:j.started_at,completed_at:j.completed_at,steps:safeArray(j.steps).map(stepFields)}));observedJobs.set(id,{scope,at:entry.time,jobs});return send(200,{jobs,attempt,observedAt:timestamp(entry.time),truncated:Number(entry.data.total_count)>jobs.length||entry.data.jobs.length>jobs.length});}
   return send(404,{error:'Not found'});
  }catch(e){const msg=e.code==='ENOENT'?'GitHub CLI not found. Install gh or add it to PATH.':e.killed?'GitHub request timed out.':now()<cooldownUntil?'GitHub rate limit reached. Polling paused for up to 60 seconds.':'GitHub data unavailable. Check gh auth status, permissions or connectivity.';return send(502,{error:msg});}
 });
 server.maxConnections=32;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;server.setTimeout(120000,socket=>socket.destroy());server.on('listening',()=>{if(deploymentEnabled&&delivery){try{deployment=createDeployment(delivery,{port:previewPort});}catch{console.error('Preview service could not initialize; deployment disabled.');}}if(background){backgroundTimer=setInterval(backgroundPoll,specialized?60000:120000);backgroundTimer.unref();void backgroundPoll();if(antigravity){heartbeatTimer=setInterval(()=>antigravity.checkHeartbeats(),30000);heartbeatTimer.unref();}}});server.on('close',()=>{clearInterval(backgroundTimer);clearInterval(heartbeatTimer);void validationEngine?.emergencyStopAll('Studio server closing');history.close();pipelines?.close();orchestration?.close();if(deployment)void deployment.close().finally(()=>delivery.close());else if(delivery)void delivery.close();});return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const cliArg=prefix=>process.argv.find(x=>x.startsWith(prefix))?.slice(prefix.length)||null;
 const profileArg=cliArg('--workspace-port=');
 const portCli=cliArg('--port=');
 const dataDir=path.resolve(cliArg('--data-dir=')||defaultDataDir());
 const studioDir=path.resolve(cliArg('--studio-root=')||DEFAULT_STUDIO_DIR);
 const instanceId=cliArg('--instance-id=')||process.env.REPX_INSTANCE_ID||null;
 const profiles=profileArg?loadWorkspaces():[{repository:REPO,port:portCli&&/^\d+$/.test(portCli)?Number(portCli):8787}];
 const profile=profileArg?profiles.find(p=>String(p.port)===profileArg):profiles[0];
 if(!profile)throw Error('Workspace not configured');
 const {repository,port}=profile;
 const primary=repository===REPO;
 if(profileArg&&process.argv.some(x=>['--controls','--reviewed-reruns','--deployment'].includes(x)))throw Error('Portfolio mode is read-only');
 const deliveryDir=primary?path.resolve(cliArg('--delivery-dir=')||defaultDeliveryDir(dataDir)):null;
 const legacyDeliveryDir=path.join(studioDir,'local-delivery');
 const legacyDeliveryPending=primary&&deliveryDir&&path.resolve(legacyDeliveryDir).toLowerCase()!==deliveryDir.toLowerCase()?hasLegacyDeliveryData(legacyDeliveryDir):false;
 const historyPath=workspaceHistoryPath(repository,defaultHistoryPath(dataDir));
 const server=createMonitor({port,repository,workspaces:profiles,controls:process.argv.includes('--controls'),reviewedReruns:process.argv.includes('--reviewed-reruns'),releaseDirectory:deliveryDir,historyPath,dataDir,orchestrationPath:cliArg('--data-dir=')?path.join(dataDir,'orchestration.sqlite'):defaultOrchestrationPath(dataDir),instanceId,studioDir,legacyDeliveryPending,background:!process.argv.includes('--no-background'),deploymentEnabled:process.argv.includes('--deployment')});
 server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`Port ${port} is in use. Close the previous monitor.`:'Cannot start local monitor.');process.exitCode=1;});
 server.listen(port,HOST,()=>{console.log(`CI-CD-Studio V${RELEASE_VERSION}: http://127.0.0.1:${port} (${repository})\nLocal monitor. Close this terminal to stop monitoring.`);if(process.argv.includes('--open')&&process.platform==='win32')execFile('rundll32.exe',['url.dll,FileProtocolHandler',`http://127.0.0.1:${port}`],{windowsHide:true},()=>{});});
 let shuttingDown=false;
 const shutdown=()=>{if(shuttingDown)return;shuttingDown=true;server.closeAllConnections();server.close(()=>process.exit(0));};
 if(process.argv.includes('--supervised')){
  if(!process.send){console.error('Supervisor IPC required.');process.exit(1);}
  process.on('message',m=>{if(m?.type==='studio-dashboard-stop')shutdown();});
  process.on('disconnect',()=>shutdown());
 }
 process.on('SIGINT',shutdown);
 process.on('SIGTERM',shutdown);
}
