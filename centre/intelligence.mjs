import {createHash} from 'node:crypto';
import {availableParallelism,freemem,loadavg,totalmem} from 'node:os';
export const hash=x=>createHash('sha256').update(x).digest('hex');
export const median=a=>percentile(a,.5);
export function percentile(samples,p){
 const a=samples.filter(Number.isFinite).sort((x,y)=>x-y);
 return a.length?a[Math.max(0,Math.ceil(a.length*p)-1)]:null;
}
export function classify(message){
 const categories={SECURITY:/credential leak|secret exposure|isolation breach|unauthori[sz]ed/i,STALE:/stale|checkout moved/i,RESOURCE:/ENOMEM|heap out|ENOSPC|out of memory/i,INFRASTRUCTURE:/EPERM|ECONN|EAI_AGAIN|network|VM unavailable/i,TIMEOUT:/timed? ?out|timeout/i,DEPENDENCY:/lockfile|module not found|cannot find module|ERESOLVE/i,TYPE:/TS\d{4}|type error/i,CODE:/assert|expected|syntaxerror/i};
 return Object.keys(categories).find(k=>categories[k].test(message))||'UNKNOWN';
}
export function pressure(){
 const cores=availableParallelism(),free=freemem(),total=totalmem(),load=process.platform==='win32'?null:loadavg()[0]/cores;
 return {cores,freeGiB:+(free/2**30).toFixed(2),memory:Math.round(100*(1-free/total)),load:load===null?null:Math.round(load*100),
 workers:Math.max(0,Math.min(8,Math.ceil(cores*.65),Math.floor((free-512*2**20)/2**30))),constrained:free<1.5*2**30||load>1.2};
}
export function plan(gates,{busy,resources,vm=false,cloud=false,approved=false,remaining,estimate}){
 const seen=new Set();
 return gates.map(({id,needs=[],linux=false,remote=false})=>{
 if(!id||seen.has(id)||needs.some(x=>!seen.has(x)))throw Error('Invalid gate dependency');
 seen.add(id);
 const route=busy!==false?'HOLD':!linux&&!resources.constrained&&resources.workers>0?'LOCAL':vm?'VM':
 remote&&cloud&&approved&&Number.isFinite(estimate)&&estimate>0&&remaining>=estimate?'CLOUD_REVIEW':'BLOCKED';
 return {id,needs,route,required:true};
 });
}
export function recovery({job,owner,alive,events=[],cancel,pending,reservation,head,now=Date.now()}){
 const verdict=(state,completed=[])=>({state,completed,replay:false,release:false});
 if(!job)return verdict(pending||reservation||owner?'REVIEW':'IDLE');
 if(job.state!=='RUNNING')return verdict(pending||reservation||owner?'RECONCILE':'TERMINAL');
 if(cancel?.jobId===job.id)return verdict('CANCEL_PENDING');
 if(!owner||job.id!==owner.id||job.ownerPid!==owner.pid||alive===null)return verdict('UNKNOWN_OWNER');
 const age=now-Date.parse(owner.at);
 if(alive)return verdict(age>=0&&age<35000?'MONITOR':'CHECK_HEARTBEAT');
 if(!(age>=300000))return verdict('WAIT_FOR_OWNER');
 if(!job.sha||!head)return verdict('VERIFY_REVISION');
 if(head!==job.sha)return verdict('STALE');
 if(!job.runtime||reservation?.jobId!==job.id||reservation.runtimeId!==job.runtime||
 (pending&&(pending.jobId!==job.id||pending.runtime!==job.runtime)))return verdict('IDENTITY_CONFLICT');
 const stages=new Map();
 for(const e of events){
 if(e.sha!==job.sha||e.job!==job.id)return verdict('CHECKPOINT_CONFLICT');
 const prev=stages.get(e.stage);
 if(prev&&(prev.execution!==e.execution||prev.state==='COMPLETE'&&e.state!=='COMPLETE'))return verdict('CHECKPOINT_CONFLICT');
 stages.set(e.stage,e);
 }
 const completed=[];
 for(const e of stages.values()){
 if(e.state!=='COMPLETE')continue;
 const match=job.checkpoints?.some(c=>c.stageId===e.stage&&c.executionId===e.execution&&c.commit===head&&c.state==='COMPLETE');
 if(!match)return verdict('CHECKPOINT_CONFLICT');
 completed.push(e.stage);
 }
 return verdict(completed.length?'CHECKPOINTS_PRESERVED':'VERIFY_PROVIDER',completed);
}
export function metrics(rows){
 const finished=rows.filter(x=>['PASS','FAIL'].includes(x.state)),passed=finished.filter(x=>x.state==='PASS').length;
 const durations=finished.map(x=>x.seconds).filter(Number.isFinite);
 const failures={},open=new Map(),repair=[],outcomes=new Map();
 for(const x of [...rows].sort((a,b)=>a.at-b.at)){
 const scope=x.project+'|'+x.scope+'|'+x.route;
 if(x.state==='FAIL'){
 failures[x.failure]=(failures[x.failure]||0)+1;
 if(!open.has(scope))open.set(scope,x.at);
 }else if(x.state==='PASS'&&open.has(scope)){repair.push((x.at-open.get(scope))/1000);open.delete(scope)}
 if(x.sha&&['PASS','FAIL'].includes(x.state)){const k=scope+x.sha;if(!outcomes.has(k))outcomes.set(k,new Set());outcomes.get(k).add(x.state)}
 }
 return {samples:rows.length,passed,failed:finished.length-passed,incomplete:rows.length-finished.length,rate:finished.length?Math.round(passed*100/finished.length):null,
 durationSamples:durations.length,median:median(durations),p95:percentile(durations,.95),failures,
 inconsistent:[...outcomes.values()].filter(v=>v.size>1).length,recoveries:repair.length,meanRecoverySeconds:repair.length?Math.round(repair.reduce((a,b)=>a+b,0)/repair.length):null};
}
