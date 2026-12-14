// Read-only by default. Never kills a process, deletes a runtime or issues a pass.
import {existsSync,mkdirSync,renameSync,copyFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {home,load,save,access} from './account.mjs';
import {rpc} from '../colab/cloud.mjs';
import {withBudgetLock} from './budget.mjs';
import {health,age} from './health.mjs';
import {verifyRelease} from '../tools/verify-release.mjs';
function requireState(ok,reason){if(!ok)throw Error(reason)}
function alive(pid){
 if(!Number.isSafeInteger(pid)||pid<1)return true;
 try{process.kill(pid,0);return true}catch(e){return e.code!=='ESRCH'}
}
export function requireEmpty(raw){
 const rows=Array.isArray(raw)?raw:raw?.runtimes;
 requireState(Array.isArray(rows)&&rows.length===0&&!raw.nextPageToken&&!raw.error,'Runtime list unavailable or nonempty. Inspect the connected Colab account.');
}
export function validateOrphan(id,j,b,p,owner,now=Date.now()){
 requireState(/^[a-f0-9-]{36}$/.test(id)&&j?.id===id&&j.state==='RUNNING'&&!j.finished,'The job has changed or ended.');
 requireState(age(j.pulse?.at||j.updated||j.started,now)>=300&&age(j.updated||j.started,now)>=300,'Recent activity or unknown timestamp.');
 if(owner||j.ownerPid){
  requireState(owner?.id===id&&j.ownerPid===owner.pid&&age(owner.at,now)>=300&&!alive(owner.pid),'Owner exists or cannot be excluded.');
 }
 const r=b?.activeReservation;
 requireState(b?.schema===2&&r?.jobId===id&&r.runtimeId===j.runtime&&/^studio-[a-z0-9-]+$/i.test(j.runtime||''),'Reservation or runtime mismatch.');
 requireState(!p||(p.jobId===id&&p.runtime===j.runtime),'Different pending runtime.');
 requireState(Array.isArray(b.activeRuntimes)&&b.activeRuntimes.every(x=>x.jobId===id&&x.runtimeId===j.runtime)&&!b.failedCleanups?.length,'Review other runtime or cleanup records.');
 requireState(Number.isFinite(r.preliminaryDelta)&&r.preliminaryDelta>=0&&Number.isFinite(b.allocated)&&Number.isFinite(b.spent)&&Array.isArray(b.entries),'Invalid budget record.');
}
export function retire(b,id){
 const r=b.activeReservation;
 requireState(r?.jobId===id,'Reservation changed.');
 return {...b,activeReservation:null,activeRuntimes:[],entries:[...b.entries,{type:'recovered',jobId:id,runtimeId:r.runtimeId,day:r.day,estimatedUnits:r.preliminaryDelta,note:'Interrupted run. Original estimate retained. Check provider usage.'}].slice(-100)};
}
export async function recover(id,confirmed,remote){
 const read=()=>[load('latest.json'),load('budget.json'),load('pending.json'),load('running/owner.json')];
 const lock=join(home,'running');
 const initial=read(),[j,b,p,owner]=initial;
 if(!confirmed)return {job:j?.id,stage:j?.phase,owner:owner?.pid,runtime:j?.runtime,
  ...health(j,owner,existsSync(lock),p,b?.activeReservation)};
 await verifyRelease();
 const check=()=>{
  requireState(existsSync(lock)&&!existsSync(join(home,'job-'+id+'.json')),'Missing lock or final report exists.');
  requireState(!existsSync(join(home,'dashboard.pid')),'Close this profile dashboard first. Check stale dashboard PID files manually.');
  const current=read();
  requireState(JSON.stringify(current)===JSON.stringify(initial),'Local state changed.');
  validateOrphan(id,...current);
 };
 validateOrphan(id,...initial);check();
 requireEmpty(await remote());
 await new Promise(r=>setTimeout(r,1500));
 requireEmpty(await remote());
 return withBudgetLock(()=>{
  check();
  const dest=join(home,'recovery-'+randomUUID());
  mkdirSync(dest,{mode:0o700});
  for(const name of ['latest.json','pending.json','budget.json','cancel.json']){
   if(existsSync(join(home,name)))copyFileSync(join(home,name),join(dest,name));
  }
  const finished=new Date().toISOString();
  const record={...j,finished,state:'CANCELLED',status:'Interrupted run archived after manual confirmation. Original budget estimate retained.',phase:'Recovered',delivery:'not pushed',recovered:true};
  save('budget.json',retire(b,id));save('pending.json',null);
  save('job-'+id+'.json',record);save('latest.json',record);
  rmSync(join(home,'cancel.json'),{force:true});
  renameSync(lock,join(dest,'running'));
  return {job:id,state:record.state,backup:dest,originalEstimateRetained:true};
 },home);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const args=process.argv.slice(2);
  if(args.length&&!(args.length===2&&args[0]==='--confirm-stopped'))throw Error('Use no arguments to inspect, or --confirm-stopped JOB_ID after verifying the owner exited.');
  const result=await recover(args[1],args.length===2,async()=>rpc(fetch,await access(),'list_runtimes',{},30000));
  console.log(JSON.stringify(result,null,2));
 }catch(e){console.error('Recovery blocked.',e.message?.startsWith('The job')?e.message:'Check job identity, owner, lock, version, Google access, reservation and runtime list. Keep backups.');process.exitCode=1}
}
