const opPut=(id,v)=>{const node=by('op'+id);if(node.textContent!==String(v))node.textContent=v};
function opClock(s){
 if(!Number.isFinite(s)||s<0)return '—';
 return s<60?Math.floor(s)+'s':Math.floor(s/60)+'m '+String(Math.floor(s%60)).padStart(2,'0')+'s';
}
function opSvg(tag,attrs){
 const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
 for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
 return node;
}
function opGeometry(rows){
 const data=rows.filter(x=>Number.isFinite(Date.parse(x.at))&&Number.isFinite(x.done)&&x.done>=0).slice(-100);
 if(data.length<2)return [];
 const first=Date.parse(data[0].at),elapsed=Date.parse(data.at(-1).at)-first;
 if(elapsed<=0)return [];
 const top=Math.max(1,...data.map(x=>x.done));
 return data.map(x=>({x:6+588*(Date.parse(x.at)-first)/elapsed,y:134-122*x.done/top,...x}));
}
function opPlot(rows){
 const root=by('opPlot'),axis=by('opAxis');root.replaceChildren();axis.replaceChildren();
 const pts=opGeometry(rows);
 if(!pts.length){root.append(el('p','opEmpty','The trend appears after two live test samples.'));return}
 const svg=opSvg('svg',{viewBox:'0 0 600 146',preserveAspectRatio:'none',role:'img','aria-label':'Cumulative tests completed from '+pts[0].done+' to '+pts.at(-1).done});
 const defs=opSvg('defs',{}),g=opSvg('linearGradient',{id:'opShade',x1:0,x2:0,y1:0,y2:1});
 for(const [offset,opacity] of [[0,.36],[1,.01]])g.append(opSvg('stop',{offset,'stop-color':'#54efd3','stop-opacity':opacity}));
 defs.append(g);svg.append(defs);
 const d=pts.map((p,i)=>(i?'L':'M')+p.x+' '+p.y).join(' ');
 svg.append(opSvg('path',{d:d+' L594 140 H6 Z',fill:'url(#opShade)'}),opSvg('path',{d,stroke:'#5de8cc','stroke-width':2.8,'stroke-linejoin':'round',fill:'none','vector-effect':'non-scaling-stroke'}));
 const last=pts.at(-1);svg.append(opSvg('circle',{cx:last.x,cy:last.y,r:4.5,fill:'#bafcec'}));
 const show=p=>opPut('Caption',new Date(p.at).toLocaleTimeString()+' · '+p.done+' completed · '+p.failed+' failed');
 for(const p of pts){
  const hit=opSvg('rect',{x:p.x-5,y:0,width:Math.max(10,600/pts.length),height:146,fill:'transparent'});
  hit.onpointerenter=()=>show(p);svg.append(hit);
 }
 root.append(svg);show(last);
 const slider=el('input');slider.type='range';slider.min=0;slider.max=pts.length-1;slider.value=slider.max;
 slider.setAttribute('aria-label','Inspect test sample');slider.oninput=()=>show(pts[Number(slider.value)]);
 axis.append(el('span','',new Date(pts[0].at).toLocaleTimeString()),slider,el('span','',new Date(last.at).toLocaleTimeString()));
}
let opPlotKey='';
function renderSignals(data){
 const h=data.health||{},t=data.telemetry||{},j=data.job||{},live=j.state==='RUNNING',p=t.pulse;
 const counts=!live&&j.tests?.total?j.tests:null;
 const label=h.label||(live?'Awaiting signal':'Idle');
 by('opBanner').dataset.level=h.level||'neutral';
 opPut('State',label);opPut('Explanation',h.message||'Owner diagnostics are unavailable.');
 opPut('Local',live?opClock(h.local):'—');opPut('Remote',live&&t.stage===7?opClock(h.remote):'—');
 opPut('LocalSub',live?'Last local signal · '+(t.version||'Unknown version'):'No active job');
 opPut('RemoteSub',live&&t.stage===7?'Reporter sample · runtime '+(Number.isFinite(h.runtimeSignalAge)?opClock(h.runtimeSignalAge)+' ago':'unconfirmed'):'Provider observation');
 if(live&&t.stage!==7)opPut('Remote',opClock(h.runtimeSignalAge));
 if(live&&h.runtimeSignalState==='NOT_LISTED')opPut('RemoteSub','Not listed · cleanup unconfirmed');
 opPut('Stage',live?opClock(h.stage):opClock(j.durationSeconds));
 opPut('StageSub',live&&t.stage?'Stage '+t.stage+' · '+opClock(h.cap)+' limit':'Total duration');
 opPut('Retry',live?t.retries??'—':'—');
 opPut('Source',counts?'Reported totals':p?'Preliminary':'No live sample');
 opPut('Done',counts?.total??p?.done??'—');opPut('Passed',counts?.passed??p?.passed??'—');
 opPut('Failed',counts?.failed??p?.failed??'—');opPut('Files',p?.files??'—');
 const key=[j.id,t.samples?.at(-1)?.at].join('/');
 if(key!==opPlotKey){
  opPlotKey=key;opPut('Caption','Live counts are provisional. The final report determines acceptance.');
  opPlot(t.samples||[]);
 }
 const timings=(j.stages||[]).filter(x=>Number.isFinite(x.durationSeconds)&&x.durationSeconds>0).sort((a,b)=>b.durationSeconds-a.durationSeconds).slice(0,5);
 const bars=by('opStageBars');bars.replaceChildren();
 for(const x of timings){
  const row=el('div','opTiming'),meter=el('progress');meter.max=timings[0].durationSeconds;meter.value=x.durationSeconds;
  meter.setAttribute('aria-label',x.name);row.append(el('span','',x.name),el('b','',opClock(x.durationSeconds)),meter);bars.append(row);
 }
 opPut('TimingHint',timings.length?'Longest completed stages · relative time':'Waiting for the first measured stage.');
 const checkpoints=by('opCheckpoints');checkpoints.replaceChildren();
 for(const cp of (Array.isArray(t.checkpoints)?t.checkpoints:[])){
  const row=el('tr');for(const v of [cp.stageId,cp.state,cp.source||cp.result||'Awaiting evidence',cp.at?fmtDate(cp.at):'—'])row.append(el('td','',v));checkpoints.append(row);
 }
 if(!checkpoints.children.length){const row=el('tr'),cell=el('td','','No checkpoint observations for this job.');cell.colSpan=4;row.append(cell);checkpoints.append(row)}
 const note=[label,'Local lock '+(h.locked?'present':'absent'),'Pending runtime '+(h.pending?'yes':'no'),'Budget held '+(h.reserved?'yes':'no'),'Last log '+(t.updated?fmtDate(t.updated):'unavailable')].join(' · ');
 opPut('Review',note);
 by('opBrief').onclick=()=>copyText(['RepX Studio '+by('pAccount').textContent,j.id,j.sha,j.phase,j.state,note,h.message].filter(Boolean).join('\n').slice(0,760),by('opHint'),'Copied diagnostic summary.');
}
let opLoading=false;
async function refreshProfiles(){
 if(opLoading)return;opLoading=true;
 try{
  const {accounts}=await get('/api/studio/profiles');
  const deck=by('opProfiles'),body=by('opRows');deck.replaceChildren();body.replaceChildren();
  opPut('Summary',accounts.filter(a=>a.configured).length+' configured · '+accounts.filter(a=>a.health?.locked).length+' locked · '+accounts.filter(a=>a.health?.level==='warn').length+' to review');
  for(const a of accounts){
   const title=a.name[0].toUpperCase()+a.name.slice(1),h=a.health||{};
   const card=el('section','opProfile'),head=el('div','pRow'),meter=el('progress');
   head.append(el('h3','',title),el('span','opTag',a.current?'This console':'Port '+a.port));
   const enough=Number.isFinite(a.limit)&&a.limit>0&&Number.isFinite(a.used)&&a.used>=0;
   meter.max=enough?a.limit:1;if(enough)meter.value=Math.min(a.limit,a.used);else meter.hidden=true;
   meter.setAttribute('aria-label',title+' configured daily estimate');
   const desktop=a.desktop||{},status=desktop.server==='MATCH'?(desktop.managed?'Managed · '+desktop.supervisor:'Online · unmanaged'):desktop.server==='STOPPED'?(desktop.supervisor==='INTERRUPTED'?'Interrupted':'Offline'):desktop.server||'Unknown';
   const signal=el('div','opAccountSignal');signal.dataset.level=desktop.server==='MATCH'&&desktop.supervisor!=='HEARTBEAT_STALE'?'good':desktop.server==='STOPPED'?'neutral':'warn';
   signal.append(el('span','opDot'),el('span','',status));
   card.append(head,signal,el('strong','',a.error?'Unavailable':!a.configured?'Not configured':enough?a.used.toFixed(3)+' / '+a.limit:'Estimate unavailable'),meter,el('p','small','Estimated units · UTC day · not Google balance'));
   const facts=el('dl','opAccountFacts');
   const fact=(k,v)=>{facts.append(el('dt','',k),el('dd','',v))};
   fact('Daily headroom',Number.isFinite(a.remaining)?a.remaining.toFixed(3)+' units':'—');
   fact('60 min estimate',Number.isFinite(a.planned60)?a.planned60.toFixed(3)+' units':'—');
   fact('Plan headroom',Number.isFinite(a.remaining)&&Number.isFinite(a.planned60)?(a.remaining>=a.planned60?'Fits daily estimate':'Insufficient estimate'):'Unknown');
   fact('Google sign-in',a.error?'Unknown':a.credentialRecord?'Stored · not checked':'No stored record');
   fact('Supervisor heartbeat',desktop.managed&&Number.isFinite(desktop.heartbeatSeconds)?opClock(desktop.heartbeatSeconds)+' ago':'—');
   fact('Local admission',({LOCAL_IDLE:'Idle · review live account',REVIEW:'Review required',SETUP_REQUIRED:'Setup required',UNKNOWN:'Unknown'})[a.admission]||'Unknown');
   card.append(facts);
   if(!a.error){
    const commands=el('div','opAccountActions');
    const button=(label,cmd)=>{const b=el('button','btn btnSm',label);b.type='button';b.onclick=()=>copyText(cmd,by('opMessage'),title+' command copied.');commands.append(b);return b};
    const cli=a.name==='primary'?'node autopilot/cli.mjs':'node autopilot/profiles.mjs '+a.name;
    if(!a.configured)button('Copy setup',cli+' setup');
    if(desktop.server==='MATCH'){
     const link=el('a','btn btnSm','Open console');link.href='http://127.0.0.1:'+a.port+'/';link.target='_blank';link.rel='noopener noreferrer';commands.append(link);
    }else if(desktop.server==='STOPPED')button('Copy start','node local/lifecycle.mjs start '+a.name+' --open');
    else button('Copy status','node local/lifecycle.mjs status '+a.name);
    button('Copy diagnostics',a.name==='primary'?cli+' doctor --live':cli+' doctor-live');
    if(desktop.managed){
     const stop=button('Copy stop','node local/lifecycle.mjs stop '+a.name);stop.disabled=!desktop.safeToStop;
     const restart=button('Copy restart','node local/lifecycle.mjs restart '+a.name);restart.disabled=!desktop.safeToStop;
    }
    card.append(commands);
   }
   deck.append(card);
   const tr=el('tr');
   for(const value of [title,a.sha||'—',a.state==='RUNNING'&&!h.locked?'Unconfirmed':a.state||'—',a.configured?h.label:'—',a.error?'Unknown':h.reserved?'Held':'None',a.error?'Unknown':h.pending?'Pending':a.runtimeCount?a.runtimeCount+' tracked':'None',a.error?'Unknown':a.cleanup?a.cleanup+' unresolved':'None',status])tr.append(el('td','',value));
   body.append(tr);
  }
  const occupied=accounts.filter(a=>a.error||a.admission==='REVIEW');
  by('opAdmission').textContent=occupied.length?'Review required: '+occupied.map(a=>a.name).join(', ')+'. Do not start another verification.':'No active or unresolved profile state observed. Live authentication and provider inventory remain separate checks.';
  opPut('Checked','Updated '+new Date().toLocaleTimeString());
 }catch{opPut('Summary','Profile status unavailable');opPut('Checked','Refresh failed · previous data may be stale');by('opAdmission').textContent='Profile observations unavailable. Do not infer readiness.';by('opProfiles').replaceChildren();by('opRows').replaceChildren()}
 finally{opLoading=false}
}
if(hasBrowserDom){
 by('opReload').onclick=refreshProfiles;
 by('adaptive193').onchange=()=>{by('stWorkers').disabled=by('adaptive193').checked};
 by('opInspect').onclick=()=>{
  const profile=by('pAccount').textContent;
  copyText(profile==='primary'?'node autopilot/recovery.mjs':'node autopilot/profiles.mjs '+profile+' inspect',by('opHint'),'Inspection command copied.');
 };
 setInterval(()=>{if(!document.hidden&&['overview','accounts'].includes(resolveRoute()))refreshProfiles()},30000);
}

