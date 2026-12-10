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

