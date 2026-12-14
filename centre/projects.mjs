import {execFileSync,spawn} from 'node:child_process';
import {existsSync,realpathSync,readdirSync,readFileSync,lstatSync,statSync} from 'node:fs';
import {join,resolve,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,classify,pressure,plan} from './intelligence.mjs';
import {gateIdentity,routeReview} from './assurance.mjs';
import {store,atomic,record,integrity} from './store.mjs';
import {killProcessTree} from '../validation-engine.mjs';
import {profileBusy,withProfileAdmission} from '../autopilot/admission.mjs';
import {readState} from '../autopilot/state-io.mjs';
export const valid=id=>/^[a-z][a-z0-9-]{0,31}$/.test(id);
export function ensure(ok,msg){if(!ok)throw Error(msg)}
export const git=(cwd,...args)=>execFileSync('git',['--no-optional-locks','-c','core.fsmonitor=false',...args],{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:8000,maxBuffer:2**20}).trim();
export function identify(root){
 ensure(realpathSync(root)===root&&realpathSync(git(root,'rev-parse','--show-toplevel'))===root,'Workspace identity mismatch');
 const sha=git(root,'rev-parse','HEAD');
 ensure(/^[a-f0-9]{40}$/.test(sha),'Expected full revision');
 return {sha,clean:!git(root,'status','--porcelain','--untracked-files=normal'),branch:git(root,'branch','--show-current')||'detached'};
}
export function register(home,id,path,deps=[]){
 ensure(valid(id)&&deps.every(valid)&&!deps.includes(id),'Invalid project or dependency');
 const root=realpathSync(resolve(path));identify(root);
 return store(home,db=>atomic(db,()=>{
 for(const dep of deps)ensure(db.prepare('SELECT id FROM projects WHERE id=?').get(dep),'Register upstream first');
 db.prepare('INSERT INTO projects VALUES(?,?,?)').run(id,root,JSON.stringify([...new Set(deps)]));
 record(db,'REGISTER',{project:id});return {project:id,registered:true};
 }));
}
export function inspect(p){
 const root=p.root,rev=identify(root),manifest=readState(join(root,'package.json'),{}),scripts=manifest.scripts||{};
 const tracked=git(root,'ls-files','-z').split('\0').filter(Boolean);
 const tests=tracked.filter(f=>/^tests\/[a-z0-9_.-]+\.test\.mjs$/i.test(f));
 const files=git(root,'diff-tree','--root','--no-commit-id','--name-only','-r','-m','-z',rev.sha).split('\0').filter(Boolean);
 const affected=tests.filter(t=>files.some(f=>t===f||basename(t).split('.test')[0]===basename(f).split('.')[0]));
 const gates=[{id:'integrity',args:['diff-tree','--root','--check',rev.sha],git:true}];
 for(const id of ['typecheck','type-check','lint','test','build']){
 if(id==='test'&&tests.length)gates.push({id:'node-tests',args:['--test',...tests],remote:true});
 if(Object.hasOwn(scripts,id))gates.push({id,args:['--offline','run',id],npm:true,remote:['build','test'].includes(id)});
 }
 gates.forEach((g,i)=>g.needs=i?[gates[i-1].id]:[]);
 const lock=tracked.find(f=>['package-lock.json','pnpm-lock.yaml','yarn.lock'].includes(f));
 const dependencyKey=lock&&lstatSync(join(root,lock)).isFile()?hash(Buffer.concat([readFileSync(join(root,lock)),Buffer.from(process.version+process.platform+process.arch)])):null;
 let sync=null;try{sync=git(root,'rev-list','--left-right','--count','HEAD...@{upstream}').split(/\s+/).map(Number)}catch{}
 return {...rev,project:p.id,changed:files.length,affected,gates,dependencyKey,sync,worktrees:git(root,'worktree','list','--porcelain').split('\n').filter(l=>l.startsWith('worktree ')).length};
}
export function order(projects,last={}){
 const output=[],ready=new Set(),pending=new Set(projects);
 while(pending.size){
 const next=[...pending].filter(p=>JSON.parse(p.deps).every(id=>ready.has(id))).sort((a,b)=>(last[a.id]||0)-(last[b.id]||0))[0];
 ensure(next,'Dependency cycle or missing upstream');
 output.push(next);ready.add(next.id);pending.delete(next);
 }
 return output;
}
export function project(home,id){
 const p=store(home,db=>db.prepare('SELECT * FROM projects WHERE id=?').get(id),true);
 ensure(p,'Unknown project');return p;
}
export function proposal(home,id){
 const p=project(home,id),info=inspect(p),resources=pressure();
 return {...info,resources,planDigest:gateIdentity(info),gates:plan(info.gates,{busy:profileBusy(home)||!info.clean,resources}),routing:routeReview(info.gates,{busy:profileBusy(home)||!info.clean,local:{ready:!resources.constrained&&resources.workers>0,linux:process.platform==='linux'}})};
}
function runGate(g,root,workers,signal){
 return new Promise(resolveGate=>{
 const started=Date.now();
 const npm=process.platform==='win32'?join(process.execPath,'..','node_modules','npm','bin','npm-cli.js'):null;
 const command=g.git?'git':g.npm&&!npm?'npm':process.execPath;
 const args=g.npm&&npm?[npm,...g.args]:g.args;
 const env={CI:'true',VITEST_MAX_WORKERS:String(workers),npm_config_offline:'true'};
 for(const k of ['PATH','Path','SystemRoot','TEMP','TMP','HOME','USERPROFILE','LOCALAPPDATA','APPDATA','ComSpec','PATHEXT'])if(process.env[k])env[k]=process.env[k];
 const child=spawn(command,args,{env,cwd:root,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
 let tail='',termination,stop,spawnError=false;
 for(const stream of [child.stdout,child.stderr])stream.on('data',b=>tail=(tail+b.toString()).slice(-8192));
 function abort(){if(stop)return;stop=signal.aborted?'CANCELLED':'TIMEOUT';termination=killProcessTree(child.pid)}
 const timer=setTimeout(abort,900000);
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
 child.on('error',()=>{spawnError=true});
 child.on('close',async code=>{
 clearTimeout(timer);signal.removeEventListener('abort',abort);
 if(termination&&!(await termination).confirmedDead)stop='UNCERTAIN';
 const state=stop||(spawnError?'INFRASTRUCTURE':code===0?'PASS':'FAIL');
 const failure=state==='FAIL'?classify(tail):state;
 const match=tail.match(/\b(?:TS\d{4}|ERR_[A-Z_]+|E[A-Z]{3,16})\b/);
 const location=tail.match(/(?:^|\s)((?:src|tests)\/[\w./-]{1,120}):([0-9]{1,7})/m);
 const evidence={id:g.id,state,seconds:(Date.now()-started)/1000,code,failure};
 if(state!=='PASS'){
 evidence.diagnostic=match?.[0]||null;evidence.location=location?location[1]+':'+location[2]:null;
 evidence.fingerprint=hash([g.id,failure,evidence.diagnostic,evidence.location,code].join('|')).slice(0,16);
 }
 resolveGate(evidence);
 });
 });
}
export async function run(home,id,expected,{focused=false,signal=new AbortController().signal}={}){
 const p=project(home,id),info=inspect(p),run=randomUUID(),at=Date.now(),resources=pressure();
 ensure(info.sha===expected&&info.clean,'Select the exact clean revision');
 ensure(!resources.constrained&&resources.workers,'Insufficient local resources');
 ensure(info.gates.some(g=>['node-tests','test'].includes(g.id)),'No supported test gate');
 ensure(info.gates.every(g=>!g.linux||process.platform==='linux'),'Mandatory Linux gate requires a verified adapter');
 const gates=focused?[info.gates[0],{id:'focused',args:['--test',...info.affected]}]:info.gates;
 ensure(!focused||info.affected.length,'No exact focused match. Run full local checks.');
 const row={id:run,at,project:id,sha:expected,planDigest:gateIdentity(info),scope:focused?'focused':'local',route:'LOCAL',state:'INCOMPLETE',stages:[],memory:resources.memory,load:resources.load};
 withProfileAdmission(()=>store(home,db=>atomic(db,()=>{
 ensure(!profileBusy(home),'Automation busy');
 integrity(db);
 db.prepare('INSERT INTO leases VALUES(?,?,?)').run('local',process.pid,run);
 record(db,'START',row);
 })),{home});
 try{
 for(const gate of gates){
 if(signal.aborted){row.state='CANCELLED';break}
 const environment=pressure();
 if(environment.constrained||!environment.workers){row.state='RESOURCE';break}
 const current=identify(p.root);
 if(!current.clean||current.sha!==expected){row.state='STALE';break}
 const stage=await runGate(gate,p.root,Math.min(resources.workers,environment.workers),signal);row.stages.push(stage);
 if(stage.state!=='PASS'){row.state=stage.state;row.failure=stage.failure;row.fingerprint=stage.fingerprint;break}
 }
 const end=identify(p.root);
 if(row.state!=='UNCERTAIN'&&(!end.clean||end.sha!==expected))row.state='STALE';
 else if(row.state==='INCOMPLETE'&&row.stages.length===gates.length&&row.stages.every(g=>g.state==='PASS'))row.state='PASS';
 return row;
 }finally{
 row.seconds=(Date.now()-at)/1000;
 try{Object.assign(row,(await import('./artifacts.mjs')).measurements(p.root,at))}catch{row.measurementsUnavailable=true}
 store(home,db=>atomic(db,()=>{
 record(db,'RUN',row);
 if(row.state!=='UNCERTAIN')db.prepare('DELETE FROM leases WHERE run=?').run(run);
 db.prepare('INSERT OR REPLACE INTO samples VALUES(?,?,?)').run(at,resources.memory,resources.load);
 db.exec('DELETE FROM samples WHERE at NOT IN (SELECT at FROM samples ORDER BY at DESC LIMIT 500)');
 }));
 }
}

// Each batch member is authorized for one exact revision, never implicitly via a dependency.
export async function batch(home,targets,signal){
 const entries=Object.entries(targets);
 ensure(entries.length&&entries.length<=32,'Provide up to 32 project revisions');
 const projects=entries.map(([id,sha])=>{
 ensure(valid(id)&&/^[a-f0-9]{40}$/.test(sha),'Invalid batch selection');
 const p=project(home,id),r=identify(p.root);
 ensure(r.clean&&r.sha===sha,'Batch checkout changed');return p;
 });
 const last=store(home,db=>Object.fromEntries(db.prepare("SELECT json_extract(body,'$.project') project,max(at) at FROM audit WHERE kind='RUN' GROUP BY project").all().map(x=>[x.project,x.at])),true);
 const results=new Map();
 for(const p of order(projects,last)){
 if(signal.aborted)break;
 const deps=JSON.parse(p.deps);
 const blocked=deps.some(id=>{
 if(results.get(id)?.state!=='PASS')return true;
 const check=identify(project(home,id).root);return !check.clean||check.sha!==targets[id];
 });
 results.set(p.id,blocked?{state:'BLOCKED'}:await run(home,p.id,targets[p.id],{signal}));
 }
 return {complete:results.size===entries.length&&[...results.values()].every(r=>r.state==='PASS'),results:Object.fromEntries(results)};
}
