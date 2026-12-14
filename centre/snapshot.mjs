import {readdirSync,existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {parentPort,workerData,Worker} from 'node:worker_threads';
import {readState} from '../autopilot/state-io.mjs';
import {review} from './control.mjs';
import {pressure,metrics,hash,classify,median} from './intelligence.mjs';
import {store} from './store.mjs';
import {order} from './projects.mjs';
import {gateAnalytics} from './assurance.mjs';
const safe=x=>/^[a-z0-9_.-]{1,60}$/i.test(x||'')?x:'unknown';
export function snapshot(home){
 const state=review(home),resources=pressure(),now=Date.now();
 const db=store(home,d=>{
 const rows=d.prepare("SELECT body FROM audit WHERE kind='RUN' ORDER BY seq DESC LIMIT 200").all().map(x=>JSON.parse(x.body));
 const projects=order(d.prepare('SELECT id,deps FROM projects LIMIT 200').all(),Object.fromEntries([...rows].reverse().map(x=>[x.project,x.at])));
 const cache=d.prepare("SELECT count(*) total, sum(json_extract(body,'$.hit')) hits FROM audit WHERE kind='ARCHIVE'").get();
 return {cache,rows,projects,tasks:d.prepare('SELECT id,project,sha,state,attempts,evidence FROM tasks ORDER BY updated DESC LIMIT 100').all(),
 recoveryHistory:d.prepare("SELECT at,body FROM audit WHERE kind IN ('RECOVERY','RECOVERY_ACK') ORDER BY seq DESC LIMIT 100").all().map(x=>{const b=JSON.parse(x.body);return {at:x.at,state:safe(b.state),acknowledged:b.action==='REVIEW_ONLY'}}),
 audit:d.prepare('SELECT at,kind,substr(digest,1,12) digest FROM audit ORDER BY seq DESC LIMIT 100').all(),
 leases:d.prepare('SELECT run,pid FROM leases').all()};
 },true)||{rows:[],tasks:[],projects:[],audit:[],leases:[]};
 const files=existsSync(home)?readdirSync(home).filter(n=>/^job-[a-f0-9-]{36}\.json$/i.test(n)):[];
 let unreadable=0;
 const cloud=[];
 for(const file of files.map(name=>({name,t:lstatSync(join(home,name)).mtimeMs})).sort((a,b)=>b.t-a.t).slice(0,200)){
 try{
 const path=join(home,file.name);
 if(lstatSync(path).size>2097152)throw Error();
 const job=readState(path),at=Date.parse(job.started);
 if(!Number.isFinite(at)||'job-'+job.id+'.json'!==file.name)throw Error();
 const stages=(job.stages||[]).slice(0,40).map(g=>({id:safe(g.id),state:safe(g.status)?.toUpperCase(),seconds:Number.isFinite(g.seconds)?g.seconds:null}));
 const failure=classify([job.status,job.category,...(job.stages||[]).map(x=>x.reason)].join(' '));
 cloud.push({id:job.id,at,project:'Cloud/'+hash(job.worktree||job.repo||'default').slice(0,8),route:'CLOUD',scope:safe(job.profile),state:safe(job.state),sha:/^[a-f0-9]{40}$/.test(job.sha)?job.sha:null,stages,failure,seconds:Number.isFinite(job.seconds)?job.seconds:null,units:Number.isFinite(job.estimatedUnits)?job.estimatedUnits:null});
 }catch{unreadable++}
 }
 const rows=[...db.rows,...cloud].sort((a,b)=>b.at-a.at);
 const units=median(cloud.filter(r=>r.state==='PASS'&&r.scope==='full'&&r.units>0).map(r=>r.units));
 const backupDir=join(home,'centre-backups');
 const backups=existsSync(backupDir)&&lstatSync(backupDir).isDirectory()?readdirSync(backupDir).filter(n=>/^[a-f0-9-]{36}\.sqlite$/.test(n)).slice(-50):[];
 return {...state,...db,resources,backups,rows,unreadable,truncated:files.length>200||db.rows.length===200,now,forecast:units?Math.floor(state.budget.remaining/units):null,
 gateMetrics:Object.fromEntries([7,30,90].map(days=>[days,gateAnalytics(rows.filter(x=>x.at<=now&&x.at>=now-days*86400000)).slice(0,100)])),
 periods:Object.fromEntries([7,30,90].map(days=>[days,metrics(rows.filter(x=>x.at<=now&&x.at>=now-days*86400000))]))};
}
if(parentPort&&workerData?.centreHome)try{parentPort.postMessage(snapshot(workerData.centreHome))}catch{parentPort.postMessage(null)}
export function reader(home){
 let pending,expires=0;
 return function(){
 if(pending&&Date.now()<expires)return pending;
 expires=Infinity;
 pending=new Promise((resolve,reject)=>{
 const worker=new Worker(new URL(import.meta.url),{workerData:{centreHome:home},resourceLimits:{maxOldGenerationSizeMb:128}});
 const timer=setTimeout(()=>{worker.terminate();reject(Error('Timed out'))},12000);
 worker.once('error',reject);
 worker.once('message',v=>v?resolve(v):reject(Error('Unavailable')));
 worker.once('exit',()=>{clearTimeout(timer);reject(Error('Worker exited'))});
 }).finally(()=>{expires=Date.now()+3000});
 return pending;
 };
}
