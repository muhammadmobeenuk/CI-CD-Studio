// Bounded observational statistics. No external calls, inferred missing values, or control decisions.
const aiMedian=values=>{const v=[...values].sort((a,b)=>a-b);return v.length?(v[Math.floor((v.length-1)/2)]+v[Math.ceil((v.length-1)/2)])/2:null;};
const aiTime=v=>typeof v==='string'&&v.trim()?Date.parse(v):NaN;
const aiOutcomes=new Set(['success','failure','timed_out','startup_failure','cancelled','skipped','neutral','action_required','stale']);
const aiFailures=new Set(['failure','timed_out','startup_failure']);
const aiDuration=r=>{const start=aiTime(r.run_started_at),end=aiTime(r.updated_at);return Number.isFinite(start)&&Number.isFinite(end)&&end>=start?(end-start)/1000:null;};
export function analyticsComparisons(rows, observedAt){
 const anchor=aiTime(observedAt),groups=new Map(),identities=new Map(),conflicts=new Set();
 if(!Number.isFinite(anchor))return {groups:[],excluded:0,conflicts:0};
 for(const r of Array.isArray(rows)?rows:[]){if(!r||!Number.isSafeInteger(r.id)||r.id<=0||!Number.isSafeInteger(r.run_attempt)||(r.run_attempt)<=0)continue;const key=`${r.id}:${r.run_attempt}`,sig=JSON.stringify([r.workflow_id,r.name,r.head_branch,r.head_sha,r.status,r.conclusion,r.updated_at,r.run_started_at]);if(identities.has(key)&&identities.get(key).sig!==sig)conflicts.add(key);else identities.set(key,{sig,r});}
 const latest=new Map();for(const [key,{r}] of identities){const old=latest.get(r.id);if(!old||(r.run_attempt)>(old.r.run_attempt))latest.set(r.id,{key,r});}
 let excluded=0;for(const {key,r} of latest.values()){
  const t=aiTime(r.updated_at),name=typeof r.name==='string'&&r.name.trim()?r.name:null,branch=typeof r.head_branch==='string'&&r.head_branch.trim()?r.head_branch:null,id=Number.isSafeInteger(r.workflow_id)&&r.workflow_id>0?r.workflow_id:null;
  if(conflicts.has(key)||r.status!=='completed'||!aiOutcomes.has(r.conclusion)||!Number.isFinite(t)||t>anchor||!branch||(!id&&!name)){excluded++;continue;}
  const k=JSON.stringify([id===null?'label':'id',id??name,branch]);if(!groups.has(k))groups.set(k,{name:name??`Workflow ${id}`,id,branch,rows:[]});groups.get(k).rows.push({...r,t});
 }
 const results=[...groups.values()].map(g=>{
  const sorted=g.rows.sort((a,b)=>a.t-b.t||a.id-b.id),n=Math.floor(sorted.length/2),earlier=sorted.slice(sorted.length-2*n,sorted.length-n),recent=sorted.slice(-n),stats=rr=>{const timed=rr.filter(r=>r.conclusion==='success').map(aiDuration).filter(Number.isFinite);return {n:rr.length,success:rr.filter(r=>r.conclusion==='success').length,failed:rr.filter(r=>aiFailures.has(r.conclusion)).length,other:rr.filter(r=>r.conclusion!=='success'&&!aiFailures.has(r.conclusion)).length,timed:timed.length,median:aiMedian(timed),first:rr[0]?.updated_at??null,last:rr.at(-1)?.updated_at??null};};
  const a=stats(earlier),b=stats(n?recent:[]),comparable=n>=4&&earlier.at(-1).t<recent[0].t,delta=comparable?100*(b.success-a.success)/n:null,durationDelta=comparable&&a.timed>=3&&b.timed>=3&&a.median>0?100*(b.median-a.median)/a.median:null;
  const candidate=sorted.at(-1),prior=sorted.slice(0,-1).filter(r=>r.conclusion==='success'&&r.t<candidate.t).map(aiDuration).filter(Number.isFinite),m=aiMedian(prior),mad=m===null?null:aiMedian(prior.map(x=>Math.abs(x-m))),actual=candidate.conclusion==='success'?aiDuration(candidate):null;
  const anomaly=prior.length>=6&&mad>0&&actual!==null?{runId:candidate.id,attempt:candidate.run_attempt,n:prior.length,actual,median:m,score:(actual-m)/(1.4826*mad),slow:(actual-m)/(1.4826*mad)>3.5&&actual>=m*1.2}:null;
  return {name:g.name,id:g.id,branch:g.branch,total:sorted.length,earlier:a,recent:b,comparable,delta,durationDelta,anomaly};
 }).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name)||a.branch.localeCompare(b.branch));
 return {groups:results,excluded,conflicts:conflicts.size};
}
export function analyticsResourceTrend(points,key,observedAt){
 const threshold=85,anchor=aiTime(observedAt),unavailable=(reason,n=0,span=0)=>({state:'unavailable',reason,n,span,threshold});
 if(!['cpu','memory','vmCpu'].includes(key)||!Number.isFinite(anchor))return unavailable('Observation unavailable.');
 const rows=(Array.isArray(points)?points:[]).slice(-60);if(!rows.length)return unavailable('No measured samples.');
 const map=new Map();for(const p of rows){const t=aiTime(p?.at),v=p?.[key];if(!Number.isFinite(t)||t>anchor)return unavailable('Invalid or future sample timestamp.');if(map.has(t)&&!Object.is(map.get(t),v))return unavailable('Conflicting duplicate timestamps.');map.set(t,v);}
 const ordered=[...map].sort((a,b)=>a[0]-b[0]),valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100;
 const latest=ordered.at(-1);if(anchor-latest[0]>45000||!valid(latest[1]))return unavailable('Latest sample is missing or too old.');
 // Use only the continuous valid tail; never bridge unavailable observations or collector gaps.
 const tail=[latest];for(let i=ordered.length-2;i>=0;i--){const p=ordered[i];if(!valid(p[1])||tail[0][0]-p[0]>45000)break;tail.unshift(p);}
 const n=tail.length,span=(latest[0]-tail[0][0])/60000,current=latest[1];if(n<8||span<2)return {...unavailable(current>=threshold?'Latest measurement at or above advisory threshold; insufficient trend evidence.':'Need at least 8 continuous samples spanning 2 minutes.',n,span),current,at:new Date(latest[0]).toISOString()};
 const xs=tail.map(p=>(p[0]-latest[0])/60000),ys=tail.map(p=>p[1]),mx=xs.reduce((a,b)=>a+b,0)/n,my=ys.reduce((a,b)=>a+b,0)/n,sxx=xs.reduce((a,x)=>a+(x-mx)**2,0),syy=ys.reduce((a,y)=>a+(y-my)**2,0),sxy=xs.reduce((a,x,i)=>a+(x-mx)*(ys[i]-my),0),slope=sxy/sxx,intercept=my-slope*mx,sse=ys.reduce((a,y,i)=>a+(y-intercept-slope*xs[i])**2,0),r2=syy===0?null:Math.max(0,Math.min(1,1-sse/syy)),rmse=Math.sqrt(sse/n),horizon=Math.min(5,span),projection=current+slope*horizon;
 const base={n,span,current,slope,r2,rmse,horizon,threshold,at:new Date(latest[0]).toISOString()};
 if(current>=threshold)return {...base,state:'above',reason:'Latest measured value is at or above the advisory threshold.'};
 if(r2===null||r2<.6||Math.abs(slope)<.1||Math.abs(current-intercept)>Math.max(2,2*rmse)||projection<0||projection>100)return {...base,state:'weak',reason:'No defensible short-horizon projection from this sample.'};
 const crossing=slope>0?(threshold-current)/slope:null;
 return {...base,state:'scenario',projection,crossing:crossing!==null&&crossing<=horizon?crossing:null,reason:'Conditional linear continuation; not a probability or capacity guarantee.'};
}
