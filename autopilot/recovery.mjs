import {JOURNAL,inspectReliability} from './reliability.mjs';
// Read-only by default. Never kills a process, deletes a runtime or issues a pass.
import {existsSync,mkdirSync,renameSync,copyFileSync,rmSync,lstatSync} from 'node:fs';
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
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function recoveryRecord(j,finished){
 return {...j,finished,state:'CANCELLED',status:'Interrupted run archived after explicit confirmation. Original budget estimate retained.',phase:'Recovered',delivery:'not pushed',recovered:true};
}
// Persist the intent before updating any canonical state. Each step is a compare-and-set:
// a crash may leave before OR after, never permission to overwrite a third state.
export function replayRecovery(journal,dir=home,io={load,save}){
 const {id,before,beforeCancel,budget,record,backup}=journal||{};
 requireState(journal?.schema===1&&uuid.test(id||'')&&Array.isArray(before)&&before.length===4&&/^recovery-[a-f0-9-]{36}$/.test(backup||''),'Invalid recovery journal. Preserve it.');
 const [j,b,p,owner]=before;
 validateOrphan(id,j,b,p,owner);
 requireState(same(budget,retire(b,id))&&record?.id===id&&Number.isFinite(Date.parse(record.finished))&&same(record,recoveryRecord(j,record.finished)),'Recovery journal does not match original evidence.');
 const dest=join(dir,backup),lock=join(dir,'running'),archived=join(dest,'running');
 requireState(existsSync(dest)&&lstatSync(dest).isDirectory()&&!lstatSync(dest).isSymbolicLink(),'Recovery backup absent or invalid.');
 const steps=[['budget.json',b,budget],['pending.json',p,null],['job-'+id+'.json',null,record],['latest.json',j,record],['cancel.json',beforeCancel,null]];
 for(const [name,oldValue,newValue] of steps){const current=io.load(name);requireState(same(current,oldValue)||same(current,newValue),'Recovery conflict in '+name+'. Preserve all files.');}
 requireState(existsSync(lock)!==existsSync(archived),'Run lock missing or replaced during recovery.');
 const observedOwner=existsSync(lock)?io.load('running/owner.json'):io.load(backup+'/running/owner.json');
 requireState(same(observedOwner,owner),'Run owner changed during recovery.');
 for(const [name,oldValue,newValue] of steps){
  const current=io.load(name);
  requireState(same(current,oldValue)||same(current,newValue),'Recovery conflict in '+name);
  if(!same(current,newValue))io.save(name,newValue);
 }
 if(existsSync(lock))renameSync(lock,archived);
 rmSync(join(dir,JOURNAL));
 return {job:id,state:record.state,backup:dest,originalEstimateRetained:true};
}
export async function recover(id,confirmed,remote){
 const read=()=>[load('latest.json'),load('budget.json'),load('pending.json'),load('running/owner.json')];
 const lock=join(home,'running');
 const initial=read(),[j,b,p,owner]=initial;
 const pendingJournal=load(JOURNAL);
 if(!confirmed)return {job:j?.id,stage:j?.phase,owner:owner?.pid,runtime:j?.runtime,
  ...health(j,owner,existsSync(lock),p,b?.activeReservation),reliability:inspectReliability(),resumeJob:pendingJournal?.id||null};
 await verifyRelease();
 const checkDashboard=()=>requireState(!existsSync(join(home,'dashboard.pid')),'Close this profile dashboard first. Check stale dashboard PID files manually.');
 checkDashboard();
 if(pendingJournal){
  requireState(pendingJournal.id===id,'Recovery journal belongs to a different job.');
 }else{
  validateOrphan(id,...initial);
  requireState(existsSync(lock)&&!existsSync(join(home,'job-'+id+'.json')),'Missing lock or final report exists.');
 }
 requireEmpty(await remote());
 await new Promise(r=>setTimeout(r,1500));
 requireEmpty(await remote());
 return withBudgetLock(()=>{
  checkDashboard();
  requireState(same(load(JOURNAL),pendingJournal),'Recovery journal changed.');
  if(pendingJournal)return replayRecovery(pendingJournal);
  requireState(same(read(),initial)&&existsSync(lock)&&!existsSync(join(home,'job-'+id+'.json')),'Local state changed.');
  validateOrphan(id,...initial);
  const backup='recovery-'+randomUUID(),dest=join(home,backup);
  mkdirSync(dest,{mode:0o700});
  for(const name of ['latest.json','pending.json','budget.json','cancel.json']){
   if(existsSync(join(home,name)))copyFileSync(join(home,name),join(dest,name));
  }
  const journal={schema:1,id,before:initial,beforeCancel:load('cancel.json'),budget:retire(b,id),record:recoveryRecord(j,new Date().toISOString()),backup};
  save(JOURNAL,journal);
  return replayRecovery(journal);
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
