// Read-only inspection is independent of status(), so damaged state cannot hide its own error.
import {existsSync,lstatSync,readdirSync,rmdirSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {home} from './account.mjs';
import {readState,writeState,ownerAlive} from './state-io.mjs';
import {readLedgerFile,withBudgetLock} from './budget.mjs';
import {ERROR_CODES,StudioError} from './diagnostics.mjs';
import {RELEASE_VERSION} from '../release-info.mjs';
export const JOURNAL='recovery-pending.json';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const terminal=new Set(['PASS','FAIL','BLOCKED','CANCELLED','TIMEOUT','STALE','INCOMPLETE','INFRASTRUCTURE_ERROR','CLEANUP_REQUIRED']);
const validDate=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
const age=(x,now)=>validDate(x)&&now>=Date.parse(x)?Math.floor((now-Date.parse(x))/1000):null;
export function inspectReliability(dir=home,now=Date.now()){
 const checks=[];let corrupt=false;
 const check=(name,state,detail)=>checks.push({name,state,detail});
 const read=(name,fn=()=>readState(join(dir,name)))=>{
  try{return fn()}catch{corrupt=true;check(name,'BLOCKED','Unreadable or invalid local state; preserve the file.');return null}
 };
 read('config.json');
 const j=read('latest.json'), b=read('budget.json',()=>readLedgerFile(dir)), p=read('pending.json'), c=read('cancel.json');
 const journalPresent=existsSync(join(dir,JOURNAL));
 const lock=join(dir,'running');let locked=false,empty=false,lockAge=null,owner=null,signature=null,ownerOnly=false;
 try{
  if(existsSync(lock)){
   locked=true;const st=lstatSync(lock);
   if(!st.isDirectory()||st.isSymbolicLink())throw Error();
   const entries=readdirSync(lock);empty=entries.length===0;ownerOnly=entries.length===1&&entries[0]==='owner.json';
   lockAge=now>=st.mtimeMs?Math.floor((now-st.mtimeMs)/1000):null;
   signature=[st.dev,st.ino,st.mtimeMs].join(':');
   if(entries.includes('owner.json'))owner=read('running/owner.json');
  }
 }catch{corrupt=true;check('Run lock','BLOCKED','Invalid lock path; do not remove it.');}
 const completed=UUID.test(j?.id||'')&&terminal.has(j?.state)&&validDate(j.finished)&&age(j.finished,now)!==null;
 const cleanLedger=!!b&&b.schema===2&&b.activeReservation===null&&b.activeRuntimes.length===0&&b.failedCleanups.length===0;
 const cleanPending=p===null;
 const worker=ownerAlive(owner?.pid);
 const cancellationAge=c?.jobId===j?.id&&j?.state==='RUNNING'?age(c.at,now):null;
 const cancelOverdue=cancellationAge!==null&&cancellationAge>=120;
 let report=null,reportExists=false;
 if(completed){const name='job-'+j.id+'.json';reportExists=existsSync(join(dir,name));report=read(name)}
 const reportMatches=reportExists&&report?.id===j?.id&&report?.state===j?.state&&report?.finished===j?.finished;
 const missingHistory=completed&&!reportExists&&j.state!=='PASS';
 const recordSafe=completed&&(reportMatches||missingHistory);
 const localSafe=!corrupt&&!journalPresent&&cleanLedger&&cleanPending&&recordSafe;
 const safeEmpty=localSafe&&locked&&empty&&!owner&&lockAge!==null&&lockAge>=300;
 const safeOwned=localSafe&&locked&&ownerOnly&&owner?.protocol===194&&owner.id===j?.id&&worker===false&&age(owner.at,now)!==null&&age(owner.at,now)>=300;
 const safeHistory=localSafe&&missingHistory&&(!locked||safeEmpty||safeOwned);
 check('Build','INFO','V'+RELEASE_VERSION+' · current process');
 check('Run lock',safeEmpty||safeOwned?'REPAIRABLE':locked?'REVIEW':'OK',safeOwned?'Recorded V19.4 owner absent; terminal evidence and clean ledger confirmed.':safeEmpty?'Old empty lock with terminal evidence. Confirm all legacy workers have exited before repair.':locked?'Lock present; no assumption about ownership.':'No run lock.');
 check('Worker',!locked&&j?.state!=='RUNNING'&&!owner?'IDLE':worker===true?'ACTIVE':worker===false?'REVIEW':'UNKNOWN',!locked&&j?.state!=='RUNNING'&&!owner?'No verification owner recorded; no running job.':worker===true?'Recorded PID responds.':worker===false?'Recorded PID absent.':'No conclusive process identity.');
 check('Budget ledger',cleanLedger?'OK':'REVIEW',cleanLedger?'No held reservation, active runtime or failed cleanup.':'Budget missing, unconfirmed, held or contains cleanup records.');
 check('Pending runtime',cleanPending?'OK':'BLOCKED',cleanPending?'No pending runtime record.':'Runtime identity must be reviewed.');
 check('Recovery journal',journalPresent?'BLOCKED':'OK',journalPresent?'Interrupted recovery must be resumed.':'No interrupted recovery transaction.');
 check('Job state',j?.state==='RUNNING'&&!locked?'BLOCKED':j?.state==='RUNNING'?'ACTIVE':'OK',j?.state==='RUNNING'&&!locked?'A running record has no lock. Owner and provider must be checked.':'No unowned running record observed.');
 check('Job history',safeHistory?'REPAIRABLE':completed&&reportMatches?'OK':completed?'BLOCKED':j?.state==='RUNNING'?'ACTIVE':'UNKNOWN',safeHistory?'Terminal non-pass history can be reconstructed.':completed&&reportMatches?'Matching terminal report.':completed?'Final report absent or differs; no PASS may be reconstructed.':'No matching terminal report to inspect.');
 check('Cancellation',cancelOverdue?'BLOCKED':cancellationAge!==null?'ACTIVE':'OK',cancelOverdue?'Cancellation exceeded 120 seconds; cleanup is not confirmed.':cancellationAge!==null?'Cancellation requested; awaiting cleanup.':'No overdue cancellation recorded.');
 check('Budget mutex',existsSync(join(dir,'budget.lock'))?'REVIEW':'OK',existsSync(join(dir,'budget.lock'))?'A budget update or stale legacy lock needs inspection.':'No legacy budget mutex marker.');
 return {ok:!corrupt&&!journalPresent&&!checks.some(x=>x.state==='BLOCKED'),version:RELEASE_VERSION,checks,localRepair:{available:!corrupt&&(safeEmpty||safeOwned||safeHistory),emptyLock:safeEmpty,ownedLock:safeOwned,requiresLegacyConfirmation:safeEmpty,history:safeHistory},lockAge,signature,cancellationAge,cancelOverdue,jobId:UUID.test(j?.id||'')?j.id:null};
}
export function repairLocal(dir=home,now=Date.now(),{confirmLegacy=false}={}){
 const initial=inspectReliability(dir,now);
 if(initial.localRepair.requiresLegacyConfirmation&&!confirmLegacy)return {changed:false,reason:'Confirm all legacy Studio workers have exited before removing the ownerless lock.',diagnostics:initial};
 if(!initial.localRepair.available)return {changed:false,reason:'No provably safe local repair.',diagnostics:initial};
 const result=withBudgetLock(()=>{
  const fresh=inspectReliability(dir,now);
  if(!fresh.localRepair.available||(fresh.localRepair.requiresLegacyConfirmation&&!confirmLegacy)||fresh.signature!==initial.signature||fresh.jobId!==initial.jobId)throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'Local state changed. Inspect again.');
  const changes=[];
  if(fresh.localRepair.history){
   const j=readState(join(dir,'latest.json'));
   // Never reconstruct PASS or generate reusable verification evidence.
   if(j.id!==fresh.jobId||j.state==='PASS'||existsSync(join(dir,'job-'+j.id+'.json')))throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'History changed. Inspect again.');
   writeState(join(dir,'job-'+j.id+'.json'),{...j,reconstructed:true,reconstructionSource:'terminal_latest',delivery:'not pushed'});
   // Keep latest unchanged; report verification uses terminal identity, not invented evidence.
   changes.push('reconstructed non-pass terminal history');
  }
  if(fresh.localRepair.ownedLock){
   const path=join(dir,'running'),st=lstatSync(path),owner=readState(join(path,'owner.json'));
   if([st.dev,st.ino,st.mtimeMs].join(':')!==fresh.signature||owner?.protocol!==194||owner.id!==fresh.jobId||ownerAlive(owner.pid)!==false||readdirSync(path).length!==1)throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'Recorded owner changed. Inspect again.');
   renameSync(path,join(dir,'quarantined-run-lock-'+randomUUID()));changes.push('quarantined abandoned V19.4 run lock');
  }
  if(fresh.localRepair.emptyLock){
   const path=join(dir,'running'), st=lstatSync(path);
   if([st.dev,st.ino,st.mtimeMs].join(':')!==fresh.signature||readdirSync(path).length!==0)throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'Run lock changed. Inspect again.');
   rmdirSync(path);changes.push('removed abandoned empty run lock');
  }
  return {changed:changes.length>0,changes};
 },dir);
 return {...result,diagnostics:inspectReliability(dir,now)};
}
export function requireNoRecovery(dir=home){
 const state=inspectReliability(dir);
 if(existsSync(join(dir,JOURNAL))||state.checks.some(x=>x.state==='BLOCKED'))throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'Local state is unresolved. Inspect the reliability report before starting.');
 return state;
}
