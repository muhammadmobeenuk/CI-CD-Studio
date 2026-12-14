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
