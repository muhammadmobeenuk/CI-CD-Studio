// Exact, local evidence review only. Never connects to a provider, settles or replays a job.
import {join} from 'node:path';
import {readState} from '../autopilot/state-io.mjs';
import {readLedgerFile} from '../autopilot/budget.mjs';
import {hash} from './intelligence.mjs';
import {store,atomic,record,integrity} from './store.mjs';
const sha=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
export function checkpointEvidence(job,events){
 const result={state:'NOT_OBSERVED',stages:[],count:0};
 if(!job||!job.checkpoints?.length)return result;
 if(!Array.isArray(job.checkpoints)||job.checkpoints.length>12||!uuid(job.id)||!sha(job.sha,40)||!sha(job.digest,64))return {...result,state:'LEGACY_OR_INCOMPLETE'};
 const seen=new Set();let session,run;
 for(const c of job.checkpoints){
  if(c.schema!==1||!sha(c.run,32)||c.commit!==job.sha||c.digest!==job.digest||!sha(c.codeDigest,64)||!uuid(c.executionId)||!/^(0[1-9]|1[0-2])-[a-z-]+$/.test(c.stageId)||!/^runtimes\/[A-Za-z0-9_-]+\/sessions\/[A-Za-z0-9_-]+$/.test(c.session)||!['DISPATCHED','REATTACHING','COMPLETE','UNCONFIRMED'].includes(c.state)||!Number.isFinite(Date.parse(c.at))||seen.has(c.stageId)||(session&&session!==c.session)||(run&&run!==c.run))return {...result,state:'CONFLICT'};
  session=c.session;run=c.run;seen.add(c.stageId);
  const matching=events.filter(e=>e.stage===c.stageId);
  if(!matching.length||matching.some(e=>e.job!==job.id||e.sha!==job.sha||e.execution!==c.executionId)||matching.at(-1).state!==c.state)return {...result,state:'CONFLICT'};
  result.stages.push({stage:c.stageId,state:c.state,execution:c.executionId.slice(0,8),code:c.codeDigest.slice(0,12),at:c.at});
 }
 if(events.some(e=>!seen.has(e.stage)))return {...result,state:'CONFLICT',stages:[]};
 return {...result,state:'LOCAL_IDENTITY_MATCH',count:result.stages.filter(s=>s.state==='COMPLETE').length};
}
const actions={IDLE:['INFO','No recovery required'],TERMINAL:['INFO','Preserve terminal evidence'],MONITOR:['INFO','Observe the existing worker'],CHECK_HEARTBEAT:['WARNING','Inspect heartbeat; do not stop a live owner'],WAIT_FOR_OWNER:['WARNING','Wait for the stale-owner threshold'],CHECKPOINTS_PRESERVED:['WARNING','Review exact provider evidence; do not replay'],VERIFY_PROVIDER:['WARNING','Confirm provider session and runtime ownership manually'],RECONCILE:['WARNING','Review terminal budget and runtime evidence'],CANCEL_PENDING:['WARNING','Confirm cancellation and cleanup'],STALE:['CRITICAL','Revision changed; retain evidence, do not resume'],IDENTITY_CONFLICT:['CRITICAL','Runtime or reservation identity conflict'],CHECKPOINT_CONFLICT:['CRITICAL','Checkpoint identity conflict']};
export function assessment(decision,evidence){
 const state=evidence.state==='CONFLICT'&&decision.state==='CHECKPOINTS_PRESERVED'?'CHECKPOINT_CONFLICT':decision.state;
 const [severity,next]=actions[state]||['WARNING','Inspect the unresolved local records'];
 return {state,severity,next,evidence:evidence.state,completed:evidence.count,stages:evidence.stages,providerVerified:false,replay:false,release:false,cloudAllocation:false};
}
export function recoveryPlan(home,review,confirm){
 const read=n=>readState(join(home,n+'.json'));
 const input=()=>({job:read('latest'),owner:read('running/owner'),cancel:read('cancel'),pending:read('pending'),ledger:readLedgerFile(home)});
 const initial=input(),r=review(home),current=input();
 if(hash(JSON.stringify(initial))!==hash(JSON.stringify(current)))throw Error('Recovery evidence changed during review');
 const result=assessment(r.decision,checkpointEvidence(current.job,r.identityEvents||[]));
 const token=hash(JSON.stringify([current,r.decision,r.identityEvents||[]]));
 const plan={...result,token,job:r.jobId||null,action:'REVIEW_ONLY'};
 if(confirm===undefined)return plan;
 if(confirm!==token)throw Error('Recovery review changed; obtain a new token');
 return store(home,db=>atomic(db,()=>{
  integrity(db);
  if(hash(JSON.stringify(input()))!==hash(JSON.stringify(current)))throw Error('Recovery evidence changed before acknowledgment');
  const existing=db.prepare("SELECT 1 FROM audit WHERE kind='RECOVERY_ACK' AND json_extract(body,'$.token')=?").get(token);
  if(!existing)record(db,'RECOVERY_ACK',{token,job:plan.job,state:result.state,severity:result.severity,action:'REVIEW_ONLY'});
  return {...plan,acknowledged:true,duplicate:!!existing};
 }));
}
