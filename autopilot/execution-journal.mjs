// Advisory, durable event stream; canonical job and budget records remain authoritative.
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const sha=/^[a-f0-9]{40}$/;const states=new Set(['DISPATCHED','REATTACHING','COMPLETE','UNCONFIRMED']);
function dbFor(home,write){const db=new DatabaseSync(join(home,'execution-events.sqlite'),{readOnly:!write});db.exec('PRAGMA busy_timeout=2000');if(write)db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, job TEXT NOT NULL, sha TEXT NOT NULL, stage TEXT NOT NULL, execution TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL, UNIQUE(job, stage, execution, state));');return db;}
export function appendCheckpoint(home,job,cp){
 if(!uuid.test(job?.id||'')||!sha.test(job?.sha||'')||cp?.commit!==job.sha||!uuid.test(cp?.executionId||'')||!/^\d{2}-[a-z-]+$/.test(cp?.stageId||'')||!states.has(cp?.state)||!Number.isFinite(Date.parse(cp?.at)))throw Error('Unbound checkpoint event');
 const db=dbFor(home,true);try{db.prepare('INSERT OR IGNORE INTO events(job,sha,stage,execution,state,at) VALUES(?,?,?,?,?,?)').run(job.id,job.sha,cp.stageId,cp.executionId,cp.state,cp.at)}finally{db.close()}
}
export function readExecutionJournal(home,job){
 if(!uuid.test(job||''))throw Error('Invalid job ID');if(!existsSync(join(home,'execution-events.sqlite')))return {state:'NO_JOURNAL',events:[]};
 const db=dbFor(home,false);try{return {state:'OBSERVED',events:db.prepare('SELECT seq,job,sha,stage,execution,state,at FROM events WHERE job=? ORDER BY seq DESC LIMIT 256').all(job).reverse()}}finally{db.close()}
}
export function recoveryAdvice(latest,ownerState,busy){
 if(!latest)return {state:busy?'REVIEW':'IDLE',action:busy?'Inspect unresolved state.':'No job observed.'};
 if(latest.state!=='RUNNING')return {state:busy?'REVIEW':'TERMINAL',action:busy?'Resolve runtime or budget state.':'Preserve terminal evidence.'};
 if(ownerState===true)return {state:'ACTIVE',action:'Observe existing worker; do not start another.'};
 if(ownerState!==false)return {state:'UNKNOWN',action:'Confirm worker identity before recovery.'};
 return {state:'RECOVERY_REQUIRED',action:'Inspect exact runtime and reservation. Do not replay or synthesize PASS.'};
}
