import {mkdtempSync,rmSync,lstatSync} from 'node:fs';import {tmpdir} from 'node:os';
// Terminal recovery only. The CLI previews the exact ledger transition before apply.
import {join} from 'node:path';
import {existsSync,mkdirSync,copyFileSync,readFileSync,constants} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {readLedgerFile,withBudgetLock,settleReservation,writeLedgerFile} from '../autopilot/budget.mjs';
import {withProfileAdmission} from '../autopilot/admission.mjs';
import {readState} from '../autopilot/state-io.mjs';
import {hash} from './intelligence.mjs';
import {ensure} from './projects.mjs';
export function projection(ledger,job,config,now=Date.now()){
 const r=ledger?.activeReservation,shutdown=ledger?.lastConfirmedShutdown;
 ensure(ledger?.schema===2&&job?.state==='CANCELLED'&&r?.jobId===job.id&&r.reservationId&&r.runtimeId&&job.runtime===r.runtimeId,'Reservation mismatch');
 ensure(!ledger.activeRuntimes.length&&!ledger.failedCleanups.length&&shutdown?.runtimeId===job.runtime&&(!shutdown.jobId||shutdown.jobId===job.id),'Unconfirmed release');
 const entries=ledger.entries.filter(e=>e.runtimeId===job.runtime||e.jobId===job.id);
 const starts=entries.filter(e=>e.type==='runtime_started'),ends=entries.filter(e=>e.type==='release');
 ensure(starts.length===1&&ends.length===1&&starts[0].jobId===job.id&&starts[0].runtimeId===job.runtime&&ends[0].runtimeId===job.runtime&&!entries.some(e=>e.type.startsWith('settle')||e.type==='recovered'||(e.jobId&&e.jobId!==job.id)),'Conflicting or missing events');
 const start=Date.parse(starts[0].at),end=Date.parse(shutdown.confirmedAt);
 ensure(start>=Date.parse(r.startedAt)&&end>start&&end<=now&&Math.abs(Date.parse(ends[0].at)-end)<60000&&end-start<=86400000,'Ambiguous duration');
 ensure(Number.isFinite(config.rate)&&config.rate>0&&config.rate===ledger.ratePerHour&&!job.gpuKey&&job.compute!=='gpu'&&!/GPU|A100|T4|L4/i.test(starts[0].note||''),'Confirm original CPU rate');
 const durationSeconds=(end-start)/1000,day=new Date(now).toISOString().slice(0,10);
 ensure(ledger.day===day&&r.day===day&&r.preliminaryDelta<=ledger.spent&&r.preliminaryDelta<=ledger.allocated,'Review cross-day or inconsistent ledger');
 let result;
 const store={read:()=>structuredClone(ledger),write:(_,value)=>{result=value;return value}};
 const scratch=mkdtempSync(join(tmpdir(),"centre-projection-"));try{settleReservation(job.id,{durationSeconds,runtimeCreated:true,cancelled:true,failed:true,config},{store,day,homeDir:scratch});}finally{rmSync(scratch,{recursive:true,force:true})}
 ensure(result?.activeReservation===null&&result.entries.at(-1).type==='settle','Settlement rejected');
 return {result,summary:{job:job.id,runtime:job.runtime,durationSeconds,rate:config.rate,spent:result.spent,allocated:result.allocated,units:result.entries.at(-1).estimatedUnits,token:hash(JSON.stringify([ledger,job,config.rate,day]))}};
}
export function reconcile(home,token){
 return withProfileAdmission(()=>withBudgetLock(()=>{
 const load=name=>readState(join(home,name+'.json'));
 ensure(!existsSync(join(home,'running'))&&!load('cancel')&&!load('pending')&&!existsSync(join(home,'recovery-pending.json')),'Finish local recovery first');
 const ledger=readLedgerFile(home),job=load('latest');
 ensure(/^[a-f0-9-]{36}$/.test(job?.id||'')&&Number.isFinite(Date.parse(job.finished)),'Invalid terminal record');
 const report=load('job-'+job.id);
 ensure(report?.id===job.id&&report.state==='CANCELLED'&&report.finished===job.finished&&report.runtime===job.runtime,'Missing or mismatched terminal history');
 const {result,summary}=projection(ledger,job,load('config'));
 if(!token)return summary;
 ensure(token===summary.token,'State changed since preview');
 const dir=join(home,'backups');mkdirSync(dir,{recursive:true,mode:0o700});
 ensure(lstatSync(dir).isDirectory(),'Invalid backup directory');
 const file=join(dir,'budget-before-'+randomUUID()+'.json');
 copyFileSync(join(home,'budget.json'),file,constants.COPYFILE_EXCL);
 ensure(JSON.stringify(readState(file))===JSON.stringify(ledger)&&JSON.stringify(readLedgerFile(home))===JSON.stringify(ledger),'Ledger changed');
 writeLedgerFile(result,home);
 return {...summary,applied:true,backup:file};
 },home),{home});
}
