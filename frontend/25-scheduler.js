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
