import {join,resolve} from 'node:path';
import {existsSync,mkdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {profileLayout,PROFILE_PORTS} from './profile-layout.mjs';
import {readState} from './state-io.mjs';
import {readLedgerFile} from './budget.mjs';
import {ERROR_CODES,StudioError} from './diagnostics.mjs';
export function localLease(dir){
 const file=join(dir,'command-centre.sqlite');
 if(!existsSync(file))return false;
 const db=new DatabaseSync(file,{readOnly:true});
 try{return !!db.prepare('SELECT 1 FROM leases LIMIT 1').get()}finally{db.close()}
}
export function profileBusy(dir){
 if(localLease(dir))return true;
 const read=n=>readState(join(dir,n+'.json'));
 const b=readLedgerFile(dir),j=read('latest');
 return !!(existsSync(join(dir,'running'))||existsSync(join(dir,'recovery-pending.json'))||read('pending')||j?.state==='RUNNING'||b?.activeReservation||b?.activeRuntimes?.length||b?.failedCleanups?.length);
}
export function withProfileAdmission(fn,{name=process.env.REPX_STUDIO_PROFILE||'primary',home,root}={}){
 const p=profileLayout(name,root);
 // A deliberately isolated automation home (tests or custom install) must never inspect the user's actual profiles.
 if(home&&resolve(home)!==resolve(p.home))return fn();
 const base=profileLayout('primary',root).home;mkdirSync(base,{recursive:true});
 const db=new DatabaseSync(join(base,'profile-admission.sqlite'));let held=false;
 try{
  db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');held=true;
  if(existsSync(join(base,'checkout-upgrade.json')))throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'Checkout upgrade is incomplete. Inspect the upgrade transaction before verification.');
  for(const other of Object.keys(PROFILE_PORTS)){
   if(other===name)continue;
   let busy;try{busy=profileBusy(profileLayout(other,root).home)}catch{throw new StudioError(ERROR_CODES.RECOVERY_REQUIRED,'Other profile state is unreadable: '+other+'. Inspect before running.')}
   if(busy)throw new StudioError(ERROR_CODES.CONCURRENT_JOB,'Another profile has active or unresolved work: '+other+'. Resolve it before starting a verification.');
  }
  if(localLease(p.home))throw new StudioError(ERROR_CODES.CONCURRENT_JOB,'Local verification in progress or interrupted.');
  return fn();
 }finally{try{if(held)db.exec('ROLLBACK')}finally{db.close()}}
}
