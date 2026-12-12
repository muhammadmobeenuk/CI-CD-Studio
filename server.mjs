import http from 'node:http';
import {RELEASE_VERSION,API_PROTOCOL_VERSION} from './release-info.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {createHistory,defaultHistoryPath} from './history.mjs';
import {snapshot as queueSnapshot,sample as sampleLoad} from './scheduler/engine.mjs';
import {createInfrastructure} from './infrastructure.mjs';
import {createReleaseEngine,validSha} from './release-engine.mjs';
import {verifyRetry} from './retry-policy.mjs';
import {createPipelines} from './pipelines.mjs';
import {createDeployment} from './deployment.mjs';
import {executeEvidence,validateEvidence} from './evidence.mjs';
import {PRIMARY,validRepository,loadWorkspaces,workspaceHistoryPath} from './workspaces.mjs';
const exec=promisify(execFile);
export const REPO=PRIMARY;
const HOST='127.0.0.1';
async function githubLog(job,repository=REPO){
 const {stdout}=await exec('gh',['run','view','--repo',`github.com/${repository}`,'--job',String(job),'--log'],{timeout:30000,maxBuffer:4*1024*1024,windowsHide:true,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_DEBUG:'',GH_NO_UPDATE_NOTIFIER:'1',NO_COLOR:'1'}});
 return sanitizeLog(stdout);
}
// Best-effort masking of recognizable credentials; logs can still contain arbitrary sensitive content.
export function sanitizeLog(value){return String(value??'').replace(/\x1b\][^\x07\x1b\r\n]*(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'').replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,'[REDACTED GITHUB TOKEN]').replace(/(\bAuthorization\s*:\s*(?:Bearer|Basic)\s+)[^\s,;]+/gi,'$1[REDACTED]').replace(/-----BEGIN (?:[A-Z0-9 ]{0,40})PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]{0,40})PRIVATE KEY-----|$)/g,'[REDACTED PRIVATE KEY]').replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi,'$1[REDACTED]@').replace(/(\b(?:AWS_SECRET_ACCESS_KEY|GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN)\s*=\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s;]+)/gi,'$1[REDACTED]').slice(-240000);}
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
export function createMonitor({port=8787,request=github,now=Date.now,controls=false,readLog=githubLog,historyPath=':memory:',background=false,infrastructure=createInfrastructure(),releaseDirectory=null,reviewedReruns=false,repository=REPO,workspaces=null,deploymentEnabled=false,previewPort=8791}={}){
 if(!validRepository(repository))throw Error('Invalid repository scope');
 const specialized=repository===REPO;
 if(!specialized&&(controls||reviewedReruns||releaseDirectory||deploymentEnabled))throw Error('Additional repositories are read-only; specialized controls unavailable');
 const scopedWorkspaces=workspaces??[{repository,port}];
 const history=createHistory(historyPath);const pipelines=specialized?createPipelines(historyPath===':memory:'?':memory:':historyPath+'.pipelines.sqlite'):null;const delivery=releaseDirectory?createReleaseEngine(releaseDirectory):null;let deployment=null;let evidenceBusy=false,evidenceLast=0;let retryBusy=false;let retryLast=0;let historyError=false,lastBackgroundAt=null,backgroundState=background?'waiting':'disabled',backgroundBusy=false,backgroundTimer=null;
 const nonce=randomBytes(32).toString('hex');let cancelBusy=false;let lastCancel=0;let lastManualRefresh=0;let lastInfraRefresh=0;let observedJobs=new Map();let observedPulls=new Map();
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
  const forceRefresh=urlObj.searchParams.get('refresh')==='1';
  const portfolioNavigation=req.method==='GET'&&pathname==='/'&&req.headers['sec-fetch-site']==='same-site'&&req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document';
  if(!allowedHosts.has(req.headers.host)||(req.headers.origin&&(!allowedOrigins.has(req.headers.origin)||req.headers.origin!==`http://${req.headers.host}`))||(['cross-site','same-site'].includes(req.headers['sec-fetch-site'])&&!portfolioNavigation))return send(403,{error:'Local same-origin access required'});
  if(req.method!=='GET'&&!(req.method==='POST'&&['/api/cancel','/api/local-delivery','/api/retry-reviewed','/api/evidence','/api/pipelines','/api/deployment'].includes(pathname)))return send(405,{error:'Unsupported operation'});
  if(req.method==='GET'&&(pathname==='/favicon.ico'||pathname==='/favicon.svg')){res.writeHead(200,{'Content-Type':'image/svg+xml'});return res.end(files[2]);}
  if(pathname==='/RepX-Colab.ipynb'&&repository===PRIMARY){
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="RepX-Colab.ipynb"'});
    return res.end(files[3]);
  }
  if(pathname==='/'||pathname==='/index.html'||pathname==='/app.js'){const js=pathname==='/app.js';res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});return res.end(js?files[1]:files[0].toString('utf8').replaceAll('https://github.com/muhammadmobeenuk/RepX-AI','https://github.com/'+repository).replace('data-repository="muhammadmobeenuk/RepX-AI"','data-repository="'+repository+'"').replace('id="workspaceName">RepX-AI','id="workspaceName">'+repository.split('/')[1]));}
  if(!pathname.startsWith('/api/'))return send(404,{error:'Not found'});
  if(req.headers['x-repx-monitor']!=='1')return send(403,{error:'Monitor request header required'});
  try{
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
   if(req.method==='GET'&&pathname==='/api/health'){while(issued.length&&now()-issued[0]>=60000)issued.shift();return send(200,{version:API_PROTOCOL_VERSION,releaseVersion:RELEASE_VERSION,repository,mode:deployment?'preview':controls?'controls':'read-only',cache:{entries:cache.size,bytes:cacheBytes,limitBytes:CACHE_CAP},upstream:{active:upstreamActive,limit:4,requestsLastMinute:issued.length,limitPerMinute:specialized?40:20,cooldownUntil:now()<cooldownUntil?timestamp(cooldownUntil):null},backgroundState,lastBackgroundAt,historyError,security:{scopeMaxAgeSeconds:SCOPE_TTL/1000,runScopeFresh:scopeFresh(runScopeAt),pullScopeFresh:scopeFresh(pullScopeAt),runScopeCount:scopeFresh(runScopeAt)?allowedRuns.size:0,logScopeCount:scopeFresh(runScopeAt)?[...observedJobs.values()].filter(x=>scopeFresh(x.at)).length:0},observedAt:timestamp(now())});}
   if(req.method==='GET'&&pathname==='/api/local-queue'){
    if(!specialized)return send(403,{error:'Primary repository only'});
    const resource=await sampleLoad();
    return send(200,{...queueSnapshot(),resource});
   }
   if(req.method==='GET'&&pathname==='/api/infrastructure'){const allowForce=forceRefresh&&(!lastInfraRefresh||now()-lastInfraRefresh>=3000);if(allowForce)lastInfraRefresh=now();return send(200,await infrastructure.sample({force:allowForce}));}
   if(req.method==='GET'&&pathname==='/api/notifications'){return send(200,{...history.notificationSnapshot(),backgroundState,lastBackgroundAt,historyError});}
   if(pathname==='/api/archive'){return send(200,{...history.snapshot(),historyError,backgroundState,lastBackgroundAt,backgroundIntervalSeconds:specialized?60:120});}
   if(pathname==='/api/session')return send(200,{releaseVersion:RELEASE_VERSION,localWorkspaceWrites:specialized,controls,reviewedReruns:controls&&reviewedReruns,localDelivery:!!delivery,nonce:controls||deployment?nonce:null,deployment:!!deployment,repository,specialized,workspaces:scopedWorkspaces});
   if(pathname==='/api/deployment'){
    if(req.method==='GET')return send(200,deployment?deployment.snapshot():{available:false});
    if(!deployment||req.headers['x-repx-session']!==nonce||req.headers.origin!==origin)return send(403,{error:'Explicit local deployment mode required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    let raw='';req.setEncoding('utf8');for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>2048)return send(413,{error:'Request too large'});}let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'Invalid JSON'});}
    try{return send(202,deployment.start(b));}catch(e){return send(e.safe?e.status:500,{error:e.safe?e.message:'Local preview operation unavailable'});}
   }
   if(req.method==='GET'&&pathname==='/api/local-delivery')return send(200,delivery?{available:true,...delivery.snapshot()}:{available:false});
   if(req.method==='POST'&&['/api/local-delivery','/api/retry-reviewed'].includes(pathname)){
    if(!controls||req.headers['x-repx-session']!==nonce||req.headers.origin!==origin)return send(403,{error:'Explicit local control session required'});
    if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
    let raw='';req.setEncoding('utf8');for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>4096)return send(413,{error:'Request too large'});}let b;try{b=JSON.parse(raw);}catch{return send(400,{error:'Invalid JSON'});}
    if(pathname==='/api/local-delivery'){if(!delivery)return send(403,{error:'Local library unavailable'});try{return send(202,delivery.start(b));}catch(e){return send(e.safe?e.status:500,{error:e.safe?e.message:'Local delivery operation unavailable'});}}
    if(!reviewedReruns)return send(403,{error:'Reviewed retries disabled'});
    if(retryBusy||cancelBusy||(retryLast&&now()-retryLast<30000))return send(429,{error:'Remote control busy or cooling down'});
    if(!b||!validId(b.id)||!validId(b.attempt)||!validSha(b.sha)||b.confirm!==`RERUN ${b.id} ${b.sha}`||runAttempt(b.id)!==b.attempt||runScope(b.id)?.sha!==b.sha)return send(400,{error:'Exact observed run, attempt and SHA confirmation required'});
    const scope=runScope(b.id);retryBusy=true;try{const denied=await verifyRetry(upstream,b);if(denied)return send(409,{error:denied});if(runScope(b.id)!==scope||scope.sha!==b.sha)return send(409,{error:'Observed run changed; refresh before retry'});retryLast=now();if(!history.claimAction(b.id,b.attempt,'retry',timestamp(now())))return send(409,{error:'A retry was already requested for this attempt. Inspect GitHub; no repeated mutation.'});try{await upstream(`repos/${repository}/actions/runs/${b.id}/rerun`,'POST');}catch{try{history.recordAction(b.id,b.attempt,'retry_uncertain',timestamp(now()));}catch{historyError=true;}dropCache('runs');return send(502,{error:'Rerun outcome unknown. Inspect GitHub before retrying.'});}try{history.recordAction(b.id,b.attempt,'retry_accepted',timestamp(now()));}catch{historyError=true;}dropCache('runs');return send(202,{message:'Rerun requested; wait for a new attempt in GitHub. No result is implied.'});}finally{retryBusy=false;}
   }
   if(pathname==='/api/cancel'&&req.method==='POST'){
    if(!controls||req.headers['x-repx-session']!==nonce||req.headers.origin!==origin)return send(403,{error:'Cancellation requires local control mode and same-origin session'});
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
 server.maxConnections=32;server.keepAliveTimeout=5000;server.maxRequestsPerSocket=100;server.setTimeout(120000,socket=>socket.destroy());server.on('listening',()=>{if(deploymentEnabled&&delivery){try{deployment=createDeployment(delivery,{port:previewPort});}catch{console.error('Preview service could not initialize; deployment disabled.');}}if(background){backgroundTimer=setInterval(backgroundPoll,specialized?60000:120000);backgroundTimer.unref();void backgroundPoll();}});server.on('close',()=>{clearInterval(backgroundTimer);history.close();pipelines?.close();if(deployment)void deployment.close().finally(()=>delivery.close());else if(delivery)void delivery.close();});return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const profileArg=process.argv.find(x=>x.startsWith('--workspace-port='));
 const profiles=profileArg?loadWorkspaces():[{repository:REPO,port:8787}];
 const profile=profileArg?profiles.find(p=>String(p.port)===profileArg.split('=')[1]):profiles[0];
 if(!profile)throw Error('Workspace not configured');
 const {repository,port}=profile;
 const primary=repository===REPO;
 if(profileArg&&process.argv.some(x=>['--controls','--reviewed-reruns','--deployment'].includes(x)))throw Error('Portfolio mode is read-only');
 const server=createMonitor({port,repository,workspaces:profiles,controls:process.argv.includes('--controls'),reviewedReruns:process.argv.includes('--reviewed-reruns'),releaseDirectory:primary?path.join(path.dirname(workspaceHistoryPath(repository)),'local-delivery'):null,historyPath:process.argv.includes('--studio-supervised')&&process.env.REPX_HISTORY_PATH?process.env.REPX_HISTORY_PATH:workspaceHistoryPath(repository),background:!process.argv.includes('--no-background'),deploymentEnabled:process.argv.includes('--deployment')});
 server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`Port ${port} is in use. Close the previous monitor.`:'Cannot start local monitor.');process.exitCode=1;});
 server.listen(port,HOST,()=>{console.log(`RepX DevOps Studio V${RELEASE_VERSION}: http://127.0.0.1:${port} (${repository})\nLocal monitor. Close this terminal to stop monitoring.`);if(process.argv.includes('--open')&&process.platform==='win32')execFile('rundll32.exe',['url.dll,FileProtocolHandler',`http://127.0.0.1:${port}`],{windowsHide:true},()=>{});});
 process.on('SIGINT',()=>{server.closeAllConnections();server.close(()=>process.exit(0));});
}
