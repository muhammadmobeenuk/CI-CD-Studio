import {assess} from '/readiness.mjs';
const primaryScope=true;
let currentView='home';
const by=id=>document.getElementById(id);
const get=async(path,timeoutMs=15000)=>{
 const reply=await fetch(path,{headers:{'X-RepX-Monitor':'1'},signal:AbortSignal.timeout(timeoutMs),cache:'no-store'});
 let data=null;
 try{data=await reply.json()}catch{}
 if(!reply.ok){
  const err=Error(data?.error||data?.message||'Local monitor unavailable');
  err.status=reply.status;err.payload=data;throw err;
 }
 return data;
};
const foregroundPoll=(fn,delay)=>{
 setInterval(()=>{if(!document.hidden)fn()},delay);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)fn()});
};
const changeView=()=>{};
const hasBrowserDom=by('autoPanel')?.tagName==='SECTION';

const STAGE_NAMES=[
 'preflight','source-integrity','install','structure-and-typecheck','changed-files',
 'build','test','backend-validation','assets','browser','responsive','report','cleanup'
];
const ALL_VIEWS=['overview','accounts','live','tests','release','colab','repo','history','settings','sched','cloudPilot','checks'];
let csrfToken=null;
const inFlight={overview:false,live:false,history:false,colab:false,repo:false,settings:false};
let state={
 overview:null,
 live:null,
 history:null,
 colab:null,
 repo:null,
 settings:null,
 selectedJobId:null,
 selectedJobReport:null,
 pendingTermRuntime:null,
 activeElapsedInterval:null
};

function el(tag,cls,text){
 const n=document.createElement(tag);
 if(cls)n.className=cls;
 if(text!==undefined&&text!==null)n.textContent=String(text);
 return n;
}
function badgeClass(val){
 const v=String(val||'').toUpperCase();
 if(['PASS','PASSED','CLEAN','CONNECTED','INSTALLED','VERIFIED'].includes(v))return 'badge badgePass';
 if(['FAIL','FAILED','ERROR','DIRTY','INVALID','MISMATCHED','CLEANUP_REQUIRED','INFRASTRUCTURE_ERROR'].includes(v))return 'badge badgeFail';
 if(['RUNNING','ACTIVE','PENDING','IN_PROGRESS'].includes(v))return 'badge badgeRun';
 if(['LOCKED'].includes(v))return 'badge badgeLocked';
 return 'badge badgeWarn';
}
function fmtDate(iso){
 if(!iso)return '—';
 const d=Date.parse(iso);
 return Number.isFinite(d)?new Date(d).toLocaleString():String(iso);
}
function fmtDuration(sec){
 if(!Number.isFinite(sec)||sec<0)return '—';
 if(sec<60)return sec.toFixed(1)+'s';
 const m=Math.floor(sec/60),s=Math.round(sec%60);
 return m+'m '+String(s).padStart(2,'0')+'s';
}
function fmtBytes(bytes){
 if(!Number.isFinite(bytes)||bytes<0)return '—';
 if(bytes<1024)return bytes+' B';
 if(bytes<1048576)return (bytes/1024).toFixed(1)+' KiB';
 return (bytes/1048576).toFixed(2)+' MiB';
}
function fmtElapsedMs(ms){
 if(!Number.isFinite(ms)||ms<0)return '00:00';
 const totalSec=Math.floor(ms/1000);
 const h=Math.floor(totalSec/3600);
 const m=Math.floor((totalSec%3600)/60);
 const s=totalSec%60;
 return (h>0?String(h).padStart(2,'0')+':':'')+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
}
function setOnline(ok,detail){
 const conn=by('mastConn'),txt=by('mastConnText'),alert=by('globalAlert');
 if(conn)conn.className=ok?'local':'local isOffline';
 if(txt)txt.textContent=location.host+(ok?' · Connected':' · Offline');
 if(alert){
  alert.hidden=ok;
  if(!ok&&by('globalAlertDetail'))by('globalAlertDetail').textContent=detail||'Cannot reach local Studio server. Previously loaded data remains visible.';
 }
}
async function ensureSession(force=false){
 if(csrfToken&&!force)return csrfToken;
 try{
  const s=await get('/api/session');
  csrfToken=s.csrfToken||null;
  setOnline(true);
  return csrfToken;
 }catch(e){
  if(!e.status)setOnline(false,e.message);
  throw e;
 }
}
async function post(path,body={}){
 try{
  let token=await ensureSession();
  const send=t=>fetch(path,{
   method:'POST',
   headers:{'X-RepX-Monitor':'1','X-RepX-CSRF':t||'','Content-Type':'application/json'},
   body:JSON.stringify(body),
   signal:AbortSignal.timeout(30000),
   cache:'no-store'
  });
  let reply=await send(token);
  if(reply.status===403){
   token=await ensureSession(true);
   reply=await send(token);
  }
  let data=null;
  try{data=await reply.json()}catch{}
  if(!reply.ok){
   const err=Error(data?.error||data?.message||'Request failed ('+reply.status+')');
   err.status=reply.status;err.payload=data;throw err;
  }
  setOnline(true);
  return data;
 }catch(e){
  if(!e.status)setOnline(false,e.message);
  throw e;
 }
}
async function copyText(text,msgEl,okMsg){
 try{
  await navigator.clipboard.writeText(text);
  if(msgEl)msgEl.textContent=okMsg||'Copied to clipboard.';
 }catch{
  if(msgEl)msgEl.textContent='Clipboard blocked. Copy manually from the code box.';
 }
}

