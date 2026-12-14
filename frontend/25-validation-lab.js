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
