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

