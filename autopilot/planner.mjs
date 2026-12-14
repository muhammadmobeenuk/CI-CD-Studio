import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {remote,git,identify} from './source.mjs';
const run=promisify(execFile);
const round=n=>Number(n.toFixed(6));

export function forecast(c,budget,rows=[]){
  const minutes=Number(c.maxMinutes), rate=Number(c.rate);
  if(!budget || ![budget.estimatedSpentToday,budget.estimatedAllocatedTotal,budget.maxRunsPerDay,budget.runsToday].every(n=>Number.isFinite(n)&&n>=0))return null;
  if(![minutes,rate,c.daily,c.units].every(x=>Number.isFinite(x)&&x>0))return null;
  const high=c.compute==='high'||(c.compute==='auto'&&c.profile!=='quick');
  const shape=c.shapeOverride||(high?'SHAPE_HIGHMEM':'SHAPE_STANDARD');
  const reserve=Math.ceil(rate*minutes/60*1.2*1e6)/1e6;
  if(!Number.isFinite(reserve)||reserve<=0)return null;
  const remaining=round(Math.max(0,Math.min(c.daily-budget.estimatedSpentToday,c.units-budget.estimatedAllocatedTotal)));
  const samples=rows.filter(r=>r.profile===c.profile && Number.isFinite(r.runtimeSeconds) && r.runtimeSeconds>0 && (r.actualShape||r.plan?.shape)===shape &&
    (r.plan?.accelerator||null)===(c.accelerator||null) && !!r.releaseChecks===(c.profile==='full'&&!!c.releaseChecks) &&
    (r.state==='PASS'||(r.state==='INCOMPLETE'&&r.profile!=='full'&&r.testFailures===0)))
    .slice(0,12).map(r=>r.runtimeSeconds).sort((a,b)=>a-b);
  const median=samples.length?(samples[Math.floor((samples.length-1)/2)]+samples[Math.floor(samples.length/2)])/2:null;
  const slots=Math.max(0,budget.maxRunsPerDay-budget.runsToday);
  const p90=samples.length>=5?samples[Math.ceil(samples.length*.9)-1]:null;
  const affordableMinutes=slots>0?Math.max(0,Math.min(180,Math.floor(remaining*60/(rate*1.2)))):0;
  return {shape,reserve,remaining,affordableMinutes,headroom:round(Math.max(0,remaining-reserve)),p90Minutes:p90?Math.ceil(p90/60):null,coveredRuns:Math.min(slots,Math.floor(remaining*1e6/Math.round(reserve*1e6))),
    samples:samples.length,typicalMinutes:median?Math.ceil(median/60):null,typicalUnits:median?round(median*rate/3600):null,
    shortfall:round(Math.max(0,reserve-remaining))};
}

export function workload(repo){
  try{
    const {head}=identify(repo);
    const pkg=JSON.parse(git(repo,['show',head+':package.json']));
    const gpu=typeof pkg.scripts?.['verify:gpu']==='string' && !!pkg.scripts['verify:gpu'].trim();
    return {sha:head,gpu};
  }catch{return null}
}

export function recommend(keys,hasTask){
  if(!hasTask)return null;
  const valid=keys.filter(k=>/^SHAPE_(STANDARD|HIGHMEM)\/[A-Za-z0-9_.-]+$/.test(k));
  for(const name of ['T4','L4','G4','A100']){
    for(const shape of ['STANDARD','HIGHMEM']){
      const k='SHAPE_'+shape+'/'+name;
      if(valid.includes(k))return k;
    }
  }
  return null;
}

export function decideGitHub(sha,runs,now=Date.now()){
  const same=runs.filter(r=>r.head_sha===sha && ['push','pull_request'].includes(r.event) &&
    r.head_repository?.full_name?.toLowerCase()===remote.toLowerCase() && Number.isSafeInteger(r.id))
    .sort((a,b)=>b.id-a.id);
  const active=same.find(r=>['queued','in_progress','requested','waiting','pending'].includes(r.status));
  const row=active||same[0];
  if(!row)return {state:'none',sha,hold:false};
  const age=now-Date.parse(row.updated_at);
  const recent=!active && row.status==='completed' && row.conclusion==='success' && age>=0 && age<21600000;
  return {sha,id:row.id,state:active?row.status:row.conclusion||'unknown',hold:!!(active||recent),
    url:'https://github.com/'+remote+'/actions/runs/'+row.id};
}

export async function githubFor(sha){
  if(!/^[a-f0-9]{40}$/.test(sha))throw Error('Missing commit');
  const {stdout}=await run('gh',['api','--hostname','github.com','repos/'+remote+'/actions/workflows/backend-ci.yml/runs?head_sha='+sha+'&per_page=100'],
    {encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:8*1024*1024,env:{...process.env,GH_PROMPT_DISABLED:'1'}});
  const data=JSON.parse(stdout);
  if(!Array.isArray(data.workflow_runs))throw Error('Invalid GitHub response');
  return decideGitHub(sha,data.workflow_runs);
}
