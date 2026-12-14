const titles=["Mission Control", "Execution Centre", "Live Verification", "Agent Command Centre", "Repair Intelligence", "Approval Centre", "Repository Portfolio", "Repository Inspector", "Verification Profiles", "Test Explorer", "Coverage Intelligence", "Build Intelligence", "Infrastructure Centre", "Account Centre", "Cost Intelligence", "Smart Queue", "Incident Centre", "Recovery Centre", "Release Centre", "Archive Library", "Analytics Centre", "Security Centre", "Backup Centre", "Upgrade Centre", "Activity Centre", "Settings", "Notifications", "Diagnostics", "Onboarding", "Keyboard Command Palette"];
const $=s=>document.getElementById(s),groups={1:'Operations',4:'Antigravity',7:'Repositories',10:'Quality',13:'Resources',17:'Reliability',19:'Delivery',21:'Insights',24:'System'};
const icons=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M2 12h5l3-9 4 18 3-9h5','M4 20V9m8 11V3m8 17v-7','M4 6h16v13H4zM12 6V2M9 11v2m6-2v2','M12 3l9 4v5q0 6-9 10-9-4-9-10V7zM8 12l3 3 5-6','M5 4h14v16H5zM8 9h8M8 14h6'];
const esc=x=>String(x??'—').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const icon=i=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[i%icons.length]+'"/></svg>';
const link=(t,i)=>'<a href="#v'+(i+1)+'">'+icon(i)+esc(t)+'</a>';
$('nav').innerHTML=titles.map((t,i)=>(groups[i+1]?'<small>'+groups[i+1]+'</small>':'')+link(t,i)).join('');
let showIssues=false,data,page=0,q='',exportsData=[],loading=false;
const panel=(title,content)=>'<article><h2>'+esc(title)+'</h2>'+content+'</article>';
const text=s=>'<p>'+esc(s)+'</p>';
const route=(name,tab)=>'<a class="cta" href="/#'+tab+'">'+esc(name)+' ↗</a>';
const command=(title,s,cmd)=>panel(title,text(s)+'<code>'+esc(cmd)+'</code><button class="copy">Copy command</button>');
const cards=items=>'<div class="grid">'+items.map(([k,v])=>'<article><small>'+esc(k)+'</small><strong>'+esc(v)+'</strong></article>').join('')+'</div>';
const when=x=>new Date(x).toLocaleString('en-GB');
const fmt=x=>Number.isFinite(x)?Math.round(x*100)/100+' s':'—';
function table(title,headers,rows,empty='No observations in this period. Try a longer period or run local checks.'){
 const i=exportsData.push([headers,...rows])-1;
 return panel(title,rows.length?'<div class="scroll" tabindex="0"><table><thead><tr>'+headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td class="'+(['PASS','OK'].includes(c)?'good':['FAIL','BLOCKED'].includes(c)?'bad':['REVIEW','STALE','CANCELLED'].includes(c)?'warn':'')+'">'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div><div class="actions"><button data-export="'+i+'">CSV</button><button data-json="'+i+'">JSON</button></div>':text(empty));
}
function chart(title,values,colour='#40dfc5'){
 const a=values.filter(Number.isFinite).slice(0,60).reverse();
 if(!a.length)return panel(title,text('No measured samples yet. Missing readings are excluded.'));
 const max=Math.max(.01,...a),w=720/a.length;
 return panel(title,'<svg class="chart" role="img" aria-label="'+esc(title+' • '+a.join(', '))+'" viewBox="0 0 720 150" preserveAspectRatio="none">'+[15,75,135].map(y=>'<path d="M0 '+y+'H720" stroke="#334259" stroke-dasharray="5 5"/>').join('')+a.map((v,i)=>'<rect x="'+(w*i+2)+'" y="'+(140-130*v/max)+'" rx="3" width="'+Math.min(55,w-4)+'" height="'+Math.max(1,130*v/max)+'" fill="'+colour+'"><title>'+esc(v)+'</title></rect>').join('')+'</svg>'+text(a.length+' measured • oldest first • peak '+Math.max(...a)));
}
function supervisorPanel(d){
 const s=d.supervisor;
 if(!s)return panel('Supervisor',text('No managed profile observed on this port. Use the primary supervisor to check ownership.'));
 const good=s.managed&&s.supervisor==='RUNNING'&&s.heartbeatSeconds<=10;
 return panel('Supervisor · '+s.profile,'<div class="row"><strong class="'+(good?'good':'warn')+'">'+esc(s.supervisor)+'</strong><span>'+esc(s.server)+' · port '+esc(s.port)+'</span></div>'+
 text('Heartbeat '+fmt(s.heartbeatSeconds)+' • restarts '+(s.restarts??'unknown')+' • '+(s.safeToStop===true?'No work lock observed':'Check jobs before stopping'))+
 '<div class="actions"><button id="recheck">Check again</button><a href="#v28">Diagnostics</a><a href="#v17">Incidents</a></div>');
}
function installationPanel(d){
 const p=d.installation;
 if(!p)return panel('Upgrade history',text('No setup record for this profile. Run Setup-V21.cmd in a separately extracted package to inspect or upgrade.'));
 const list=['Inspect','Prepare','Migrate','Validate','Ready'];
 const idx=list.indexOf(p.step);
 return panel('Installation · '+p.step,text((p.at?when(p.at):'Time unknown')+' • '+(p.matching?'Current package':'Other or unknown build'))+
 '<ol class="rail">'+list.map((name,i)=>'<li class="'+(idx===i?'current':idx>i?'done':'')+'">'+(idx>i?'✓ ':i+1+' ')+name+'</li>').join('')+'</ol>'+
 (idx<0?text('Review setup output and preserve the backup. No automatic retry.'):'')+
 (p.checks||[]).map(c=>'<div class="row step"><span>'+esc(c.name)+'</span><b class="'+(c.ok?'good':'bad')+'">'+(c.ok?'Pass':'Review')+'</b></div>'+(c.name==='browser'&&c.environment?text('Python '+(c.environment.python||'—')+' • Playwright '+(c.environment.playwright||'—')+' • '+(c.environment.source||'unknown')+' • '+(c.code||'No diagnostic')+' • '+(c.layoutChecks??0)+' verified layouts'):'')).join(''));
}
function recoveryPanel(d){
 const p=d.recoveryPlan;if(!p)return panel('Recovery evidence',text('No recovery assessment available.'));
 const badge=p.severity==='CRITICAL'?'bad':p.severity==='WARNING'?'warn':'good';
 return panel('Recovery decision','<div class="recovery-heading"><span class="severity '+badge+'">'+esc(p.severity)+'</span><strong>'+esc(p.state.replaceAll('_',' '))+'</strong></div>'+text(p.next)+
 '<div class="rail recovery-rail"><span>01 · Inspect owner</span><span>02 · Match evidence</span><span>03 · Review only</span></div>'+text('Provider verification: not performed • Replay: disabled • Release: blocked'))+
 cards([['Local identity',p.evidence.replaceAll('_',' ')],['Completed observations',p.completed],['Provider verified','No']])+
 table('Checkpoint identity inspector',['Stage','State','Execution prefix','Code digest','Observed at'],(p.stages||[]).map(x=>[x.stage,x.state,x.execution,x.code,when(x.at)]),'No fully bound checkpoint observations.')+
 panel('Observed checkpoint timeline',(p.stages||[]).length?'<ol class="checkpoint-timeline">'+[...p.stages].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map(x=>'<li><span class="timeline-dot" aria-hidden="true"></span><strong>'+esc(x.stage)+'</strong><span>'+esc(x.state)+' · '+esc(when(x.at))+'</span></li>').join('')+'</ol>':text('No checkpoint timeline observed. No stages inferred.'))+table('Recovery decision history',['Observed','Decision','Acknowledged'],(d.recoveryHistory||[]).map(x=>[when(x.at),x.state,x.acknowledged?'Yes':'No']));
}
function render(){
 const n=Number(location.hash.slice(2))||1;
 if(!Number.isInteger(n)||!titles[n-1]){location.hash='v1';return}
 document.querySelectorAll('nav a').forEach((a,i)=>{if(i+1===n)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
 $('group').textContent=groups[Object.keys(groups).filter(x=>x<=n).slice(-1)[0]];
 $('title').textContent=titles[n-1];document.title=titles[n-1]+' | CI-CD-Studio';
 if(!data)return;
 exportsData=[];
 const d=data,days=$('period').value,m=d.periods[days],r=d.rows.filter(x=>x.at<=d.now&&x.at>=d.now-days*86400000),b=d.budget;
 $('status').textContent='Snapshot '+when(d.now)+' · '+r.length+' runs in '+days+' days · '+(d.truncated?'Limited history · ':'')+(d.unreadable?d.unreadable+' unreadable records':'Local data only');
 const gateStats=d.gateMetrics?.[days]||[];
 const failed=r.filter(x=>x.state==='FAIL'),issues=d.checks.filter(x=>['REPAIRABLE','BLOCKED','REVIEW','ACTIVE'].includes(x.state));
 const summary=()=>cards([['Pass rate',m.rate===null?'—':m.rate+'%'],['Passed / failed',m.passed+' / '+m.failed],['Other outcomes',m.incomplete],['P95 duration',fmt(m.p95)]]);
 const runs=(list=r)=>table('Run history',['Time','Project','Result','Scope','Duration','Revision'],list.slice(page*20,page*20+20).map(x=>[when(x.at),x.project,x.state,x.scope,fmt(x.seconds),x.sha?.slice(0,12)]))+(list.length>20?'<div class="actions"><button id="prev" '+(!page?'disabled':'')+'>Previous</button><span>Page '+(page+1)+'</span><button id="next" '+((page+1)*20>=list.length?'disabled':'')+'>Next</button></div>':'');
 const gates=r.flatMap(x=>x.stages.map(g=>({...g,project:x.project,run:x.id})));
 const checkTable=a=>table('Local checks',['Check','Status','Observation'],a.map(x=>[x.name,x.state,x.detail]),'No active local incidents recorded.');
 const tasks=()=>table('Manual handoffs',['Project','Task','State','Attempts','Verification'],d.tasks.map(x=>[x.project,x.id,x.state,x.attempts,x.evidence]),'No repair handoffs. Select a completed run in the CLI to generate a review brief.');
 const commands='node tools/centre.mjs ';
 let html='';
 switch(n){
 case 1:html=summary()+supervisorPanel(d)+panel('Execution status',text(d.decision.state+' • '+d.leases.length+' local leases • '+issues.length+' checks to review')+'<div class="actions">'+route('Open pipeline','live')+'<a href="#v18">Recovery</a><a href="#v29">Connect a project</a></div>')+chart('Recent duration · seconds',r.map(x=>x.seconds))+runs();break;
 case 2:html=command('Local-first route review','Read-only routing checks exact project gates and current resources. Remote adapters are not assumed available. No allocation or dispatch.',commands+'route <project>')+table('Latest recorded pipeline',['Gate','Outcome','Seconds'],(r[0]?.stages||[]).map(g=>[g.id,g.state,g.seconds]))+route('Execution controls','live');break;
 case 3:html=panel('Supervisor',text(d.decision.state)+'<div class="actions">'+route('Live progress and cancellation','live')+'</div>')+table('Checkpoints',['Stage','State','Time'],d.events?.filter(x=>x.stage).map(x=>[x.stage,x.state,x.at])||[]);break;
 case 4:html=command('Verify observed agent completion','Register the exact trusted checkout. Review the latest idle receipt, then authorize local verification using agent-verify PROJECT SHA RECEIPT --trust-local. No automatic cloud execution or delivery.',commands+'agent-review <project> <sha>')+command('Manual Antigravity handoff','Only a matching local result can generate a brief. Review before sending.',commands+'handoff <project> <run-id> [task-id]')+tasks()+table('Run identifiers',['Project','ID','SHA'],r.filter(x=>x.route==='LOCAL').map(x=>[x.project,x.id,x.sha]));break;
 case 5:html=cards([['Mixed results on same SHA',m.inconsistent],['Recovery intervals',m.recoveries],['Mean time to pass',fmt(m.meanRecoverySeconds)]])+table('Failure clusters',['Category','Frequency'],Object.entries(m.failures))+table('Repair evidence',['Gate','Category','Fingerprint','Location'],gates.filter(x=>x.fingerprint).map(g=>[g.id,g.failure,g.fingerprint,g.location]));break;
 case 6:html=command('Verify exact local evidence','Checks the current revision, mandatory gate order, dependency key and runtime identity. Older evidence must be rerun.',commands+'evidence <project>')+panel('Review required',text('Local results cannot grant delivery authority. Open the release checklist for independent evidence review.')+route('Review release','release'))+tasks();break;
 case 7:case 16:html=table(n===7?'Registered projects':'Dependency order',['Order','Project','Requires','Runs','Passed'],d.projects.map((p,i)=>[i+1,p.id,JSON.parse(p.deps).join(', ')||'—',r.filter(x=>x.project===p.id).length,r.filter(x=>x.project===p.id&&x.state==='PASS').length]),'No registered projects. Open Onboarding to register a local checkout.')+route('Open local queue','queue');break;
 case 8:case 9:html=command(n===8?'Inspect exact revision':'Review mandatory gates and worker target','Show worktree count, upstream divergence, changed files, lock digest and ordered gates.',commands+'plan <project>')+route('Repository settings','repo');break;
 case 10:html='<input id="query" placeholder="Find stage or project" aria-label="Filter stages" value="'+esc(q)+'">'+table('Gate results',['Project','Stage','Outcome','Duration'],gates.filter(g=>(g.project+' '+g.id).toLowerCase().includes(q.toLowerCase())).slice(0,100).map(g=>[g.project,g.id,g.state,fmt(g.seconds)]))+route('Test detail','tests');break;
 case 11:case 12:html=chart(n===11?'Coverage · measured lines %':'Build output · bytes',r.map(x=>n===11?x.coverage:x.buildBytes))+table('Recorded measurements',['Project','Run','Value'],r.filter(x=>Number.isFinite(n===11?x.coverage:x.buildBytes)).map(x=>[x.project,x.id,n===11?x.coverage:x.buildBytes]));break;
 case 13:html=supervisorPanel(d)+cards([['Free RAM',d.resources.freeGiB+' GiB'],['Memory used',d.resources.memory+'%'],['CPU threads',d.resources.cores],['Worker target',d.resources.workers]])+chart('Memory at local start · %',r.map(x=>x.memory))+chart('Load per core at start · %',r.map(x=>x.load),'#76aaff');break;
 case 14:html=panel('Selected profile',text(d.profile+' • '+(b.configured?'Automation enabled':'Automation disabled')+' • live authentication requires doctor --live')+route('Account controls','accounts'));break;
 case 15:html=cards([['Spent today',b.spent],['Remaining units',b.remaining],['Held',b.held??'—'],['Full runs · estimate',d.forecast??'—']])+text('Local UTC estimates. Forecast uses median successful full cloud usage. Provider balance may differ.')+chart('Estimated compute units',r.map(x=>x.units),'#80adff');break;
 case 17:html=panel('Incident review',text(issues.length+' checks need attention. Open recovery for job ownership and reservation details.')+'<div class="actions"><a href="#v18">Review recovery</a><a href="#v24">Upgrade record</a></div>')+checkTable(issues)+runs(failed);break;
 case 27:html=checkTable(issues)+table('Recently recorded events',['Time','Kind'],d.audit.slice(0,8).map(x=>[when(x.at),x.kind]));break;
 case 18:html=recoveryPanel(d)+command('Review and acknowledge exact evidence','Review only; no provider mutation or replay. Confirm the printed token with recovery-plan --confirm TOKEN.',commands+'recovery-plan')+command(d.decision.state,'Replay disabled. Corroborated checkpoints '+(d.decision.completed.join(', ')||'none')+'. Journal the decision before recovery.',commands+'review')+command('Reservation preview','For an already cancelled job with an unresolved CPU reservation and confirmed shutdown. This prints a projection only.',commands+'settlement')+checkTable(d.checks)+route('Recovery controls','accounts');break;
 case 19:html=command('Verify complete evidence','Review-only; does not approve or deliver the revision.',commands+'evidence <project>')+command('Prepare a local draft','Use the latest clean local run. No remote delivery.',commands+'draft <project> <run-id>')+panel('Delivery requires independent approval',text('Check exact revision, complete gates, artifact identity and authorization before delivery.')+route('Release checklist','release'))+runs();break;
 case 20:html=cards([['Local archive lookups',d.cache?.total??0],['Verified cache hits',d.cache?.hits??0]])+command('Local ZIP cache','Inspect tracked content for secrets before creating a private local archive.',commands+'archive <project> <sha> --reviewed-source')+table('Evidence index',['Run','Revision','Scope','Result'],r.map(x=>[x.id,x.sha,x.scope,x.state]))+route('Job reports','history');break;
 case 21:html=summary()+table('Gate latency intelligence',['Project','Scope','Route','Gate','Passed','Failed','Other','Timed passes','P50','P95'],gateStats.map(x=>[x.project,x.scope,x.route,x.gate,x.pass,x.fail,x.other,x.samples,fmt(x.p50),fmt(x.p95)]),'No comparable measured stages yet. Each project, scope and route is kept separate.')+cards([['Median',fmt(m.median)],['Duration samples',m.durationSamples],['Mean recovery',fmt(m.meanRecoverySeconds)]])+chart('Duration · seconds',r.map(x=>x.seconds))+table('Environment comparison',['Environment','Runs','Passed','Failed'],['LOCAL','CLOUD'].map(k=>[k,r.filter(x=>x.route===k).length,r.filter(x=>x.route===k&&x.state==='PASS').length,failed.filter(x=>x.route===k).length]));break;
 case 22:html=command('Check local audit chain','Check SQLite integrity and the ordered event hashes. Verify the publisher separately with a trusted public key.',commands+'audit')+checkTable(d.checks);break;
 case 23:html=command('Create a verified snapshot','Covers the command centre database only. Store the printed hash separately.',commands+'backup')+table('Snapshots',['Backup file'],d.backups.map(x=>[x]));break;
 case 24:html=installationPanel(d)+supervisorPanel(d)+command('Complete installation in one workflow','Review trusted scripts, migrate if necessary, validate and start the exact installed version.','node tools/setup.mjs complete')+command('Guarded supervisor migration','Finish active jobs and pause independent launchers. Review the exact old supervisor before confirmation.','node tools/setup.mjs migrate')+command('Installed '+d.version,'Use a separately extracted package for a controlled upgrade. Read START-HERE.md before applying.', 'node tools/upgrade-preflight.mjs');break;
 case 25:html=table('Audit trail',['Time','Event','Digest'],d.audit.map(x=>[when(x.at),x.kind,x.digest]));break;
 case 26:html=panel('Profile preferences',text('This view uses the active local profile. Change execution settings in Studio.')+route('Manage settings','settings'));break;
 case 28:html=supervisorPanel(d)+command('Isolated browser environment','Checks the dedicated Python environment and pinned Playwright version. Does not install dependencies.','node tools/setup.mjs environment')+panel('Filter checks','<button id="issues">'+(showIssues?'Show all checks':'Show issues only')+'</button>')+checkTable(showIssues?issues:d.checks)+command('Offline diagnostics','For local configuration and release checks.','node autopilot/cli.mjs doctor');break;
 case 29:html=command('1 · Register a trusted checkout','Review the repository first. Registration reads local Git metadata.',commands+'register repx "D:\\WorkStation\\RepX-AI"')+command('2 · Review gates','Copy the full SHA from this plan.',commands+'plan repx')+command('3 · Run locally','Executes trusted project code with your user permissions. Review scripts before starting.',commands+'run repx <sha> --trust-local');break;
 case 30:html=panel('Keyboard shortcuts',text('Ctrl K to search. Escape closes the palette. Tab navigates controls.')+'<button id="open">Find a view</button>');break;
 }
 $('view').innerHTML=html;
}
function match(){ $('matches').innerHTML=titles.map((t,i)=>t.toLowerCase().includes($('filter').value.toLowerCase())?link(t,i):'').join('')||text('No matching view') }
function search(){ $('filter').value='';match();$('palette').showModal();$('filter').focus() }
$('filter').oninput=match;$('matches').onclick=()=> $('palette').close();$('close').onclick=()=>$('palette').close();$('search').onclick=search;
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search()}});
$('view').oninput=e=>{if(e.target.id==='query'){q=e.target.value;render();$('query').focus()}};
$('view').onclick=async e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.id==='recheck'){b.disabled=true;await refresh();return}
 if(b.id==='issues'){showIssues=!showIssues;render();$('issues').focus();return}
 if(b.id==='open')search();
 if(b.id==='prev'||b.id==='next'){page+=b.id==='prev'?-1:1;render()}
 if(b.classList.contains('copy')){try{await navigator.clipboard.writeText(b.previousElementSibling.textContent);b.textContent='Copied'}catch{b.textContent='Select text above'}}
 if('export'in b.dataset||'json'in b.dataset){
 const json='json'in b.dataset,rows=exportsData[b.dataset.json??b.dataset.export];
 const payload=json?JSON.stringify(rows):rows.map(row=>row.map(v=>'"'+String(v??'').replace(/^([\s=+@-])/,"'$1").replace(/"/g,'""')+'"').join(',')).join('\r\n');
 const a=document.createElement('a');a.download='repx-report.'+(json?'json':'csv');a.href=URL.createObjectURL(new Blob([payload]));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
};
async function refresh(){
 if(loading)return;loading=true;$('refresh').disabled=true;
 try{
 const res=await fetch('/api/centre',{headers:{'X-RepX-Monitor':'1'},signal:AbortSignal.timeout?.(15000)});
 if(!res.ok)throw Error();
 data=await res.json();$('version').textContent='V'+data.version+' · '+data.profile;page=0;render()
 }catch{data=null;$('view').replaceChildren();$('status').textContent='Unable to read local state. Run node autopilot/cli.mjs doctor and refresh.'}
 finally{loading=false;$('refresh').disabled=false}
}
$('period').onchange=()=>{page=0;render()};$('refresh').onclick=refresh;
window.onhashchange=()=>{page=0;render();$('content').focus();window.scrollTo(0,0);document.querySelector?.('nav a[aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'})};
render();refresh();