let reliabilityBusy=false,reliabilityLegacy=false;
function renderReliability(report){
 const rows=Array.isArray(report.checks)?report.checks:[];
 const attention=rows.filter(x=>['BLOCKED','REVIEW','REPAIRABLE','UNKNOWN'].includes(x.state)).length;
 by('relChecks').textContent=rows.length;
 by('relAttention').textContent=attention;
 by('relLockAge').textContent=Number.isFinite(report.lockAge)?opClock(report.lockAge):'—';
 by('relState').textContent=report.localRepair?.available?'Safe repair available':!report.ok?'Blocked':attention?'Review':'Checks clear';
 const tbody=by('relRows');tbody.replaceChildren();
 for(const row of rows){
  const tr=el('tr');const title=el('th','',row.name);title.scope='row';
  const td=el('td');const status=el('span','relStatus',row.state);status.dataset.state=row.state;td.append(status);
  tr.append(title,td,el('td','',row.detail));tbody.append(tr);
 }
 reliabilityLegacy=report.localRepair?.requiresLegacyConfirmation===true;
 by('relRepair').textContent=reliabilityLegacy?'Confirm legacy workers stopped & repair':'Apply safe local repair';
 by('relRepair').disabled=!report.localRepair?.available;
}
async function refreshReliability(){
 if(reliabilityBusy)return;reliabilityBusy=true;
 by('relRefresh').disabled=true;by('relRepair').disabled=true;
 try{renderReliability(await get('/api/autopilot/reliability'));by('relMessage').textContent='Local diagnostics observed '+new Date().toLocaleTimeString();}
 catch{by('relState').textContent='Unavailable';by('relMessage').textContent='Diagnostics could not be refreshed. Prior observations are not current.';by('relChecks').textContent='—';by('relAttention').textContent='—';by('relLockAge').textContent='—';by('relRows').replaceChildren();}
 finally{reliabilityBusy=false;by('relRefresh').disabled=false;}
}
if(hasBrowserDom){
 by('relRefresh').onclick=refreshReliability;
 by('opRecovery').addEventListener('toggle',()=>{if(by('opRecovery').open)refreshReliability()});
 by('relRepair').onclick=async()=>{
  if(reliabilityBusy)return;reliabilityBusy=true;by('relRepair').disabled=true;by('relRefresh').disabled=true;
  try{const result=await post('/api/autopilot/repair-local',{confirm:true,confirmLegacy:reliabilityLegacy});renderReliability(result.diagnostics);by('relMessage').textContent=result.changed?result.changes.join(' · '):result.reason||'No changes.';}
  catch(e){by('relMessage').textContent=e.message||'Repair blocked; refresh diagnostics.';}
  finally{reliabilityBusy=false;by('relRefresh').disabled=false;}
 };
}
