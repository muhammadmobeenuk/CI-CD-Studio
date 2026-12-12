import {comparator} from './compare.mjs';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {join,dirname} from 'node:path';
import {mkdirSync,existsSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';

export const location=join(os.homedir(),'Studio-Colab','queue-v16.sqlite');
export function decide(cpu,used,free){
 if(![cpu,used,free].every(Number.isFinite)||cpu<0||cpu>100||used<0||used>100||free<0)
  return {workers:0,reason:'Waiting for valid telemetry'};
 if(cpu>=65)return {workers:0,reason:'CPU at or above 65%'};
 if(used>=80||free<3)return {workers:0,reason:'Memory pressure'};
 if(cpu>=40||used>=65||free<6)return {workers:1,reason:'Light load only'};
 return {workers:2,reason:'Capacity available'};
}
function counters(){
 let idle=0,total=0;
 for(const {times} of os.cpus()){idle+=times.idle;total+=Object.values(times).reduce((a,b)=>a+b,0)}
 return {idle,total};
}
let pending;
export async function sample(){
 if(pending)return pending;
 pending=(async()=>{
  const a=counters();await wait(650);const b=counters();
  const cpu=100*(1-(b.idle-a.idle)/(b.total-a.total));
  const available=os.freemem(),free=available/2**30,used=100*(1-available/os.totalmem());
  return {cpu,used,free,...decide(cpu,used,free),at:Date.now()};
 })().finally(()=>{pending=null});
 return pending;
}
export function openQueue(path=location){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS jobs(
 id INTEGER PRIMARY KEY, root TEXT NOT NULL, sha TEXT NOT NULL, mode TEXT NOT NULL,
 base TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', created INTEGER NOT NULL,
 started INTEGER, finished INTEGER, owner INTEGER, child INTEGER, workers INTEGER, note TEXT);
 CREATE TABLE IF NOT EXISTS measurements(job INTEGER PRIMARY KEY, elapsed INTEGER, mean REAL, peak REAL, ram REAL, count INTEGER);
 CREATE INDEX IF NOT EXISTS comparisons ON jobs(root,sha,base,mode,workers,state,finished DESC);
 CREATE UNIQUE INDEX IF NOT EXISTS one_active ON jobs(state) WHERE state='running';
 CREATE UNIQUE INDEX IF NOT EXISTS one_pending ON jobs(root,sha,mode,base) WHERE state IN ('waiting','running');`);
 return db;
}
export function add(db,root,sha,mode,base=''){
 if(!['quick','suite','impact'].includes(mode)||!/^[0-9a-f]{40}$/.test(sha)||
    (mode==='impact'?!/^[0-9a-f]{40}$/.test(base):base!==''))throw Error('Invalid request');
 db.exec('BEGIN IMMEDIATE');
 try{
 const row=db.prepare("INSERT OR IGNORE INTO jobs(root,sha,mode,base,created) VALUES(?,?,?,?,?) RETURNING *").get(root,sha,mode,base,Date.now());
 const selected=row||db.prepare("SELECT * FROM jobs WHERE root=? AND sha=? AND mode=? AND base=? AND state IN ('waiting','running')").get(root,sha,mode,base);
 if(!selected)throw Error('Queue admission failed');
 db.exec('COMMIT');
 return selected;
 }catch(e){db.exec('ROLLBACK');throw e}
}
export function claim(db,id,workers){
 if(![1,2].includes(workers))return;
 return db.prepare("UPDATE jobs SET state='running',owner=?,started=?,workers=? WHERE id=? AND state='waiting' AND NOT EXISTS(SELECT 1 FROM jobs WHERE state='running') RETURNING *").get(process.pid,Date.now(),workers,id);
}
export function finish(db,id,state,note){
 if(!['passed','failed','stale','interrupted','incomplete'].includes(state))throw Error('Invalid outcome');
 return db.prepare("UPDATE jobs SET state=?,finished=?,note=? WHERE id=? AND state='running' AND owner=? RETURNING *").get(state,Date.now(),note,id,process.pid);
}
export function recover(db,id,root){
 const job=db.prepare("SELECT * FROM jobs WHERE id=? AND root=? AND state='running'").get(id,root);
 if(!job)throw Error('No matching active job');
 for(const pid of [job.owner,job.child].filter(Boolean)){
  try{process.kill(pid,0)}catch(e){if(e.code==='ESRCH')continue;throw e}
  throw Error('Process still present. Recovery blocked.');
 }
 return db.prepare("UPDATE jobs SET state='interrupted',finished=?,note='Manual recovery' WHERE id=? AND state='running' RETURNING id,state").get(Date.now(),id);
}
export function recordLoad(db,id,load){
 if(!load)return;
 db.prepare('INSERT INTO measurements(job,elapsed,mean,peak,ram,count) VALUES (?,?,?,?,?,?)')
  .run(id,load.elapsed,load.mean,load.peak,load.ram,load.count);
}
export function snapshot(path=location){
 if(!existsSync(path))return {jobs:[],waiting:0,active:0};
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  db.exec("BEGIN");
  const counts=db.prepare("SELECT count(*) FILTER(WHERE state='waiting') waiting,count(*) FILTER(WHERE state='running') active FROM jobs").get();
  const jobs=db.prepare("SELECT id,substr(sha,1,10) revision,mode,state,created,started,finished,workers,note FROM jobs ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, id DESC LIMIT 12").all();
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='measurements'").get()){
   const lookup=db.prepare('SELECT elapsed,mean,peak,ram,count FROM measurements WHERE job=?');
   const compare=comparator(db);
   for(const row of jobs){
    row.host=lookup.get(row.id)??null;
    if(row.host&&row.state==='passed')row.comparison=compare(row.id,row.host);
   }
  }
  db.exec("COMMIT");
  return {...counts,jobs};
 }finally{db.close()}
}