function resolveRoute(){
 const h=(location.hash||'').replace(/^#/,'').toLowerCase();
 if(!hasBrowserDom){
  if(h==='checks')return 'checks';
  if(h==='colab'||h==='manual-colab')return 'colab';
  return 'queue';
 }
 if(h===''||h==='overview')return 'overview';
 if(h==='orchestration'||h==='queue')return 'queue';
 if(['accounts','live','tests','release','colab','repo','history','settings','manual-colab','checks'].includes(h))return h;
 return 'overview';
}

function navigate(){
 const key=resolveRoute();
 currentView=key==='queue'?'orchestration':key;
 if(!hasBrowserDom){
  for(const [k,id] of Object.entries({checks:'checks',colab:'cloudPilot',queue:'sched'}))by(id).hidden=k!==key;
  for(const a of document.querySelectorAll('nav a')){
   if(a.hash==='#'+key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  }
  if(key==='queue')window.dispatchEvent(new Event('studio-queue-view'));
  return;
 }
 const showSet=new Set();
 if(key==='queue')showSet.add('sched');
 else if(key==='manual-colab')showSet.add('cloudPilot');
 else if(key==='colab'){showSet.add('colab');showSet.add('cloudPilot');}
 else showSet.add(key);

 for(const id of ALL_VIEWS){
  const node=by(id);
  if(node)node.hidden=!showSet.has(id);
 }
 const navKey=key==='orchestration'?'queue':key;
 for(const a of document.querySelectorAll('nav a')){
  if(a.hash==='#'+navKey)a.setAttribute('aria-current','page');
  else a.removeAttribute('aria-current');
 }
 if(key==='queue')window.dispatchEvent(new Event('studio-queue-view'));
 premiumRoute(key);
 refreshActiveView();
}

function drawPlan(){
 const a=state.overview?.automation||{},gpu=by('cloudGpu').value;
 const high=a.compute==='high'||(a.compute==='auto'&&by('ovProfile').value!=='quick');
 const rate=Number(gpu?by('cloudPrice').value:a.rate);
 const minutes=a.maxMinutes||60;
 by('cloudMode').textContent=gpu?'Colab GPU · '+gpu:'Colab CPU · '+(high?'High RAM':'Standard RAM');
 by('cloudReserve').textContent=rate>0?'Reserve '+(Math.ceil(rate*minutes/60*1.2*1e6)/1e6)+' units · '+minutes+' min + 20%':'Set the hourly rate';
 by('cloudPolicy').textContent='Up to '+(by('ovProfile').value==='quick'?1:Math.min(a.autoWorkers?4:a.workerLimit||2,high||gpu?4:2))+' workers · '+(a.reuse===false?'Reuse off':'Full pass reuse for 6h');
}
function renderOverview(data){
 state.overview=data;
 if(hasBrowserDom)premiumOverview(data);
 drawPlan();
 const a=data.automation||{},auth=data.auth||{},hook=data.hook||{},repo=data.repo||{},budget=data.budget||{},latest=data.latest||null,active=data.activeJob||null;
 const isRunning=Boolean(a.active||active?.state==='RUNNING');
 const liveTarget=active||latest;

 by('mastLiveBadge').hidden=!isRunning;
 by('navLiveBadge').hidden=!isRunning;
 if(isRunning){
  by('mastLiveText').textContent=active?.phase||'Verification running';
 }
 by('ovOpenLiveBtn').hidden=!liveTarget;

 by('autoTitle').textContent=data.health?.level==='warn'?data.health.label:isRunning?'Verification in progress':a.pending?'Check runtime cleanup':a.enabled?'Cloud verification ready':'Setup required';
 by('autoMode').textContent='Report only · push locked OFF';
 by('ovProfileChip').textContent='Profile: '+(a.profile||'full');
 by('autoAccount').textContent=auth.status==='connected'?'Connected · '+(auth.tier||'Colab CPU')+(auth.checkedAt?' ('+new Date(auth.checkedAt).toLocaleDateString()+')':''):auth.status==='expired'?'Authorization expired':auth.status==='missing'?'Setup required':(auth.message||'Unavailable');
 by('autoBudget').textContent=budget.dailyLimit?Number(budget.dailyReserved||0).toFixed(3)+' / '+budget.dailyLimit+' UTC':'No allowance set';
 by('autoSha').textContent=latest?.sha?latest.sha.slice(0,12):(repo.sha?repo.sha.slice(0,12):'No runs');
 by('autoResult').textContent=active?.state==='RUNNING'?'RUNNING ('+(active.phase||'starting')+')':(latest?.state||'No runs');
 by('autoResult').className=latest?.state==='PASS'?'pass':'';
 by('autoHelp').textContent=!a.enabled?'Run "node autopilot/cli.mjs setup" in PowerShell to authorize Google Colab and link RepX-AI.':
  isRunning?(active?.phase||'Running verification stages on Colab CPU…'):
  a.pending?'Inspect stranded runtime '+a.pending.runtime+' in Google Colab before resetting.':
  latest?(latest.status||latest.state)+' · '+(latest.delivery||'report only'):'Review local checks in Command centre before using cloud verification.';
 by('autoDetails').hidden=!latest;
 by('autoReport').textContent=latest?JSON.stringify(latest,null,2):'';

 // Alert banner on overview
 const ovAlert=by('ovAlert');
 if(data.health?.level==='warn'){
  ovAlert.hidden=false;
  by('ovAlertTitle').textContent=data.health.label;
  by('ovAlertDetail').textContent=data.health.message;
  by('ovAlertLink').href='#live';
 }else if(a.pending&&!isRunning){
  ovAlert.hidden=false;
  by('ovAlertTitle').textContent='Runtime cleanup inspection required';
  by('ovAlertDetail').textContent='Pending runtime '+a.pending.runtime+' recorded at '+fmtDate(a.pending.at)+'. Inspect Colab before clearing.';
  by('ovAlertLink').href='#colab';
 }else if(!a.enabled){
  ovAlert.hidden=false;
  by('ovAlertTitle').textContent='Setup required before cloud checks';
  by('ovAlertDetail').textContent='Connect Google Desktop OAuth and trusted RepX-AI repo via node autopilot/cli.mjs setup.';
  by('ovAlertLink').href='#settings';
 }else if(repo.ok===false||repo.clean===false){
  ovAlert.hidden=false;
  by('ovAlertTitle').textContent=repo.ok===false?'Repository check blocked':'Working tree has uncommitted changes';
  by('ovAlertDetail').textContent=repo.error||'Commit or stash '+repo.changedCount+' changed and '+repo.untrackedCount+' untracked file(s) before running cloud verification.';
  by('ovAlertLink').href='#repo';
 }else{
  ovAlert.hidden=true;
 }

 // Target worktree selector
 const wtSelect=by('ovWorktree');
 const prevWt=wtSelect.value;
 wtSelect.replaceChildren();
 const primaryOpt=el('option',null,'Primary: '+(repo.path||'RepX-AI'));
 primaryOpt.value='';
 wtSelect.append(primaryOpt);
 for(const wt of (data.worktrees||[])){
  if(!wt.trusted||wt.isMain)continue;
  const opt=el('option',null,(wt.branch||'worktree')+' — '+wt.path);
  opt.value=wt.path;
  wtSelect.append(opt);
 }
 if([...wtSelect.options].some(o=>o.value===prevWt))wtSelect.value=prevWt;
 if(a.profile&&!by('ovProfile').dataset.userEdited){
  by('ovProfile').value=a.profile;drawPlan();
 }
 by('ovCheckBtn').disabled=isRunning||!a.enabled||Boolean(a.pending||data.health?.reserved||data.health?.locked);

 // 4 KPI cards
 by('ovAuthBadge').textContent=(auth.status||'unknown').toUpperCase();
 by('ovAuthBadge').className=badgeClass(auth.status);
 by('ovAuthVal').textContent=auth.tier||(auth.status==='connected'?'Connected':'Not connected');
 by('ovAuthDetail').textContent=auth.message||(auth.shapes?.length?'Shapes: '+auth.shapes.join(', '):'Click Test Colab to verify live connectivity.');

 by('ovHookBadge').textContent=(hook.status||'unknown').toUpperCase();
 by('ovHookBadge').className=badgeClass(hook.status==='installed'?'INSTALLED':'WARN');
 by('ovHookVal').textContent=hook.status==='installed'?'Idle journal':hook.status==='mismatched'?'Outdated hook':hook.status==='not_installed'?'Manual':'Review hook';
 by('ovHookDetail').textContent=hook.detail||(hook.path||'~/.gemini/config/hooks.json');

 by('ovTreeBadge').textContent=repo.ok?(repo.clean?'CLEAN':'DIRTY'):'BLOCKED';
 by('ovTreeBadge').className=badgeClass(repo.ok?(repo.clean?'CLEAN':'DIRTY'):'BLOCKED');
 by('ovBranch').textContent=repo.branch||'—';
 by('ovSha').textContent=repo.sha?repo.sha.slice(0,12):'—';
 by('ovTreeState').textContent=repo.ok?(repo.clean?'Clean committed tree ready':repo.changedCount+' changed · '+repo.untrackedCount+' untracked'):(repo.error||'Repository unavailable');

 const verdict=latest?.state||'NONE';
 by('ovVerdictBadge').textContent=verdict;
 by('ovVerdictBadge').className=badgeClass(verdict==='NONE'?'WARN':verdict);
 by('ovTestsSummary').textContent=latest?.tests?latest.tests.passed+'/'+latest.tests.total+' passed':(latest?latest.state:'No runs yet');
 by('ovRunMeta').textContent=latest?fmtDuration(latest.durationSeconds)+' · '+fmtDate(latest.finished||latest.started):'Run Check Now to execute the 13-stage cloud suite.';

 // Host & Queue
 const q=data.localQueue;
 const r=q?.resource;
 if(q?.available&&r){
  by('ovCpuVal').textContent=Number.isFinite(r.cpu)?Math.round(r.cpu)+'%':'—';
  if(Number.isFinite(r.cpu))by('ovCpuBar').value=Math.min(100,Math.max(0,r.cpu));
  by('ovRamVal').textContent=Number.isFinite(r.used)?Math.round(r.used)+'%':'—';
  if(Number.isFinite(r.used))by('ovRamBar').value=Math.min(100,Math.max(0,r.used));
  by('ovQueueCapacity').textContent=r.workers?r.workers+' worker'+(r.workers===1?'':'s')+' · '+(r.reason||'Available'):(r.reason||'Deferred');
  by('ovQueueSummary').textContent=(q.active||0)+' active / '+(q.waiting||0)+' waiting';
 }else{
  by('ovCpuVal').textContent='—';
  by('ovRamVal').textContent='—';
  by('ovQueueCapacity').textContent='Unavailable';
  by('ovQueueSummary').textContent=q?.error||'Local queue unavailable';
 }

 const jobsBox=by('ovJobsList');
 jobsBox.replaceChildren();
 if(active){
  const card=el('div','rowCard');
  const hd=el('div','rowHead');
  hd.append(el('span','rowTitle','Cloud: '+(active.branch||'repo')+' · '+(active.sha||'').slice(0,10)),el('span',badgeClass('RUNNING'),active.phase||'RUNNING'));
  card.append(hd,el('span','small','Stage '+(active.currentStage||0)+'/'+(active.totalStages||13)+' · Started '+fmtDate(active.started)));
  jobsBox.append(card);
 }
 const queuedJobs=(q?.jobs||[]).filter(j=>j.state==='running'||j.state==='waiting');
 for(const j of queuedJobs){
  const card=el('div','rowCard');
  const hd=el('div','rowHead');
  hd.append(el('span','rowTitle','Local #'+j.id+' '+j.mode+' / '+j.revision),el('span',badgeClass(j.state),j.state));
  card.append(hd,el('span','small','Created '+fmtDate(new Date(j.created).toISOString())));
  jobsBox.append(card);
 }
 if(!jobsBox.children.length){
  jobsBox.append(el('p','emptyNote','No active cloud runs or waiting local queue jobs.'));
 }

 // Cloud Runtime & Budget
 const activeRts=budget.activeRuntimes||[];
 by('ovCloudRuntime').textContent=activeRts.length?activeRts.join(', '):(a.pending?a.pending.runtime+' (pending)':'No active Studio runtime');
 by('ovCloudShape').textContent=a.shape||'SHAPE_HIGHMEM';

 const dLimit=Number(budget.dailyLimit||0),dSpent=Number(budget.dailyReserved||0);
 by('ovDailyText').textContent=dLimit>0?dSpent.toFixed(3)+' / '+dLimit+' units ('+(budget.dailyCount||0)+'/'+(budget.dailyMaxCount||10)+' runs)':'Not configured';
 by('ovDailyBar').max=dLimit>0?dLimit:1;
 by('ovDailyBar').value=dLimit>0?Math.min(dLimit,Math.max(0,dSpent)):0;

 const uTotal=Number(budget.configuredUnits||0),uAlloc=Number(budget.allocatedUnits||0);
 by('ovAllocText').textContent=uTotal>0?uAlloc.toFixed(3)+' / '+uTotal+' units remaining '+Math.max(0,uTotal-uAlloc).toFixed(3):'Not configured';
 by('ovAllocBar').max=uTotal>0?uTotal:1;
 by('ovAllocBar').value=uTotal>0?Math.min(uTotal,Math.max(0,uAlloc)):0;

 const bLife=by('ovBudgetLifecycle');
 if(bLife){
  const confirmed=budget.providerBillingAvailable&&budget.confirmedProviderConsumption?JSON.stringify(budget.confirmedProviderConsumption):'Unavailable from provider';
  const unconf=budget.unconfirmedSettlement||{totalUnits:0,count:0};
  const ent=budget.providerEntitlement;
  const entText=ent?`${ent.tier||'Unknown tier'} (${(ent.shapes||[]).join(', ')||'no shapes'})`:'Not checked';
  const parts=[
   `Confirmed provider consumption: ${confirmed}`,
   `Active reservation: ${budget.activeReservation?Number(budget.activeReservation.estimatedUnits||0).toFixed(3)+' units':'None'}`,
   `Unconfirmed settlement: ${unconf.count>0?unconf.count+' ('+Number(unconf.totalUnits||0).toFixed(3)+' units)':'None'}`,
   `Provider entitlement: ${entText}`
  ];
  bLife.textContent=parts.join(' · ');
  if(budget.lifecycleState==='RECOVERY_REQUIRED'){
   bLife.textContent='RECOVERY_REQUIRED / TERMINATION_UNCONFIRMED — '+bLife.textContent;
   bLife.style.color='var(--red, #ff8b8b)';
  }else{
   bLife.style.color='';
  }
 }
}

function updateLiveTimer(){
 const job=state.live?.job;
 const elp=by('lvElapsed');
 if(!elp)return;
 if(!job?.started){elp.textContent='00:00';return}
 if(job.state==='RUNNING'&&!job.finished){
  const ms=Math.max(0,Date.now()-Date.parse(job.started));
  elp.textContent=fmtElapsedMs(ms);
 }else if(Number.isFinite(job.elapsedMs)){
  elp.textContent=fmtElapsedMs(job.elapsedMs);
 }else if(job.finished){
  elp.textContent=fmtElapsedMs(Math.max(0,Date.parse(job.finished)-Date.parse(job.started)));
 }
}

function renderLive(data){
 state.live=data;
 if(hasBrowserDom)renderSignals(data);
 const job=data?.job||null;
 const isRunning=Boolean(data?.active&&job?.state==='RUNNING');
 by('mastLiveBadge').hidden=!isRunning;
 by('navLiveBadge').hidden=!isRunning;

 if(!job){
  by('lvTitle').textContent='No verification run recorded yet';
  by('lvStateBadge').textContent='IDLE';
  by('lvStateBadge').className='badge';
  by('lvJobId').textContent='—';
  by('lvStartBtn').disabled=false;
  by('lvCancelBtn').disabled=true;
  by('lvCancelConfirmWrap').hidden=true;
  by('lvStageLabel').textContent='Waiting for verification run';
  by('lvPctLabel').textContent='0%';
  by('lvProgressBar').value=0;
  by('lvShape').textContent='—';
  by('lvProfile').textContent='—';
  by('lvRuntimeId').textContent='—';
  by('lvCommit').textContent='—';
  by('lvRepo').textContent='—';
  by('lvWorkers').textContent='—';
  by('lvStageSummary').textContent='0 / 13 stages';
  by('lvStageList').replaceChildren(el('p','emptyNote','No stages recorded yet. Click Start Check Now to begin a cloud verification run.'));
  by('lvLogOutput').textContent='No live logs captured yet.';
  updateLiveTimer();
  return;
 }

 by('lvTitle').textContent=isRunning?(job.phase||'Running verification…'):'Run '+job.state+(job.status?' · '+job.status:'');
 by('lvStateBadge').textContent=job.state||'UNKNOWN';
 by('lvStateBadge').className=badgeClass(job.state);
 if(isRunning&&data.health?.level==='warn'){
  by('lvStateBadge').textContent='CHECK SIGNAL';
  by('lvStateBadge').className=badgeClass('WARN');
 }
 by('lvJobId').textContent=job.id?job.id.slice(0,8):'—';
 by('lvStartBtn').disabled=isRunning||!!data.health?.pending||!!data.health?.reserved||!!data.health?.locked;
 by('lvCancelBtn').disabled=!(data.cancellable&&isRunning);
 if(!isRunning)by('lvCancelConfirmWrap').hidden=true;

 const stages=Array.isArray(job.stages)&&job.stages.length?job.stages:STAGE_NAMES.map((name,i)=>({index:i+1,name,status:'pending'}));
 const doneCount=stages.filter(s=>['passed','failed','blocked','not_applicable','skipped','cancelled','timeout'].includes(String(s.status).toLowerCase())).length;
 const curIdx=Number(job.currentStage||doneCount||0);
 const pct=Math.min(100,Math.round((doneCount/13)*100));
 by('lvStageLabel').textContent=isRunning?'Stage '+curIdx+' of 13 · '+(job.phase||'Running'):'Completed '+doneCount+' of 13 stages';
 by('lvPctLabel').textContent=pct+'%';
 by('lvProgressBar').max=13;
 by('lvProgressBar').value=doneCount;
 by('lvStageSummary').textContent=doneCount+' / 13 completed';

 by('lvShape').textContent=[job.shape,job.hardware?.accelerator||job.plan?.accelerator].filter(Boolean).join(' · ')||'—';
 by('lvProfile').textContent=job.profile||'full';
 by('lvRuntimeId').textContent=job.runtimeId||'—';
 by('lvCommit').textContent=(job.branch||'—')+' @ '+(job.sha?job.sha.slice(0,12):'—');
 by('lvRepo').textContent=job.repo||'—';
 by('lvWorkers').textContent=(job.workers??'—')+' workers · continueOnTestFailure='+(job.continueOnTestFailure!==false?'on':'off');

 const list=by('lvStageList');
 list.replaceChildren();
 for(let i=0;i<13;i++){
  const s=stages[i]||{index:i+1,name:STAGE_NAMES[i],status:'pending'};
  const st=isRunning&&i+1===data.telemetry?.stage&&s.status==='pending'?'running':String(s.status||'pending').toLowerCase();
  const row=el('div','stageRow'+(st==='running'?' isRunning':''));
  const num=el('span','stageNum mono',String(s.index||i+1).padStart(2,'0'));
  const body=el('div','stageBody');
  body.append(el('div','stageName',s.name||STAGE_NAMES[i]));
  if(s.reason)body.append(el('div','stageReason',s.reason));
  const meta=el('div','stageMeta');
  if(Number.isFinite(s.durationSeconds))meta.append(el('span','small mono',fmtDuration(s.durationSeconds)));
  if(Number.isInteger(s.exitCode))meta.append(el('span','small mono','exit '+s.exitCode));
  meta.append(el('span',badgeClass(st),st.toUpperCase()));
  row.append(num,body,meta);
  list.append(row);
 }

 const filter=by('lvLogFilter').value.trim().toLowerCase();
 const rawLog=job.logs||'';
 const lines=rawLog?rawLog.split(/\r?\n/):[];
 const shown=filter?lines.filter(l=>l.toLowerCase().includes(filter)):lines;
 const pre=by('lvLogOutput');
 pre.textContent=shown.length?shown.join('\n'):(rawLog?'No log lines match your filter.':'No live logs captured for this run.');
 if(by('lvAutoScroll').checked){
  pre.scrollTop=pre.scrollHeight;
 }
 updateLiveTimer();
}

async function loadTestRun(jobId){
 state.selectedJobId=jobId;state.selectedJobReport=null;by('tsCopyDiagBtn').disabled=true;
 if(!jobId){
  state.selectedJobReport=null;
  renderTestsView();
  return;
 }
 try{
  const res=await get('/api/autopilot/job/'+encodeURIComponent(jobId));
  if(state.selectedJobId!==jobId)return;
  state.selectedJobReport=res.report;
  renderTestsView();
 }catch(e){
  by('tsCopyStatus').textContent=e.message;
 }
}

function buildRegressionEntries(current,runs){
 const box=by('tsRegressionList');
 box.replaceChildren();
 const others=(runs||[]).filter(r=>r.id!==current?.id&&r.tests);
 if(!current||!others.length){
  box.append(el('p','emptyNote','At least 2 verification runs with test results are required to detect regressions.'));
  return;
 }
 const prior=others[0];
 const curFails=new Set((current.failedAssertions||current.failures||[]).map(f=>(f.file||'')+'::'+(f.test||'')));
 const prevFails=new Set((prior.failuresSummary||[]).map(f=>(f.file||'')+'::'+(f.test||'')));
 const newRegs=[...curFails].filter(k=>k!=='::'&&!prevFails.has(k));
 const persistent=[...curFails].filter(k=>k!=='::'&&prevFails.has(k));
 const resolved=[...prevFails].filter(k=>k!=='::'&&!curFails.has(k));

 const summary=el('div','rowCard');
 summary.append(
  el('strong',null,'Compared against prior run '+(prior.sha||'').slice(0,10)+' ('+prior.state+')'),
  el('span','small','New regressions: '+newRegs.length+' · Persistent failures: '+persistent.length+' · Resolved since prior: '+resolved.length)
 );
 box.append(summary);
 for(const item of newRegs.slice(0,8)){
  const r=el('div','rowCard');
  const hd=el('div','rowHead');
  hd.append(el('span','rowTitle mono',item),el('span','badge badgeFail','NEW REGRESSION'));
  r.append(hd);box.append(r);
 }
 for(const item of persistent.slice(0,8)){
  const r=el('div','rowCard');
  const hd=el('div','rowHead');
  hd.append(el('span','rowTitle mono',item),el('span','badge badgeWarn','PERSISTENT'));
  r.append(hd);box.append(r);
 }
 for(const item of resolved.slice(0,8)){
  const r=el('div','rowCard');
  const hd=el('div','rowHead');
  hd.append(el('span','rowTitle mono',item),el('span','badge badgePass','RESOLVED'));
  r.append(hd);box.append(r);
 }
}

function renderTestsView(){
 const runs=state.history?.runs||[];
 const sel=by('tsRunSelect');
 const currentVal=state.selectedJobId||sel.value;
 sel.replaceChildren();
 if(!runs.length){
  const opt=el('option',null,'No verification runs recorded');
  opt.value='';sel.append(opt);
 }else{
  for(const r of runs){
   const opt=el('option',null,fmtDate(r.finished||r.started)+' · '+r.state+' · '+(r.sha||'').slice(0,10));
   opt.value=r.id;
   sel.append(opt);
  }
  if(currentVal&&runs.some(r=>r.id===currentVal))sel.value=currentVal;
  else sel.value=runs[0].id;
 }
 const rpt=state.selectedJobReport;
 by('tsCopyDiagBtn').disabled=!rpt;
 if(!rpt){
  by('tsVerdictBadge').textContent='NONE';
  by('tsVerdictBadge').className='badge';
  by('tsCommitMeta').textContent='—';
  by('tsPassed').textContent='—';
  by('tsFailed').textContent='—';
  by('tsSkipped').textContent='—';
  by('tsTodo').textContent='—';
  by('tsTotalMeta').textContent='Select or run a verification job to inspect test assertions.';
  by('tsStageNotes').textContent='';
  by('tsWarningBanner').hidden=true;
  by('tsResultsList').replaceChildren(el('p','emptyNote','No test diagnostics recorded yet.'));
  by('tsSkippedList').replaceChildren(el('p','emptyNote','No skipped tests recorded.'));
  by('tsSourceFiles').replaceChildren(el('span','small','No source files recorded.'));
  buildRegressionEntries(null,runs);
  return;
 }

 by('tsVerdictBadge').textContent=rpt.state||'UNKNOWN';
 by('tsVerdictBadge').className=badgeClass(rpt.state);
 by('tsCommitMeta').textContent=(rpt.branch||'—')+' @ '+(rpt.sha?rpt.sha.slice(0,12):'—');

 const t=rpt.tests;
 by('tsPassed').textContent=t?String(t.passed):'—';
 by('tsFailed').textContent=t?String(t.failed):'—';
 by('tsSkipped').textContent=t?String(t.skipped):'—';
 by('tsTodo').textContent=t?String(t.todo):'—';
 by('tsTotalMeta').textContent=t?'Total '+t.total+' tests · Runner success: '+(t.success?'true':'false'):'Vitest counts were not produced (check earlier stages below).';

 const failedStages=(rpt.stages||[]).filter(s=>['failed','blocked','timeout','cancelled'].includes(String(s.status).toLowerCase()));
 by('tsStageNotes').textContent=failedStages.length?'Non-passing stages: '+failedStages.map(s=>s.name+' ('+s.status+')').join(', '):'';

 const warn=by('tsWarningBanner');
 if((t?.skipped>0)||(t?.todo>0)||failedStages.some(s=>s.name==='browser'||s.name==='responsive')){
  warn.hidden=false;
  by('tsWarningTitle').textContent='Incomplete or non-passing verification gates';
  by('tsWarningDetail').textContent='Skipped tests ('+(t?.skipped||0)+'), todo tests ('+(t?.todo||0)+'), or failed/blocked stages prevent PASS.';
 }else{
  warn.hidden=true;
 }

 // Collect items
 const search=by('tsSearch').value.trim().toLowerCase();
 const statusFilter=by('tsStatusFilter').value;
 const groupBy=by('tsGroupBy').value;

 const items=[];
 if(rpt.errorCode||rpt.state==='BLOCKED'){
  items.push({status:'failed',category:'setup',file:'Studio',test:rpt.errorCode||'Run blocked',
   message:[rpt.status,rpt.remediation].filter(Boolean).join(' ')});
 }
 for(const f of (rpt.failedAssertions||rpt.failures||[])){
  items.push({
   status:'failed',
   category:f.stage||'test',
   file:f.file||'unknown',
   test:f.test||f.title||'Failed assertion',
   message:f.message||f.stack||'',
   expected:f.expected,
   actual:f.actual
  });
 }
 for(const sk of (rpt.skippedTests||[])){
  const file=typeof sk==='string'?sk:(sk.file||'unknown');
  const test=typeof sk==='string'?sk:(sk.test||sk.title||'Skipped test');
  const reason=typeof sk==='string'?'Skipped':(sk.reason||'Skipped');
  items.push({status:'skipped',category:'test',file,test,message:reason});
 }
 for(const s of (rpt.stages||[])){
  if(['passed','failed','blocked','timeout','cancelled'].includes(s.status)){
   items.push({status:s.status==='passed'?'passed':'failed',category:s.name,file:'stage:'+s.name,test:'Stage '+s.name,message:s.reason||('Status: '+s.status)});
  }
 }

 const filtered=items.filter(it=>{
  if(statusFilter!=='all'&&it.status!==statusFilter)return false;
  if(statusFilter==='all'&&it.status==='passed'&&items.some(x=>x.status!=='passed'))return false;
  if(!search)return true;
  return (it.file+' '+it.test+' '+it.message+' '+it.category).toLowerCase().includes(search);
 });
 by('tsMatchCount').textContent=filtered.length+' item'+(filtered.length===1?'':'s');

 const box=by('tsResultsList');
 box.replaceChildren();
 if(!filtered.length){
  box.append(el('p','emptyNote',items.length?'No items match the current search/filter.':'No failed assertions or stage blockers in this run.'));
 }else if(groupBy==='flat'){
  for(const it of filtered)box.append(renderAssertionCard(it));
 }else{
  const groups=new Map();
  for(const it of filtered){
   const k=groupBy==='category'?it.category:it.file;
   if(!groups.has(k))groups.set(k,[]);
   groups.get(k).push(it);
  }
  for(const [grp,list] of groups){
   const det=document.createElement('details');
   det.className='groupBox';det.open=true;
   const sum=document.createElement('summary');
   sum.append(el('span','mono',grp),el('span','badge',list.length+' item'+(list.length===1?'':'s')));
   det.append(sum);
   const inner=el('div','stackList');
   for(const it of list)inner.append(renderAssertionCard(it));
   det.append(inner);
   box.append(det);
  }
 }

 const skipBox=by('tsSkippedList');
 skipBox.replaceChildren();
 const skips=rpt.skippedTests||[];
 if(!skips.length){
  skipBox.append(el('p','emptyNote',t?.skipped?'Runner reported '+t.skipped+' skipped test(s); inspect stage output for details.':'Zero skipped tests recorded.'));
 }else{
  for(const sk of skips){
   const card=el('div','rowCard');
   const label=typeof sk==='string'?sk:(sk.file?sk.file+' — '+sk.test:sk.test||JSON.stringify(sk));
   card.append(el('strong','mono',label),el('span','small',typeof sk==='object'&&sk.reason?sk.reason:'Skipped test blocks PASS'));
   skipBox.append(card);
  }
 }

 const filesBox=by('tsSourceFiles');
 filesBox.replaceChildren();
 const files=rpt.relevantFiles||[];
 if(!files.length){
  filesBox.append(el('span','small','No specific source files flagged.'));
 }else{
  for(const f of files)filesBox.append(el('span','chip mono',f));
 }

 buildRegressionEntries(rpt,runs);
}

function renderAssertionCard(it){
 const card=el('div','rowCard');
 const hd=el('div','rowHead');
 hd.append(el('span','rowTitle',it.test),el('span',badgeClass(it.status),it.status.toUpperCase()));
 card.append(hd,el('span','small mono',it.file));
 if(it.expected!==undefined||it.actual!==undefined){
  card.append(el('span','small mono','Expected: '+String(it.expected)+' | Actual: '+String(it.actual)));
 }
 if(it.message){
  card.append(el('pre','traceBox',it.message));
 }
 return card;
}

function renderColab(data){
 state.colab=data;
 const conn=data.connection||{},budget=data.budget||{};
 by('cbHealthBadge').textContent=(conn.status||'unknown').toUpperCase();
 by('cbHealthBadge').className=badgeClass(conn.status);
 by('cbLastChecked').textContent=conn.checkedAt?'Last checked '+fmtDate(conn.checkedAt):'Never checked live';

 const alert=by('cbAlert');
 if(data.liveError||conn.error||(budget.failedCleanups?.length)||data.pending){
  alert.hidden=false;
  by('cbAlertTitle').textContent=data.pending?'Stranded runtime warning':budget.failedCleanups?.length?'Failed runtime cleanup recorded':'Colab connectivity notice';
  by('cbAlertDetail').textContent=data.liveError||conn.error||(data.pending?'Pending runtime '+data.pending.runtime+' requires inspection.':'Failed cleanups: '+budget.failedCleanups.map(c=>c.runtimeId||c).join(', '));
 }else{
  alert.hidden=true;
 }

 by('cbTier').textContent=conn.tier||(conn.status==='connected'?'Standard / Eligible':'Unknown');
 by('cbShapes').textContent=(conn.shapes&&conn.shapes.length)?conn.shapes.join(', '):'None verified';
 const uTotal=Number(budget.configuredUnits||0),uAlloc=Number(budget.allocatedUnits||0);
 by('cbConfigUnits').textContent=uTotal>0?Math.max(0,uTotal-uAlloc).toFixed(3)+' / '+uTotal+' remaining':'Not set';
 by('cbDailyUsed').textContent=budget.dailyLimit?Number(budget.dailyReserved||0).toFixed(3)+' / '+budget.dailyLimit+' UTC':'Not set';

 const activeRes=budget.activeReservation;
 by('cbActiveRes').textContent=activeRes?(activeRes.estimatedUnits??activeRes.amount??'—')+' units ('+fmtDate(activeRes.startedAt||activeRes.at)+')':'None';
 const shutdown=budget.lastConfirmedShutdown;
 by('cbLastShutdown').textContent=shutdown?(shutdown.runtimeId||shutdown.runtime||'runtime')+' at '+fmtDate(shutdown.confirmedAt||shutdown.at):'None recorded';
 by('cbUsageBasis').textContent=budget.usageBasis||'estimated_from_duration';
 by('cbFailedCleanups').textContent=budget.failedCleanups?.length?budget.failedCleanups.map(f=>f.runtimeId||JSON.stringify(f)).join(', '):'None';

 const list=by('cbRuntimeList');
 list.replaceChildren();
 const rts=data.runtimes||[];
 if(!rts.length){
  list.append(el('p','emptyNote',data.live?'No active Colab runtimes found on this Google account.':'Click Refresh Live Inventory to query active Colab runtimes.'));
 }else{
  for(const rt of rts){
   const card=el('div','rowCard');
   const hd=el('div','rowHead');
   const title=el('span','rowTitle mono',rt.id);
   const badge=el('span',badgeClass(rt.studioOwned?'RUN':'WARN'),rt.studioOwned?'STUDIO-MANAGED':'PROTECTED USER RUNTIME');
   hd.append(title,badge);
   card.append(hd,el('span','small',[rt.variant,rt.shape,rt.accelerator,rt.state].filter(Boolean).join(' · ')));
   if(rt.studioOwned){
    const btn=el('button','btn btnSm btnDanger','Terminate Studio Runtime');
    btn.type='button';
    btn.onclick=()=>openTerminateConfirm(rt.id);
    card.append(btn);
   }else{
    card.append(el('span','small','Pre-existing user runtime: Studio will never modify or terminate this runtime.'));
   }
   list.append(card);
  }
 }
}

function openTerminateConfirm(runtimeId){
 state.pendingTermRuntime=runtimeId;
 by('cbTermPrompt').textContent='Confirm termination of '+runtimeId;
 by('cbTermInput').value='';
 by('cbTermConfirmWrap').hidden=false;
 by('cbTermInput').focus();
}

function renderRepo(data){
 state.repo=data;
 const p=data.primary||{};
 by('rpPath').textContent=p.path||'—';
 by('rpRemote').textContent=p.remote||'muhammadmobeenuk/RepX-AI';
 by('rpCheckPrimaryBtn').disabled=!p.ok||!p.clean;

 by('rpCleanBadge').textContent=!p.ok?'BLOCKED':p.clean?'CLEAN':'DIRTY';
 by('rpCleanBadge').className=!p.ok?'cRed':p.clean?'cGreen':'cAmber';
 const changed=p.changedFiles||[],untracked=p.untrackedFiles||[];
 by('rpChangeCounts').textContent=p.ok?(changed.length+' modified · '+untracked.length+' untracked'):(p.error||'Repository invalid');
 by('rpBranch').textContent=p.branch||'—';
 by('rpHeadSha').textContent=p.sha?p.sha.slice(0,12):'—';
 by('rpArchiveSize').textContent=Number.isFinite(p.archiveEstimateBytes)?fmtBytes(p.archiveEstimateBytes):'—';

 const sec=p.secretScreening||{};
 by('rpSecretStatus').textContent=sec.passed===true?'PASSED':sec.passed===false?'BLOCKED':'UNKNOWN';
 by('rpSecretStatus').className=sec.passed===true?'cGreen':sec.passed===false?'cRed':'cAmber';
 by('rpSecretDetail').textContent=sec.summary||(sec.passed?'No sensitive files or unsafe links':'Inspect findings below');

 const dirtyBox=by('rpDirtyFilesList');
 dirtyBox.replaceChildren();
 if(!p.ok){
  dirtyBox.append(el('p','emptyNote',p.error||'Repository path unavailable.'));
 }else if(!changed.length&&!untracked.length){
  dirtyBox.append(el('p','emptyNote','Working tree is clean. All committed files are eligible for cloud verification.'));
 }else{
  for(const c of changed){
   const r=el('div','rowCard');
   const hd=el('div','rowHead');
   hd.append(el('span','rowTitle mono',c.path||c),el('span','badge badgeWarn',c.code||'MODIFIED'));
   r.append(hd);dirtyBox.append(r);
  }
  for(const u of untracked){
   const r=el('div','rowCard');
   const hd=el('div','rowHead');
   hd.append(el('span','rowTitle mono',u),el('span','badge badgeWarn','UNTRACKED'));
   r.append(hd);dirtyBox.append(r);
  }
 }

 const secBox=by('rpSecretFindings');
 secBox.replaceChildren();
 const findings=sec.findings||[];
 if(!findings.length){
  secBox.append(el('p','emptyNote',sec.passed?'Tracked tree passed sensitive-file, symlink, and submodule screening.':'No screening details returned.'));
 }else{
  for(const f of findings){
   const r=el('div','rowCard');
   r.append(el('strong','mono',f.path||String(f)),el('span','small cRed',f.reason||'Blocked file'));
   secBox.append(r);
  }
 }

 renderRepoWorktrees();
}

function renderRepoWorktrees(){
 const wtBox=by('rpWorktreeList');
 wtBox.replaceChildren();
 const allWts=state.repo?.worktrees||[];
 const search=(by('rpWtSearch')?.value||'').trim().toLowerCase();
 const filter=by('rpWtFilter')?.value||'all';
 const sortBy=by('rpWtSort')?.value||'trusted';

 let list=allWts.filter(wt=>{
  if(filter==='trusted'&&!wt.trusted&&!wt.isMain)return false;
  if(filter==='untrusted'&&(wt.trusted||wt.isMain))return false;
  if(!search)return true;
  return ((wt.path||'')+' '+(wt.branch||'')+' '+(wt.sha||'')).toLowerCase().includes(search);
 });

 list=[...list].sort((a,b)=>{
  if(sortBy==='trusted'){
   const ra=a.isMain?0:a.trusted?1:2,rb=b.isMain?0:b.trusted?1:2;
   if(ra!==rb)return ra-rb;
  }
  return String(a.path||'').localeCompare(String(b.path||''));
 });

 if(by('rpWtCount'))by('rpWtCount').textContent=list.length+' of '+allWts.length+' worktrees';
 if(!list.length){
  wtBox.append(el('p','emptyNote',allWts.length?'No worktrees match current search or filter.':'No additional git worktrees discovered.'));
  return;
 }
 for(const wt of list){
  const r=el('div','rowCard');
  const hd=el('div','rowHead');
  hd.append(
   el('span','rowTitle mono',wt.path),
   el('span',badgeClass(wt.verified?'VERIFIED':'WARN'),wt.isMain?'PRIMARY':(wt.trusted?(wt.verified?'TRUSTED':'INVALID'):'UNTRUSTED'))
  );
  r.append(hd,el('span','small mono',(wt.branch||'detached')+' @ '+(wt.sha?wt.sha.slice(0,12):'—')+' · '+(wt.clean===true?'clean':wt.clean===false?'dirty':'untrusted (not screened)')));
  if(wt.error)r.append(el('span','small cRed',wt.error));
  const acts=el('div','btnGroup');
  if(!wt.isMain&&wt.trusted){
   const chkBtn=el('button','btn btnSm btnPrimary','Run Check');
   chkBtn.type='button';chkBtn.disabled=!wt.clean;
   chkBtn.onclick=()=>triggerCheck({worktree:wt.path},chkBtn,by('rpActionMsg'));
   const rmBtn=el('button','btn btnSm btnDanger','Remove');
   rmBtn.type='button';
   rmBtn.onclick=()=>manageWorktree('remove',wt.path,rmBtn);
   acts.append(chkBtn,rmBtn);
  }else if(!wt.isMain){
   const addBtn=el('button','btn btnSm','Trust Worktree');
   addBtn.type='button';
   addBtn.onclick=()=>manageWorktree('add',wt.path,addBtn);
   acts.append(addBtn);
  }
  if(acts.children.length)r.append(acts);
  wtBox.append(r);
 }
}

function buildSvgChart(container,points,opts){
 container.replaceChildren();
 if(points.length<2){
  container.append(el('p','emptyNote',opts.emptyMessage));
  return;
 }
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 560 190');
 svg.setAttribute('role','img');
 svg.setAttribute('aria-label',opts.ariaLabel);

 const padL=48,padR=16,padT=16,padB=32,w=560-padL-padR,h=190-padT-padB;
 const vals=points.map(p=>p.value);
 const minV=opts.fixedMin!==undefined?opts.fixedMin:0;
 const maxV=opts.fixedMax!==undefined?opts.fixedMax:Math.max(1,...vals)*1.1;
 const span=Math.max(0.001,maxV-minV);

 for(let i=0;i<=4;i++){
  const y=padT+h-(h*i/4);
  const line=document.createElementNS(ns,'line');
  line.setAttribute('x1',String(padL));line.setAttribute('x2',String(padL+w));
  line.setAttribute('y1',String(y.toFixed(1)));line.setAttribute('y2',String(y.toFixed(1)));
  line.setAttribute('class','chartGridLine');
  svg.append(line);
  const lbl=document.createElementNS(ns,'text');
  lbl.setAttribute('x',String(padL-6));lbl.setAttribute('y',String((y+4).toFixed(1)));
  lbl.setAttribute('text-anchor','end');
  lbl.setAttribute('class','chartAxisText');
  lbl.textContent=opts.formatY(minV+span*i/4);
  svg.append(lbl);
 }

 const coords=points.map((p,idx)=>{
  const x=padL+(points.length===1?w/2:(idx/(points.length-1))*w);
  const y=padT+h-((p.value-minV)/span)*h;
  return {x,y,p};
 });

 const areaPts=coords.map(c=>c.x.toFixed(1)+','+c.y.toFixed(1)).join(' ')+' '+coords.at(-1).x.toFixed(1)+','+(padT+h)+' '+coords[0].x.toFixed(1)+','+(padT+h);
 const area=document.createElementNS(ns,'polygon');
 area.setAttribute('points',areaPts);
 area.setAttribute('class','chartArea');
 svg.append(area);

 const poly=document.createElementNS(ns,'polyline');
 poly.setAttribute('points',coords.map(c=>c.x.toFixed(1)+','+c.y.toFixed(1)).join(' '));
 poly.setAttribute('class',opts.lineClass||'chartLine');
 svg.append(poly);

 for(const c of coords){
  const dot=document.createElementNS(ns,'circle');
  dot.setAttribute('cx',c.x.toFixed(1));dot.setAttribute('cy',c.y.toFixed(1));
  dot.setAttribute('r','4.5');
  dot.setAttribute('class','chartDot'+(c.p.fail?' chartDotFail':opts.dotClass?' '+opts.dotClass:''));
  const title=document.createElementNS(ns,'title');
  title.textContent=c.p.label;
  dot.append(title);
  svg.append(dot);
 }

 const firstLbl=document.createElementNS(ns,'text');
 firstLbl.setAttribute('x',String(padL));firstLbl.setAttribute('y','182');
 firstLbl.setAttribute('class','chartAxisText');
 firstLbl.textContent=points[0].xLabel;
 const lastLbl=document.createElementNS(ns,'text');
 lastLbl.setAttribute('x',String(padL+w));lastLbl.setAttribute('y','182');
 lastLbl.setAttribute('text-anchor','end');
 lastLbl.setAttribute('class','chartAxisText');
 lastLbl.textContent=points.at(-1).xLabel;
 svg.append(firstLbl,lastLbl);

 container.append(svg);
 const cap=el('div','chartCaption');
 cap.append(el('span',null,'Earliest: '+points[0].xLabel),el('span',null,points.length+' recorded runs'),el('span',null,'Latest: '+points.at(-1).xLabel));
 container.append(cap);
}

function renderHistory(data){
 state.history=data;
 const runs=data.runs||[],an=data.analytics||{};
 by('hsTotalRuns').textContent=runs.length+' run'+(runs.length===1?'':'s');

 // Chronological ascending for charts
 const chrono=[...runs].reverse();
 const durPts=chrono.filter(r=>Number.isFinite(r.durationSeconds)).map(r=>({
  value:r.durationSeconds,
  fail:r.state!=='PASS',
  xLabel:(r.sha?r.sha.slice(0,7):r.id.slice(0,6)),
  label:(r.sha?r.sha.slice(0,10):r.id.slice(0,8))+' · '+r.state+' · '+fmtDuration(r.durationSeconds)
 }));
 buildSvgChart(by('hsDurationChart'),durPts,{
  ariaLabel:'Verification run duration trend in seconds',
  emptyMessage:'At least 2 recorded runs with timing data are required to plot duration trends.',
  formatY:v=>Math.round(v)+'s'
 });

 const passPts=chrono.filter(r=>r.tests&&r.tests.total>0).map(r=>({
  value:(r.tests.passed/r.tests.total)*100,
  fail:r.state!=='PASS',
  xLabel:(r.sha?r.sha.slice(0,7):r.id.slice(0,6)),
  label:(r.sha?r.sha.slice(0,10):r.id.slice(0,8))+' · '+r.tests.passed+'/'+r.tests.total+' ('+((r.tests.passed/r.tests.total)*100).toFixed(1)+'%)'
 }));
 buildSvgChart(by('hsPassRateChart'),passPts,{
  ariaLabel:'Vitest pass rate trend in percent',
  emptyMessage:'At least 2 runs with test counts are required to plot pass-rate trends.',
  fixedMin:0,
  fixedMax:100,
  lineClass:'chartLine chartLineBlue',
  dotClass:'chartDotBlue',
  formatY:v=>Math.round(v)+'%'
 });

 // Failure categories
 const fcBox=by('hsFailureCategories');
 fcBox.replaceChildren();
 const vc=an.verdictCounts||{},sf=an.stageFailureCounts||{};
 const vEntries=Object.entries(vc).filter(([,n])=>n>0);
 if(!vEntries.length){
  fcBox.append(el('p','emptyNote','No recorded runs yet.'));
 }else{
  for(const [k,n] of vEntries){
   const row=el('div','rowHead');
   row.append(el('span',badgeClass(k),k),el('strong','mono',String(n)));
   fcBox.append(row);
  }
  for(const [st,n] of Object.entries(sf)){
   const row=el('div','rowHead');
   row.append(el('span','small','Stage failed: '+st),el('span','small mono',String(n)));
   fcBox.append(row);
  }
 }

 // Resource usage
 const resBox=by('hsResourceUsage');
 resBox.replaceChildren();
 if(!runs.length){
  resBox.append(el('p','emptyNote','No resource usage recorded yet.'));
 }else{
  const bAlloc=an.budgetAllocatedUnits??state.overview?.budget?.allocatedUnits;
  const bConf=an.budgetConfiguredUnits??state.overview?.budget?.configuredUnits;
  const items=[
   ['Avg duration',Number.isFinite(an.avgDurationSeconds)?fmtDuration(an.avgDurationSeconds):'—'],
   ['Peak duration',Number.isFinite(an.peakDurationSeconds)?fmtDuration(an.peakDurationSeconds):'—'],
   ['Est. stage units',Number.isFinite(an.totalEstimatedUnits)?an.totalEstimatedUnits.toFixed(3)+' units':'—'],
   ['Budget ledger',Number.isFinite(bAlloc)&&Number.isFinite(bConf)&&bConf>0?bAlloc.toFixed(3)+' / '+bConf+' units':'—'],
   ['CPU shapes',Object.entries(an.shapesUsed||{}).map(([k,v])=>k+' ('+v+')').join(', ')||'—']
  ];
  for(const [k,v] of items){
   const row=el('div','rowHead');
   row.append(el('span','small',k),el('strong','mono',v));
   resBox.append(row);
  }
 }

 // Cloud vs local
 const clBox=by('hsCloudVsLocal');
 clBox.replaceChildren();
 const loc=an.localSummary||{};
 const cloudPass=vc.PASS||0,cloudTotal=runs.length;
 const clItems=[
  ['Cloud runs',cloudTotal+' total · '+cloudPass+' PASS'],
  ['Local queue runs',loc.available?(loc.recentCount+' recent · '+loc.passed+' passed · '+loc.failed+' failed'):'Unavailable'],
  ['Local avg time',Number.isFinite(loc.avgMs)?fmtDuration(loc.avgMs/1000):'—']
 ];
 for(const [k,v] of clItems){
  const row=el('div','rowHead');
  row.append(el('span','small',k),el('strong','mono',v));
  clBox.append(row);
 }

 // Compare selectors
 const selA=by('hsCompareA'),selB=by('hsCompareB');
 const prevA=selA.value,prevB=selB.value;
 selA.replaceChildren();selB.replaceChildren();
 if(runs.length<2){
  selA.append(el('option',null,'Need 2+ runs'));
  selB.append(el('option',null,'Need 2+ runs'));
  by('hsCompareBtn').disabled=true;
 }else{
  for(const r of runs){
   const label=fmtDate(r.finished||r.started)+' · '+r.state+' · '+(r.sha||'').slice(0,8);
   const oA=el('option',null,label);oA.value=r.id;
   const oB=el('option',null,label);oB.value=r.id;
   selA.append(oA);selB.append(oB);
  }
  selA.value=runs.some(r=>r.id===prevA)?prevA:runs[1].id;
  selB.value=runs.some(r=>r.id===prevB)?prevB:runs[0].id;
  by('hsCompareBtn').disabled=false;
 }

 // Table
 const search=by('hsSearch').value.trim().toLowerCase();
 const vFilter=by('hsVerdictFilter').value;
 const filtered=runs.filter(r=>{
  if(vFilter!=='all'&&r.state!==vFilter)return false;
  if(!search)return true;
  return ((r.sha||'')+' '+(r.branch||'')+' '+(r.profile||'')+' '+(r.status||'')+' '+(r.state||'')).toLowerCase().includes(search);
 });

 const tbody=by('hsHistoryList');
 tbody.replaceChildren();
 if(!filtered.length){
  const tr=document.createElement('tr'),td=el('td','emptyCell',runs.length?'No runs match current filters.':'No verification history recorded yet.');
  td.colSpan=7;tr.append(td);tbody.append(tr);
  return;
 }
 for(const r of filtered){
  const tr=document.createElement('tr');
  tr.append(
   el('td','small',fmtDate(r.finished||r.started)),
   (()=>{const td=document.createElement('td');td.append(el('span',badgeClass(r.state),r.state));return td})(),
   el('td','mono',(r.branch||'—')+' @ '+(r.sha?r.sha.slice(0,10):'—')),
   el('td',null,r.profile||'full'),
   el('td','mono',fmtDuration(r.durationSeconds)),
   el('td','mono',r.tests?r.tests.passed+'/'+r.tests.total:'—')
  );
  const actTd=document.createElement('td');
  const btns=el('div','btnGroup');
  const viewBtn=el('button','btn btnSm','Report');
  viewBtn.type='button';
  viewBtn.onclick=()=>openHistoryDetail(r.id);
  const testsBtn=el('button','btn btnSm','Tests');
  testsBtn.type='button';
  testsBtn.onclick=()=>{state.selectedJobId=r.id;location.hash='#tests'};
  btns.append(viewBtn,testsBtn);
  actTd.append(btns);
  tr.append(actTd);
  tbody.append(tr);
 }
}

async function openHistoryDetail(id){
 const box=by('hsDetailBox'),body=by('hsDetailBody');
 box.hidden=false;
 by('hsDetailTitle').textContent='Loading report '+id.slice(0,8)+'…';
 body.replaceChildren(el('p','small','Fetching full job report…'));
 try{
  const res=await get('/api/autopilot/job/'+encodeURIComponent(id));
  const rpt=res.report;
  by('hsDetailTitle').textContent=rpt.state+' · '+(rpt.branch||'repo')+' @ '+(rpt.sha?rpt.sha.slice(0,12):id.slice(0,8));
  body.replaceChildren();
  body.append(el('p','small',(rpt.status||'')+' · Duration: '+fmtDuration(rpt.durationSeconds)+(rpt.tests?' · Tests: '+rpt.tests.passed+'/'+rpt.tests.total+' passed':'')));
  if(Array.isArray(rpt.stages)&&rpt.stages.length){
   const list=el('div','stackList');
   for(const s of rpt.stages){
    const row=el('div','rowCard');
    const hd=el('div','rowHead');
    hd.append(el('span','rowTitle mono',String(s.index).padStart(2,'0')+' '+s.name),el('span',badgeClass(s.status),String(s.status||'').toUpperCase()));
    row.append(hd);
    if(s.reason)row.append(el('span','small',s.reason));
    list.append(row);
   }
   body.append(list);
  }
  const det=document.createElement('details');
  det.append(el('summary',null,'Raw sanitized JSON'),el('pre','logBox',JSON.stringify(rpt,null,2)));
  body.append(det);
 }catch(e){
  body.replaceChildren(el('p','small cRed',e.message));
 }
}

async function runCompare(){
 const a=by('hsCompareA').value,b=by('hsCompareB').value;
 const box=by('hsCompareResult');
 if(!a||!b||a===b){
  box.replaceChildren(el('p','emptyNote','Choose two distinct runs to compare.'));
  return;
 }
 box.replaceChildren(el('p','small','Comparing runs…'));
 try{
  const res=await get('/api/autopilot/compare?a='+encodeURIComponent(a)+'&b='+encodeURIComponent(b));
  const cmp=res.comparison||res;
  const ja=cmp.jobA||{},jb=cmp.jobB||{};
  box.replaceChildren();
  const card=el('div','rowCard');
  card.append(
   el('strong',null,'Baseline '+(ja.sha?.slice(0,10)||a.slice(0,8))+' ('+(ja.state||'—')+') → Target '+(jb.sha?.slice(0,10)||b.slice(0,8))+' ('+(jb.state||'—')+') · '+(cmp.verdictTransition||'')),
   el('span','small','Duration delta: '+(Number.isFinite(cmp.durationDeltaSeconds)?(cmp.durationDeltaSeconds>0?'+':'')+cmp.durationDeltaSeconds.toFixed(1)+'s':'—')+(cmp.testDeltas?' · Passed delta: '+(cmp.testDeltas.passed>0?'+':'')+cmp.testDeltas.passed+' · Failed delta: '+(cmp.testDeltas.failed>0?'+':'')+cmp.testDeltas.failed:''))
  );
  if(Array.isArray(cmp.regressions)&&cmp.regressions.length){
   card.append(el('span','small cRed','New regressions: '+cmp.regressions.map(f=>(f.file||'')+'::'+(f.test||'')).join(', ')));
  }
  if(Array.isArray(cmp.resolvedFailures)&&cmp.resolvedFailures.length){
   card.append(el('span','small cGreen','Resolved failures: '+cmp.resolvedFailures.map(f=>(f.file||'')+'::'+(f.test||'')).join(', ')));
  }
  if(Array.isArray(cmp.stageDiffs)&&cmp.stageDiffs.length){
   for(const sd of cmp.stageDiffs){
    const dStr=Number.isFinite(sd.deltaSeconds)?' ('+(sd.deltaSeconds>0?'+':'')+sd.deltaSeconds.toFixed(1)+'s)':'';
    card.append(el('span','small mono',sd.name+': '+(sd.statusA||'—')+' → '+(sd.statusB||'—')+dStr));
   }
  }
  box.append(card);
 }catch(e){
  box.replaceChildren(el('p','small cRed',e.message));
 }
}

function showForecast(f){
 const label=(n)=>Number(n).toFixed(6).replace(/0+$/,'').replace(/\.$/,'');
 by('costTypical').textContent=f?.samples?label(f.typicalUnits):'No history';
 by('costReserve').textContent=f?label(f.reserve):'—';
 by('costAvailable').textContent=f?label(f.remaining):'—';
 by('costSlots').textContent=f?String(f.coveredRuns):'—';
 const hint=by('costHint');
 hint.className=f&&!f.coveredRuns?'costWarn':'';
 hint.textContent=!f?'Enter your time limit, hourly rate and allowances.':[
   f.shortfall?'Short by '+label(f.shortfall)+' units.':!f.coveredRuns?'Daily run limit reached.':'Within configured limits.',
   f.samples?'Median of '+f.samples+' similar runs · about '+f.typicalMinutes+' min.':'No similar runs yet. Reservation includes a 20% buffer.',
   Number.isFinite(f.affordableMinutes)?'Maximum affordable window (estimate): '+f.affordableMinutes+' min. Remaining headroom: '+label(f.headroom)+' units.':'',
   f.p90Minutes?'Observed P90: '+f.p90Minutes+' min (not a guarantee).':''
 ].join(' ');
}
async function previewPlan(){
 const gpu=by('planDevice').value;
 const params=new URLSearchParams({compute:by('stCompute').value,gpu,profile:by('stProfile').value,
   rate:by(gpu?'planPrice':'stRate').value,daily:by('stDaily').value,units:by('stUnits').value,
   releaseChecks:String(by('stRelease').checked),maxMinutes:by('stTimeoutMin').value});
 const btn=by('costPreview');btn.disabled=true;
 try{showForecast((await get('/api/autopilot/forecast?'+params)).forecast)}
 catch(e){by('costHint').textContent=e.message}
 finally{btn.disabled=false}
}
function renderSettings(data){
 state.settings=data;
 const c=data.config||{},h=data.hooks||{},m=data.manifest||{};
 showForecast(data.forecast);
 by('stRepo').value=c.repo||'';
 by('stGitHubGuard').checked=c.githubGuard===true;
 by('stRelease').checked=c.releaseChecks===true;
 by('gpuAdvice').textContent=data.workload?.gpu?'GPU task available':'CPU recommended';
 by('gpuWhy').textContent=data.workload?(data.workload.gpu?'The primary commit includes verify:gpu. Check eligible devices and the current rate.':'No verify:gpu script in '+data.workload.sha.slice(0,10)+'. GPU mode adds a hardware probe only.'):'Connect a trusted primary checkout to inspect its GPU task.';
 by('planFresh').checked=by('cloudFresh').checked;
 by('ciMessage').textContent='';
 if(!by('stProfile').dataset.userEdited)by('stProfile').value=c.profile||'full';
 by('stUnits').value=c.units??'';
 by('stWorkers').value=String(c.workerLimit||2);by('adaptive193').checked=!!c.autoWorkers;by('stWorkers').disabled=!!c.autoWorkers;
 by('stCompute').value=c.compute||'high';
 by('stReuse').checked=c.reuse!==false;
 by('stRate').value=c.rate??'';
 by('stDaily').value=c.daily??'';
 by('stTimeoutMin').value=c.timeoutMinutes??60;
 by('stContinueOnFail').checked=c.continueOnTestFailure!==false;
 by('stStandardFallback').checked=c.allowStandardFallback!==false;

 const stale=h.status==='mismatched';
 const invalid=['duplicate','error'].includes(h.status);
 by('stHookStatus').textContent=stale?'OUTDATED':h.status==='not_installed'?'MANUAL':(h.status||'unknown').toUpperCase();
 by('hookAdvice').textContent=stale?'An older Studio command is registered. Review both paths before changing it.':h.installed?h.detail:'Manual verification. Start a run with Check Now.';
 by('hookExpected').textContent=stale?'Current installation · '+h.expectedCommand:'';
 by('stHookStatus').className=badgeClass(h.status==='installed'?'INSTALLED':'WARN');
 by('stHookPath').textContent=h.path||'~/.gemini/config/hooks.json';
 by('stHookCmd').textContent=h.command||'—';
 by('stHookInstallBtn').textContent=stale?'Reconnect to this Studio':(h.installed&&h.matchesCurrentInstall)?'Reinstall Hook':'Install Hook';
 by('stHookInstallBtn').disabled=invalid||!m.verified;
 by('stHookRemoveBtn').disabled=invalid||!h.installed;by('stHookRemoveBtn').textContent='Use manual mode';

 by('stManifestBadge').textContent=m.verified?'VERIFIED':'FAILED';
 by('stManifestBadge').className=m.verified?'cGreen':'cRed';
 by('stManifestVersion').textContent=m.version||'—';
 by('stManifestFiles').textContent=m.files!==undefined?m.files+' files':'—';
 by('stManifestDigest').textContent=m.digest?m.digest.slice(0,24)+'…':(m.error||'—');
}

async function triggerCheck(opts={},btn=null,msgEl=null){
 if(btn)btn.disabled=true;
 if(!confirm('Allow this cloud verification? A new Colab runtime may consume compute units. Review the estimated reservation first.')){if(btn)btn.disabled=false;return}
 if(msgEl)msgEl.textContent='Starting cloud verification…';
 try{
  const extra={};
  if(btn===by('ovCheckBtn')){
   extra.fresh=by('cloudFresh').checked;
   const gpuKey=by('cloudGpu').value,gpuRate=Number(by('cloudPrice').value);
   if(gpuKey){
    if(by('ovProfile').value==='quick'||!(gpuRate>0))throw Error('Select Standard or Full and enter the GPU rate.');
    if(!confirm('Request '+gpuKey+' at '+gpuRate+' units/hour? '+by('cloudReserve').textContent+'. Actual Colab usage may differ.')){msgEl.textContent='Cancelled before allocation.';return}
    Object.assign(extra,{compute:'gpu',gpuKey,gpuRate,confirmGpu:true});
   }
  }
  const res=await post('/api/autopilot/check',{
   ...extra,
   profile:opts.profile||by('ovProfile')?.value||'full',
   worktree:opts.worktree!==undefined?opts.worktree:(by('ovWorktree')?.value||undefined)
  });
  if(btn===by('ovCheckBtn')){by('cloudFresh').checked=false;by('cloudGpu').value='';by('cloudPrice').value='';drawPlan()}
  if(msgEl)msgEl.textContent=res.reused?'Reused verified report '+res.jobId+' · no new runtime.':res.finished?'Verification '+res.state+' · see Test Results.':'Verification started'+(res.jobId?' ('+res.jobId.slice(0,8)+')':'')+'. Tracking live stages…';
  if(res.jobId)state.selectedJobId=res.jobId;
  await Promise.allSettled([loadOverview(),loadLive()]);
 }catch(e){
  if(msgEl)msgEl.textContent=e.message;
 }finally{
  if(btn)btn.disabled=false;
 }
}

async function manageWorktree(action,path,btn){
 const msg=by('rpActionMsg');
 if(btn)btn.disabled=true;
 msg.textContent=action==='add'?'Verifying linked worktree…':'Updating worktrees…';
 try{
  await post('/api/autopilot/worktrees',{action,path});
  msg.textContent=action==='add'?'Trusted worktree added.':action==='remove'?'Trusted worktree removed.':'Worktree verified.';
  if(action==='add')by('rpAddWtPath').value='';
  await loadRepo();
 }catch(e){
  msg.textContent=e.message;
 }finally{
  if(btn)btn.disabled=false;
 }
}

async function loadOverview(){
 if(inFlight.overview)return;
 inFlight.overview=true;
 try{
  const d=await get('/api/autopilot/overview');
  setOnline(true);
  renderOverview(d);
 }catch(e){
  if(!e.status)setOnline(false,e.message);
 }finally{
  inFlight.overview=false;
 }
}
async function loadLive(){
 if(inFlight.live)return;
 inFlight.live=true;
 try{
  const d=await get('/api/autopilot/live');
  setOnline(true);
  renderLive(d);
 }catch(e){
  if(!e.status)setOnline(false,e.message);
 }finally{
  inFlight.live=false;
 }
}
async function loadHistory(loadLatestIntoTests=false){
 if(inFlight.history)return;
 inFlight.history=true;
 try{
  const d=await get('/api/autopilot/history?limit=50');
  setOnline(true);
  renderHistory(d);
  if(loadLatestIntoTests&&d.runs?.length){
   const target=state.selectedJobId&&d.runs.some(r=>r.id===state.selectedJobId)?state.selectedJobId:d.runs[0].id;
   await loadTestRun(target);
  }else if(currentView==='tests'){
   renderTestsView();
  }
 }catch(e){
  if(!e.status)setOnline(false,e.message);
 }finally{
  inFlight.history=false;
 }
}
async function loadColab(live=false){
 if(inFlight.colab&&!live)return;
 inFlight.colab=true;
 try{
  const d=await get('/api/autopilot/colab'+(live?'?live=1':''),live?20000:15000);
  setOnline(true);
  renderColab(d);
 }catch(e){
  if(!e.status)setOnline(false,e.message);
 }finally{
  inFlight.colab=false;
 }
}
async function loadRepo(){
 if(inFlight.repo)return;
 inFlight.repo=true;
 try{
  const d=await get('/api/autopilot/repo',20000);
  setOnline(true);
  renderRepo(d);
 }catch(e){
  if(!e.status)setOnline(false,e.message);
 }finally{
  inFlight.repo=false;
 }
}
async function loadSettings(){
 if(inFlight.settings)return;
 inFlight.settings=true;
 try{
  const d=await get('/api/autopilot/settings');
  setOnline(true);
  renderSettings(d);
 }catch(e){
  if(!e.status)setOnline(false,e.message);
 }finally{
  inFlight.settings=false;
 }
}

function refreshActiveView(){
 if(!hasBrowserDom)return;
 const k=resolveRoute();
 if(k==='overview'){loadOverview();refreshProfiles()}
 else if(k==='accounts')refreshProfiles();
 else if(k==='release')premiumRelease();
 else if(k==='live')loadLive();
 else if(k==='tests')loadHistory(true);
 else if(k==='colab')loadColab(false);
 else if(k==='repo')loadRepo();
 else if(k==='history')loadHistory(false);
 else if(k==='settings')loadSettings();
}

function bindEvents(){
 by('globalRetryBtn').onclick=()=>{ensureSession(true).catch(()=>{});refreshActiveView()};
 by('ovProfile').onchange=()=>{by('ovProfile').dataset.userEdited='1';drawPlan()};
 by('cloudGpu').onchange=()=>{by('cloudPrice').value='';drawPlan()};
 by('cloudPrice').oninput=drawPlan;
 by('cloudHardware').onclick=async()=>{
  const el=by('cloudGpu'),msg=by('cloudNotice'),btn=by('cloudHardware');
  el.replaceChildren(new Option('Use CPU policy',''));drawPlan();btn.disabled=true;msg.textContent='Checking eligibility…';
  try{
   const data=await get('/api/autopilot/colab?live=1');
   for(const key of data.gpuOptions||[])el.add(new Option(key,key));
   msg.textContent=el.options.length>1?'Choose a GPU and use Check Now once.':data.liveError||data.error||'No eligible GPUs returned. Check your connection in Google Colab.';
  }catch(e){msg.textContent=e.message}finally{btn.disabled=false}
 };
 by('ovCheckBtn').onclick=()=>triggerCheck({},by('ovCheckBtn'),by('ovActionMsg'));
 by('ovTestColabBtn').onclick=async()=>{
  const btn=by('ovTestColabBtn'),msg=by('ovActionMsg');
  btn.disabled=true;msg.textContent='Testing Google Colab connection…';
  try{
   const res=await post('/api/autopilot/colab/test',{});
   msg.textContent='Colab check succeeded'+(res.connection?.tier?' ('+res.connection.tier+')':'')+'.';
   await loadOverview();
  }catch(e){msg.textContent=e.message}
  finally{btn.disabled=false}
 };

 by('lvStartBtn').onclick=()=>triggerCheck({},by('lvStartBtn'),by('lvActionMsg'));
 by('lvRefreshBtn').onclick=()=>loadLive();
 by('lvLogFilter').oninput=()=>{if(state.live)renderLive(state.live)};
 by('lvCopyLogBtn').onclick=()=>copyText(by('lvLogOutput').textContent,by('lvActionMsg'),'Copied sanitized logs.');
 by('lvCancelBtn').onclick=()=>{by('lvCancelConfirmWrap').dataset.job=state.live?.job?.id||'';by('lvCancelConfirmWrap').hidden=false};
 by('lvCancelAbortBtn').onclick=()=>{by('lvCancelConfirmWrap').hidden=true};
 by('lvCancelConfirmBtn').onclick=async()=>{
  const btn=by('lvCancelConfirmBtn'),msg=by('lvActionMsg');
  btn.disabled=true;msg.textContent='Requesting cancellation…';
  try{
   await post('/api/autopilot/cancel',{jobId:by('lvCancelConfirmWrap').dataset.job});
   by('lvCancelConfirmWrap').hidden=true;
   msg.textContent='Cancellation requested. Waiting for runtime cleanup…';
   await loadLive();
  }catch(e){msg.textContent=e.message}
  finally{btn.disabled=false}
 };

 by('tsRunSelect').onchange=()=>loadTestRun(by('tsRunSelect').value);
 by('tsSearch').oninput=renderTestsView;
 by('tsStatusFilter').onchange=renderTestsView;
 by('tsGroupBy').onchange=renderTestsView;
 by('tsClearFilters').onclick=()=>{by('tsSearch').value='';by('tsStatusFilter').value='all';by('tsGroupBy').value='file';renderTestsView()};
 by('tsCopyDiagBtn').onclick=()=>{
  const rpt=state.selectedJobReport;
  if(!rpt)return;
  const t=rpt.tests;
  const fails=(rpt.failedAssertions||rpt.failures||[]).slice(0,20).map(f=>'- ['+(f.file||'unknown')+'] '+(f.test||'assertion')+': '+String(f.message||'').slice(0,300)).join('\n');
  const skips=(rpt.skippedTests||[]).slice(0,20).map(s=>'- '+(typeof s==='string'?s:(s.file||'')+' '+(s.test||''))).join('\n');
  const summary=[
   'RepX Studio Cloud Verification Diagnostics',
   'Run: '+rpt.id+' | Verdict: '+rpt.state,
   'Branch: '+(rpt.branch||'—')+' | Commit: '+(rpt.sha||'—'),
   t?'Tests: '+t.passed+'/'+t.total+' passed, '+t.failed+' failed, '+t.skipped+' skipped, '+t.todo+' todo':'Tests: not executed',
   fails?'Failures:\n'+fails:'Failures: none',
   skips?'Skipped:\n'+skips:'Skipped: none',
   'Inspect local report: node autopilot/cli.mjs report '+rpt.id
  ].join('\n');
  copyText(rpt.brief||summary,by('tsCopyStatus'),'Diagnostics copied for Antigravity.');
 };

 by('cbTestBtn').onclick=async()=>{
  const btn=by('cbTestBtn'),msg=by('cbActionMsg');
  btn.disabled=true;msg.textContent='Testing Google Colab connection…';
  try{
   const res=await post('/api/autopilot/colab/test',{});
   renderColab(res);
   msg.textContent='Google Colab connection verified.';
  }catch(e){msg.textContent=e.message}
  finally{btn.disabled=false}
 };
 by('cbLiveBtn').onclick=async()=>{
  const btn=by('cbLiveBtn'),msg=by('cbActionMsg');
  btn.disabled=true;msg.textContent='Querying live Colab runtimes…';
  try{await loadColab(true);msg.textContent='Live inventory refreshed.'}
  finally{btn.disabled=false}
 };
 by('cbCopySetupBtn').onclick=()=>copyText('node autopilot/cli.mjs setup',by('cbCmdMsg'),'Copied setup command.');
 by('cbCopyDisconnectBtn').onclick=()=>copyText('node autopilot/cli.mjs disconnect',by('cbCmdMsg'),'Copied disconnect command.');
 by('cbTermCancelBtn').onclick=()=>{state.pendingTermRuntime=null;by('cbTermConfirmWrap').hidden=true};
 by('cbTermConfirmBtn').onclick=async()=>{
  const id=state.pendingTermRuntime,typed=by('cbTermInput').value.trim(),msg=by('cbActionMsg'),btn=by('cbTermConfirmBtn');
  if(!id||typed!==id){msg.textContent='Type the exact studio-* runtime ID to confirm termination.';return}
  btn.disabled=true;msg.textContent='Terminating '+id+'…';
  try{
   await post('/api/autopilot/colab/terminate',{runtimeId:id,confirm:typed});
   by('cbTermConfirmWrap').hidden=true;state.pendingTermRuntime=null;
   msg.textContent='Runtime '+id+' terminated and verified deleted.';
   await loadColab(true);
  }catch(e){msg.textContent=e.message}
  finally{btn.disabled=false}
 };

 by('rpRefreshBtn').onclick=loadRepo;
 by('rpCheckPrimaryBtn').onclick=()=>triggerCheck({worktree:''},by('rpCheckPrimaryBtn'),by('rpActionMsg'));
 by('rpWtSearch').oninput=renderRepoWorktrees;
 by('rpWtFilter').onchange=renderRepoWorktrees;
 by('rpWtSort').onchange=renderRepoWorktrees;
 by('rpAddWtBtn').onclick=()=>{
  const p=by('rpAddWtPath').value.trim();
  if(!p){by('rpActionMsg').textContent='Enter a linked RepX-AI worktree path.';return}
  manageWorktree('add',p,by('rpAddWtBtn'));
 };

 by('hsRefreshBtn').onclick=()=>loadHistory(false);
 by('hsSearch').oninput=()=>{if(state.history)renderHistory(state.history)};
 by('hsVerdictFilter').onchange=()=>{if(state.history)renderHistory(state.history)};
 by('hsCompareBtn').onclick=runCompare;
 by('hsDetailCloseBtn').onclick=()=>{by('hsDetailBox').hidden=true};

 by('stProfile').onchange=()=>{by('stProfile').dataset.userEdited='1'};
 by('stConfigForm').onsubmit=async ev=>{
  ev.preventDefault();
  const btn=by('stSaveBtn'),msg=by('stSaveMsg');
  btn.disabled=true;msg.textContent='Saving settings…';
  try{
   const res=await post('/api/autopilot/settings',{
    compute:by('stCompute').value,autoWorkers:by('adaptive193').checked,workerLimit:Number(by('stWorkers').value),reuse:by('stReuse').checked,
    githubGuard:by('stGitHubGuard').checked,releaseChecks:by('stRelease').checked,
    profile:by('stProfile').value,
    units:Number(by('stUnits').value),
    rate:Number(by('stRate').value),
    daily:Number(by('stDaily').value),
    maxMinutes:Number(by('stTimeoutMin').value),
    continueOnTestFailure:by('stContinueOnFail').checked,
    allowStandardFallback:by('stStandardFallback').checked
   });
   renderSettings(res);
   msg.textContent='Settings saved. Auto-push remains locked OFF.';
  }catch(e){msg.textContent=e.message}
  finally{btn.disabled=false}
 };
 async function changeHook(action){
  const msg=by('stHookMsg'), h=state.settings.hooks, stale=h.status==='mismatched';
  const effect=action==='install'?'Journal eligible idle workspace observations at Antigravity Stop (observation-only; never auto-allocates Colab or runs tests).':'Remove the Studio Stop hook and use manual checks.';
  if(!confirm(effect+'\n'+(stale?'Old command · '+h.command+'\n':'')+'Studio · '+h.expectedCommand))return;
  const buttons=[by('stHookInstallBtn'),by('stHookRemoveBtn')];
  buttons.forEach(b=>b.disabled=true);msg.textContent='Updating hook…';
  try{
   const res=await post('/api/autopilot/hook',stale?{action,previousCommand:h.command,confirm:true}:{action});
   renderSettings(res);msg.textContent='Hook updated. Restart Antigravity.';
  }catch(e){renderSettings(state.settings);msg.textContent=e.message}
 }
 by('stHookInstallBtn').onclick=()=>changeHook('install');
 by('stHookRemoveBtn').onclick=()=>changeHook('remove');
 by('costPreview').onclick=previewPlan;
 by('stConfigForm').addEventListener('input',()=>{by('costHint').textContent='Unsaved settings. Preview to refresh estimates.'});
 by('readCi').onclick=async()=>{
   const box=by('ciMessage'),btn=by('readCi');btn.disabled=true;box.textContent='Reading GitHub…';
   try{
    const r=await get('/api/autopilot/github-readiness');
    box.textContent=r.sha.slice(0,12)+' · '+r.state+(r.hold?' · eligible for duplicate prevention':'');
    if(r.id){const link=el('a',null,' View run');link.href=r.url;link.target='_blank';link.rel='noopener noreferrer';box.append(link)}
   }catch(e){box.textContent=e.message}finally{btn.disabled=false}
 };
 by('planDevices').onclick=async()=>{
   const select=by('planDevice'),msg=by('planMessage'),btn=by('planDevices');btn.disabled=true;
   msg.textContent='Checking Colab…';select.replaceChildren(new Option('Use CPU policy',''));by('planPrice').value='';
   try{
    const data=await get('/api/autopilot/colab?live=1');
    for(const key of data.gpuOptions||[])select.add(new Option(key,key));
    if(data.suggestion && by('stProfile').value!=='quick')select.value=data.suggestion;
    msg.textContent=data.liveError||(select.value?'Suggested for verify:gpu. Confirm workload fit and current price.':(select.options.length-1)+' eligible GPU options. CPU remains selected.');
   }catch(e){msg.textContent=e.message}finally{btn.disabled=false}
 };
 by('planDevice').onchange=()=>{by('planPrice').value='';by('costHint').textContent='Preview to update estimates.'};
 by('planUse').onclick=()=>{
   const key=by('planDevice').value,price=by('planPrice').value;
   if(key&&(!(Number(price)>0)||by('stProfile').value==='quick')){
    by('planMessage').textContent='Choose Standard or Full and enter the GPU hourly rate.';return;
   }
   const select=by('cloudGpu');
   select.replaceChildren(new Option('Use CPU policy',''));
   if(key)select.add(new Option(key,key));
   select.value=key;by('cloudPrice').value=price;by('cloudFresh').checked=by('planFresh').checked;
   by('ovProfile').value=by('stProfile').value;by('ovProfile').dataset.userEdited='1';
   by('ovWorktree').value='';by('planFresh').checked=false;by('planDevice').value='';by('planPrice').value='';
   drawPlan();location.hash='#overview';
 };
 by('stResetBtn').onclick=async()=>{
  const btn=by('stResetBtn'),msg=by('stResetMsg'),val=by('stResetInput').value.trim();
  if(val!=='RESET'){msg.textContent='Type RESET in all caps to confirm lock reset.';return}
  btn.disabled=true;msg.textContent='Resetting lock state…';
  try{
   await post('/api/autopilot/reset',{confirm:'RESET'});
   by('stResetInput').value='';
   msg.textContent='Lock state reset. Verify Colab runtimes before starting a new check.';
   await loadOverview();
  }catch(e){msg.textContent=e.message}
  finally{btn.disabled=false}
 };
 by('stVerifyBtn').onclick=loadSettings;
}

if(hasBrowserDom){
 ensureSession().catch(()=>{});
 bindEvents();
 foregroundPoll(()=>{
  if(resolveRoute()==='overview')loadOverview();
 },4000);
 setInterval(()=>{
  if(!document.hidden&&(resolveRoute()==='live'||state.live?.active))loadLive();
 },2000);
 setInterval(()=>{if(!document.hidden&&state.live?.active)updateLiveTimer();},1000);
}

const identity=get('/api/package').then(data=>{
 by('version').textContent=data.version;
 if(by('brandVersion'))by('brandVersion').textContent='V'+String(data.version);
 return data;
}).catch(()=>null);

const file=by('localReport'),info=by('evidence'),rows=by('checkResults');
let index=0;
async function inspect(){
 const id=++index;
 rows.replaceChildren();info.textContent='No report selected';
 const item=file.files[0];if(!item)return;
 if(item.size>32768){info.textContent='Select a summary.json under 32 KiB.';return}
 try{
  const record=JSON.parse(await item.text()),pkg=await identity;
  if(id!==index)return;
  if(!pkg){info.textContent='Package identity unavailable. Restart Studio.';return}
  const result=assess(record,pkg);
  info.textContent=result.status.toUpperCase()+' · '+result.reason+(result.finished?' · '+new Date(result.finished).toLocaleString():'');
  result.stages?.forEach((status,i)=>{
   const box=document.createElement('div'),label=document.createElement('b');
   label.className=status;label.textContent=status;
   box.append(['Inventory','Frontend','Tests','Browser'][i],label);rows.append(box);
  });
 }catch{if(id===index)info.textContent='Invalid report. Choose the original summary.json.'}
}
file.onchange=inspect;by('clearReport').onclick=()=>{file.value='';inspect()};
window.addEventListener('hashchange',navigate);
