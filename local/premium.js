// UI reads history only on changes. A displayed run is never release authority.
function pSeries(rows,n,now=Date.now()){
 const day=t=>new Date(t).toISOString().slice(0,10);
 const bins=Array.from({length:n},(_,i)=>({date:day(now-(n-1-i)*86400000),pass:0,fail:0,other:0}));
 for(const row of rows){
  const t=Date.parse(row.started);
  if(!Number.isFinite(t)||t>now)continue;
  const b=bins.find(v=>v.date===day(t));
  if(b)b[row.state==='PASS'?'pass':row.state==='FAIL'?'fail':'other']++;
 }
 return bins;
}
function pCandidate(repo,runs){
 if(!repo?.ok||!/^[a-f0-9]{40}$/.test(repo.sha))return null;
 return runs.find(r=>r.sha===repo.sha&&r.branch===repo.branch&&r.profile==='full')||null;
}
function pRouteClose(){
 by('side').classList.remove('open');
 by('drawer').setAttribute('aria-expanded','false');
}
function premiumRoute(key){
 const a=by('side').querySelector('[data-tab="'+key+'"]');
 if(!a)return;
 by('pTitle').textContent=a.querySelector('span').textContent;
 by('pGroup').textContent=['repo','release','queue'].includes(key)?'DELIVERY':['overview','live','tests','history'].includes(key)?'WORKSPACE':'INFRASTRUCTURE';
 by('pShortcut').hidden=key==='settings';
 document.title=by('pTitle').textContent+' · RepX Studio';
 pRouteClose();
 window.scrollTo(0,0);
}
let pRows=[],pStamp='',pRequest=0,pReleaseSeq=0;
function pOpen(id){
 state.selectedJobId=id;
 location.hash='#tests';
}
function pDraw(){
 const series=pSeries(pRows,Number(by('pRange').value));
 const total=b=>b.pass+b.fail+b.other;
 const high=Math.max(1,...series.map(total));
 const count=series.reduce((s,b)=>s+total(b),0);
 const sum=k=>series.reduce((s,b)=>s+b[k],0);
 by('pStats').textContent=count+' runs · '+sum('pass')+' passed · '+sum('fail')+' failed · '+sum('other')+' other';
 const hint=count?'Select a day for details · latest 50 runs · UTC':'No runs recorded in this window · latest 50 runs';
 by('pDay').textContent=hint;
 const bars=by('pBars');bars.replaceChildren();
 const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag);
 for(const b of series){
  const txt=b.date+' · '+b.pass+' passed · '+b.fail+' failed · '+b.other+' other';
  const btn=el('button');btn.type='button';btn.title=txt;btn.setAttribute('aria-label',txt);
  btn.onclick=btn.onfocus=btn.onmouseenter=()=>{by('pDay').textContent=txt};
  const g=svg('svg');g.setAttribute('viewBox','0 0 32 128');g.setAttribute('preserveAspectRatio','none');g.setAttribute('aria-hidden','true');
  let y=103;
  for(const [key,color] of [['pass','#57e1ba'],['fail','#ff889b'],['other','#96aaff']]){
   if(!b[key])continue;
   const h=b[key]*98/high;y-=h;
   const rect=svg('rect');
   for(const [k,v] of Object.entries({x:3,y,width:26,height:h,rx:Math.min(4,h/3),fill:color}))rect.setAttribute(k,v);
   g.append(rect);
  }
  btn.append(g);
  if(series.length<=14||series.indexOf(b)%5===0){
   const label=el('span','pTick',b.date.slice(-2));btn.append(label);
  }
  bars.append(btn);
 }
 const list=by('pRuns');list.replaceChildren();
 if(!pRows.length)list.textContent='No runs yet. Choose a profile and use Check Now to begin.';
 for(const r of pRows.slice(0,5)){
  const btn=el('button','pRun');btn.type='button';btn.onclick=()=>pOpen(r.id);
  btn.append(el('strong','',r.branch||'No branch'),el('code','',r.sha?.slice(0,9)||'—'),el('span','pDuration',Number.isFinite(r.durationSeconds)?Math.round(r.durationSeconds)+'s':'—'),el('time','',fmtDate(r.started)),el('span',badgeClass(r.state),r.state||'Unknown'));list.append(btn);
 }
}
async function premiumOverview(d){
 const stats=d.efficiency;
 by('pSavings').textContent=(stats?stats.count+' reuses in 30 days · ~'+stats.minutes+' runtime minutes avoided (estimate)':'')+(d.archiveBytes?' · latest archive '+(d.archiveBytes/1048576).toFixed(1)+' MiB':'');
 const b=d.budget||{},limit=Number(b.dailyLimit),p=limit>0?Math.max(0,100*Number(b.dailyReserved||0)/limit):null;
 by('pPercent').textContent=p===null?'—':Math.round(p)+'%';
 by('pArc').setAttribute('stroke-dasharray',Math.min(100,p||0)+' 100');
 by('pArc').classList.toggle('warn',p>=80);
 by('pLeft').textContent=limit>0?Number(b.dailyRemaining||0).toFixed(3):'—';
 by('pCost').textContent=limit>0?Number(b.dailyReserved||0).toFixed(3)+' / '+limit+' reserved':'No daily cap set';
 const key=[d.latest?.id,d.latest?.state,d.activeJob?.id,d.activeJob?.state,Math.floor(Date.now()/60000)].join('/');
 if(key===pStamp)return;
 pStamp=key;const seq=++pRequest;
 try{
  const res=await get('/api/autopilot/history?limit=50&compact=1');
  if(seq!==pRequest)return;
  pRows=res.runs||[];pDraw();
 }catch{
  if(seq!==pRequest)return;
  pRows=[];pDraw();by('pRuns').textContent=by('pStats').textContent='History unavailable. Retry from Run history.';by('pDay').textContent='';
 }
}
async function premiumRelease(){
 const seq=++pReleaseSeq;
 const show=(id,t)=>{by(id).textContent=t};
 for(const id of ['pLookup','pPlan','pInspect'])by(id).disabled=true;
 for(const id of ['pBranch','pCommit','pClean','pProof','pMessage'])show(id,'');
 show('pCI','Check Backend CI for the displayed commit.');show('pBranch','Reading checkout…');
 try{
  const [data,history]=await Promise.all([get('/api/autopilot/overview'),get('/api/autopilot/history?limit=50&compact=1')]);
  if(seq!==pReleaseSeq)return;
  const repo=data.repo;
  if(!repo?.ok||!/^[0-9a-f]{40}$/.test(repo.sha)){show('pBranch','Select a trusted repository in Settings.');return}
  show('pBranch',repo.branch||'Detached HEAD');show('pCommit',repo.sha);
  show('pClean',repo.clean?'Clean checkout':'Local edits are outside this commit. Save them before verification.');
  const r=pCandidate(repo,history.runs||[]);
  show('pProof',r?'Latest Full run · '+r.state+' · '+fmtDate(r.started):'No matching Full run for this branch and commit in the last 50 runs.');
  if(r){
   by('pInspect').disabled=false;by('pInspect').onclick=()=>pOpen(r.id);
   if(repo.clean&&r.state==='PASS'&&repo.branch&&!['main','DETACHED'].includes(repo.branch)&&/^[a-f0-9-]{36}$/i.test(r.id)){
    const base=repo.branch==='expert'?'main':'expert';
    const prefix=['secondary','third'].includes(data.accountProfile)?'node autopilot/profiles.mjs '+data.accountProfile:'node autopilot/github.mjs';
    by('pPlan').disabled=false;
    by('pPlan').onclick=()=>copyText(prefix+' plan '+r.id+' '+base,by('pMessage'),'Copied read-only plan for '+base+'.');
   }
  }
  const look=by('pLookup');look.disabled=false;
  look.onclick=async()=>{
   look.disabled=true;show('pCI','Checking GitHub…');
   try{
    const g=await get('/api/autopilot/github-readiness');
    if(seq!==pReleaseSeq)return;
    if(g.sha!==repo.sha){show('pCI','Checkout changed. Refresh this page.');return}
    show('pCI',g.state==='none'?'No matching Backend CI run.':'Backend CI · '+g.state+' ');
    if(Number.isSafeInteger(g.id)){
     const link=el('a','','Open run');link.href='https://github.com/muhammadmobeenuk/RepX-AI/actions/runs/'+g.id;link.target='_blank';link.rel='noopener noreferrer';by('pCI').append(link);
    }
   }catch{if(seq===pReleaseSeq)show('pCI','Unavailable. Check GitHub CLI access and repository settings.')}
   finally{if(seq===pReleaseSeq)look.disabled=false}
  };
 }catch{if(seq===pReleaseSeq)show('pBranch','Checkout or history unavailable. Refresh to retry.')}
}
if(hasBrowserDom){
 by('pRange').onchange=pDraw;
 for(const [id,action] of [['pSetup','setup'],['pLaunch','start']]){
  by(id).onclick=()=>copyText('node autopilot/profiles.mjs '+by('pChoose').value+' '+action,by('pCommand'),'Copied '+action+' command. Run it in the Studio folder.');
 }
 if(by('pAccount').textContent!=='primary'){
  for(const id of ['stHookInstallBtn','stHookRemoveBtn','stHookRepairBtn'])if(by(id))by(id).hidden=true;
 }
 by('pRefresh').onclick=premiumRelease;
 by('drawer').onclick=()=>by('drawer').setAttribute('aria-expanded',String(by('side').classList.toggle('open')));
 by('side').onclick=pRouteClose;
 by('workspace').addEventListener('click',pRouteClose);
 const modal=by('pages'),input=by('pageQuery'),links=by('pageLinks');
 input.oninput=()=>{
  links.replaceChildren();
  for(const a of by('side').querySelectorAll('a')){
   const name=a.querySelector('span').textContent;
   if(!name.toLowerCase().includes(input.value.trim().toLowerCase()))continue;
   const link=el('a');link.href=a.hash;link.append(a.querySelector('svg').cloneNode(true),el('span','',name));link.onclick=()=>modal.close();links.append(link);
  }
  if(!links.childElementCount)links.textContent='No matching pages';
 };
 by('findPage').onclick=()=>{input.value='';input.oninput();modal.showModal();input.focus()};
 by('closePages').onclick=()=>modal.close();
 input.onkeydown=e=>{if(e.key==='Enter')links.querySelector('a')?.click()};
 document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();if(!modal.open)by('findPage').click()}
  if(e.key==='Escape')pRouteClose();
 });
}
