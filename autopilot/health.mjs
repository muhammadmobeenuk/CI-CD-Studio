import {readState} from './state-io.mjs';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {home} from './account.mjs';
import {profileLayout} from './profile-layout.mjs';
import {readLedgerFile} from './budget.mjs';
export function age(at,now){
 const delta=now-Date.parse(at);
 return Number.isFinite(delta)&&delta>=0?Math.floor(delta/1000):null;
}
export function health(job,owner,locked,pending,reserved,now=Date.now(),cancel=null){
 const running=job?.state==='RUNNING';
 const local=owner?.id&&owner.id===job?.id?age(owner.at,now):null;
 const cancellation=cancel?.jobId===job?.id?age(cancel?.at,now):null;
 const runtimeSignalAge=age(job?.runtimeSignal?.at,now);
 const remote=age(job?.pulse?.at,now), stage=age(job?.stageSince,now);
 const idle=age(job?.updated||job?.started,now);
 const countAge=age(job?.lastCountAt,now);
 const cap=({3:1500,7:1500,12:120,13:120})[job?.stageNo]||900;
 const result=(level,label,message)=>({level,label,message,local,remote,stage,idle,cap,countAge,cancellation,runtimeSignalAge,runtimeSignalState:job?.runtimeSignal?.state||null,locked:!!locked,reserved:!!reserved,pending:!!pending});
 if(!running){
  if(pending||reserved||locked)return result('warn','Review state','Check the owner, runtime and reservation before starting another run.');
  return result('neutral',job?'Run ended':'Ready','No active verification lock.');
 }
 if(cancellation!==null&&cancellation>=120)return result('warn','Cancellation overdue','Cancellation is not confirmed. Do not restart or release the reservation; inspect runtime cleanup.');
 if(!locked||owner&&owner.id!==job.id)return result('warn','State mismatch','A saved run has no matching lock or owner. Check its process before recovery.');
 if(owner&&!(local!==null&&local<35))return result('warn','Owner silent','Local heartbeat is overdue. Check the owner process before taking action.');
 if(stage!==null&&stage>cap+10)return result('warn','Stage overdue','Stage exceeded its time limit. Check the run and runtime before retrying.');
 if(!owner)return result('warn','Owner unknown','This record has no owner heartbeat. Older Studio versions cannot confirm activity.');
 if(job?.runtimeSignal?.state==='NOT_LISTED')return result('warn','Runtime not listed','Provider inventory did not contain this runtime. Do not assume it was safely released.');
 if(job.stageNo===7){
  if(remote!==null&&remote<60){
   if(countAge!==null&&countAge>180)return result('warn','Tests quiet','The reporter is online but counts have not moved for three minutes.');
   return result('good','Reporter online','Preliminary test counts. Acceptance requires the final verification report.');
  }
  if((stage||0)>90)return result('warn','Signal delayed','No fresh test sample. Tests may still be running. Check the runtime before cancelling.');
  return result('neutral','Awaiting tests','Waiting for the first Vitest sample.');
 }
 if(idle!==null&&idle>300)return result('warn','No new log','Local owner is responding. No stage update in five minutes.');
 return result('good','Owner online','The local verification process is responding.');
}
function json(dir,name){
 const file=join(dir,name+'.json');
 return readState(file);
}
export function accounts(){
 const base=join(process.env.LOCALAPPDATA||homedir(),'RepX-Studio-Automation');
 const active=process.env.REPX_STUDIO_PROFILE||'primary';
 return ['primary','secondary','third'].map((name,i)=>{
  const layout=profileLayout(name);
  const dir=name===active?home:layout.home;
  const row={name,port:layout.port,current:name===active};
  try{
   const c=json(dir,'config'),b=readLedgerFile(dir),j=json(dir,'latest'),pending=json(dir,'pending');
   const today=new Date().toISOString().slice(0,10);
   const limit=Number.isFinite(c?.daily)&&c.daily>0?c.daily:null;
   const used=b?b.day===today?b.spent:0:null;
   const rate=Number.isFinite(c?.rate)&&c.rate>0?c.rate:null;
   const remaining=limit!==null&&used!==null?Math.max(0,limit-used):null;
   const cleanup=b?.failedCleanups?.length||0, runtimeCount=b?.activeRuntimes?.length||0;
   return {...row,configured:!!c?.enabled,limit,used,remaining,rate,
    credentialRecord:existsSync(join(dir,'account.json')),auth:'NOT_CHECKED',
    runtimeCount,cleanup,ledgerPresent:!!b,
    planned60:rate===null?null:Math.ceil(rate*1.2*1e6)/1e6,
    admission:cleanup||runtimeCount||pending||b?.activeReservation||existsSync(join(dir,'running'))||j?.state==='RUNNING'?'REVIEW':!c?.enabled?'SETUP_REQUIRED':remaining===null?'UNKNOWN':'LOCAL_IDLE',
    state:j?.state||null,sha:j?.sha?.slice(0,10)||null,
    health:health(j,json(dir,'running/owner'),existsSync(join(dir,'running')),pending,b?.activeReservation,Date.now(),json(dir,'cancel'))};
  }catch{return {...row,error:true}}
 });
}
