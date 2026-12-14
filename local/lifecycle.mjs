// Local dashboard supervision only. No provider or verification calls.
import {DatabaseSync} from 'node:sqlite';
import {spawn,fork,execFile} from 'node:child_process';
import {existsSync,mkdirSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {homedir} from 'node:os';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import {ownerAlive} from '../autopilot/state-io.mjs';
import {profileBusy} from '../autopilot/admission.mjs';
import {RELEASE_VERSION} from '../release-info.mjs';
import {verifyRelease} from '../tools/verify-release.mjs';
const script=fileURLToPath(import.meta.url),root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const hash=()=>createHash('sha256').update(readFileSync(join(root,'RELEASE-MANIFEST.json'))).digest('hex');
const dbPath=p=>join(p.home,'dashboard-supervisor.sqlite');
const clock=()=>Date.now();
function database(p,create=false){
 if(!create&&!existsSync(dbPath(p)))return null;
 if(create)mkdirSync(p.home,{recursive:true});
 const db=new DatabaseSync(dbPath(p),{readOnly:!create});
 db.exec('PRAGMA busy_timeout=3000');
 if(create)db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS supervisor (slot INTEGER PRIMARY KEY CHECK(slot=1), instance TEXT NOT NULL, pid INTEGER NOT NULL, root TEXT NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL, beat INTEGER NOT NULL, child INTEGER, restarts INTEGER NOT NULL, stop INTEGER NOT NULL, detail TEXT NOT NULL)');
 return db;
}
const read=db=>db?.prepare('SELECT * FROM supervisor WHERE slot=1').get()||null;
function readRecord(p){const db=database(p);try{return read(db)}finally{db?.close()}}
export function orchestrationLayout(rootBase=process.env.LOCALAPPDATA||homedir()){
 return {
  port:Number(process.env.STUDIO_ORCHESTRATION_PORT||8798),
  dataDir:resolve(process.env.STUDIO_ORCHESTRATION_DATA_DIR||join(rootBase,'CI-CD-Studio-RC1-Orchestration')),
 };
}
export async function probeOrchestration(orch=orchestrationLayout(),send=fetch){
 try{
  const r=await send(`http://127.0.0.1:${orch.port}/api/health`,{headers:{'X-RepX-Monitor':'1'},redirect:'error',signal:AbortSignal.timeout(1500)});
  if(!r.ok)return {state:'CONFLICT',port:orch.port};
  const data=await r.json();
  const sameRoot=typeof data.studioDir==='string'&&resolve(data.studioDir).toLowerCase()===root.toLowerCase();
  const sameData=!data.dataDir||resolve(data.dataDir).toLowerCase()===resolve(orch.dataDir).toLowerCase();
  const state=(data.releaseVersion===RELEASE_VERSION&&sameRoot&&sameData)?'MATCH':'DIFFERENT';
  return {state,port:orch.port,version:data.releaseVersion||null,pid:data.pid||null,instanceId:data.instanceId||null,studioDir:data.studioDir||null,dataDir:data.dataDir||null,validatingCount:data.orchestration?.validatingCount??0,activeTasks:data.orchestration?.activeTasks??0};
 }catch(e){return {state:e?.cause?.code==='ECONNREFUSED'||e?.code==='ECONNREFUSED'?'STOPPED':'UNREACHABLE',port:orch.port}}
}
export async function probeLegacy8787(send=fetch){
 try{
  const r=await send('http://127.0.0.1:8787/api/health',{headers:{'X-RepX-Monitor':'1'},redirect:'error',signal:AbortSignal.timeout(1000)});
  if(!r.ok)return {running:false,port:8787};
  const d=await r.json();
  return {running:true,port:8787,version:d.releaseVersion||null,pid:d.pid||null,studioDir:d.studioDir||null};
 }catch{return {running:false,port:8787}}
}
export async function probeProfile(p,send=fetch){
 try{
  const r=await send(`http://127.0.0.1:${p.port}/api/package`,{headers:{'X-RepX-Monitor':'1'},redirect:'error',signal:AbortSignal.timeout(1500)});
  if(!r.ok)return {state:'CONFLICT'};
  const data=await r.json();
  if(data.version!==RELEASE_VERSION||data.digest!==hash()||data.profile!==p.name)return {state:'DIFFERENT',version:typeof data.version==='string'?data.version.slice(0,48):null};
  return {state:'MATCH',version:data.version,instance:typeof data.instance==='string'?data.instance:null};
 }catch(e){return {state:e?.cause?.code==='ECONNREFUSED'||e?.code==='ECONNREFUSED'?'STOPPED':'UNREACHABLE'}}
}
export function safeToStop(p){
 try{return !profileBusy(p.home)}catch{return false}
}
export async function lifecycleStatus(p){
 const observed=await probeProfile(p);let record;
 try{record=readRecord(p)}catch{return {profile:p.name,port:p.port,server:observed.state,supervisor:'STATE_UNAVAILABLE'}}
 const age=record?Math.max(0,Math.floor((clock()-record.beat)/1000)):null;
 const alive=record?ownerAlive(record.pid):false;
 const owns=record&&record.root===root&&record.digest===hash();
 const managed=!!(owns&&alive===true&&observed.instance===record.instance&&observed.state==='MATCH');
 const supervisor=!record?'NONE':!owns?'OTHER_BUILD':alive===null?'UNKNOWN':alive===false?(['STOPPED','FAILED'].includes(record.state)?record.state:'INTERRUPTED'):age>10?'HEARTBEAT_STALE':record.state;
 const extra=(p.name==='primary'&&p.port===8795&&process.env.STUDIO_DISABLE_ORCHESTRATION!=='1')
  ?{orchestration:await probeOrchestration(),legacyService:await probeLegacy8787()}
  :{};
 return {profile:p.name,port:p.port,server:observed.state,version:observed.version||null,managed,supervisor,supervisorAlive:alive,heartbeatSeconds:age,restarts:record?.restarts??0,safeToStop:safeToStop(p),...extra,checkedAt:new Date().toISOString()};
}
function claim(db,p,id){
 db.exec('BEGIN IMMEDIATE');
 try{
  const old=read(db);
  if(old&&ownerAlive(old.pid)!==false)throw Error('Supervisor already present or its identity is uncertain. No process was stopped.');
  db.prepare('INSERT OR REPLACE INTO supervisor VALUES (1,?,?,?,?,?,?,?,?,?,?)').run(id,process.pid,root,hash(),'STARTING',clock(),null,0,0,'');
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e}
}
export async function supervise(p,id){
 if(existsSync(join(profileLayout('primary').home,'checkout-upgrade.json')))throw Error('Checkout upgrade is incomplete.');
 await verifyRelease();
 if((await probeProfile(p)).state!=='STOPPED')throw Error('Port is not confirmed free.');
 const manageOrch=p.name==='primary'&&p.port===8795&&process.env.STUDIO_DISABLE_ORCHESTRATION!=='1';
 const orch=manageOrch?orchestrationLayout():null;
 const db=database(p,true);let claimed=false,child=null,orchChild=null,orchEnded=true,shutdown=false,failures=[],restarts=0;
 const update=(state,detail='')=>db.prepare('UPDATE supervisor SET state=?,beat=?,child=?,restarts=?,detail=? WHERE instance=?').run(state,clock(),child?.pid??null,restarts,detail,id);
 const spawnOrchIfNeeded=async()=>{
  if(!manageOrch||!orch||!orchEnded||shutdown)return;
  const oState=await probeOrchestration(orch);
  if(oState.state==='STOPPED'){
   orchEnded=false;
   orchChild=fork(join(root,'server.mjs'),[`--port=${orch.port}`,`--data-dir=${orch.dataDir}`,`--studio-root=${root}`,`--instance-id=${id}`,'--controls','--no-background','--supervised'],{cwd:root,execArgv:[],env:{...process.env,REPX_DATA_DIR:orch.dataDir,REPX_INSTANCE_ID:id},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
   orchChild.once('exit',()=>{orchEnded=true;orchChild=null;});
   orchChild.once('error',()=>{orchEnded=true;orchChild=null;});
  }
 };
 try{
  claim(db,p,id);claimed=true;
  process.on('SIGTERM',()=>{shutdown=true});process.on('SIGINT',()=>{shutdown=true});
  while(!shutdown){
   if(read(db)?.stop)break;
   if((await probeProfile(p)).state!=='STOPPED'){update('FAILED','Port not free');return;}
   await spawnOrchIfNeeded();
   child=fork(join(root,'local/server.mjs'),[`--port=${p.port}`,'--supervised'],{cwd:root,execArgv:[],env:{...process.env,REPX_AUTOMATION_HOME:p.home,REPX_STUDIO_PROFILE:p.name,REPX_DASHBOARD_INSTANCE:id},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
   let ended=false;child.once('exit',()=>{ended=true});child.once('error',()=>{ended=true});
   const started=clock();let sent=false,stopAt=0;
   while(!ended){
    const request=read(db)?.stop;
    const orchValidating=manageOrch?(await probeOrchestration(orch)).validatingCount>0:false;
    if(request&&!shutdown&&(!safeToStop(p)||orchValidating)){
     db.prepare('UPDATE supervisor SET stop=0 WHERE instance=?').run(id);update('RUNNING','Stop refused: verification or recovery state is active');
    }else if((shutdown||request)&&!sent){
     shutdown=true;sent=true;stopAt=clock();
     if(child.connected)child.send({type:'studio-dashboard-stop'},()=>{});
     if(orchChild?.connected)orchChild.send({type:'studio-dashboard-stop'},()=>{});
    }
    if(sent){update('STOPPING');if(clock()-stopAt>7000){update('STOP_TIMEOUT','Child shutdown unconfirmed; no external PID termination');return}}
    else{
     if(manageOrch&&orchEnded)await spawnOrchIfNeeded();
     const s=await probeProfile(p);const matches=s.state==='MATCH'&&s.instance===id;
     update(matches?'RUNNING':clock()-started>15000?'UNRESPONSIVE':'STARTING');
    }
    await delay(750);
   }
   child=null;
   if(shutdown||read(db)?.stop)break;
   failures=failures.filter(x=>clock()-x<300000);failures.push(clock());
   if(failures.length>=4){update('FAILED','Restart limit reached');return;}
   restarts++;update('BACKOFF');await delay(1000*failures.length);
  }
  if(orchChild?.connected)orchChild.send({type:'studio-dashboard-stop'},()=>{});
  update('STOPPED');
 }finally{if(child?.connected)child.disconnect();if(orchChild?.connected)orchChild.disconnect();if(claimed)db.close();else db?.close()}
}
async function waitFor(p,predicate,ms=24000){const end=clock()+ms;let state;do{state=await lifecycleStatus(p);if(predicate(state))return state;await delay(300)}while(clock()<end);throw Error('Lifecycle operation not confirmed: '+state?.server+' / '+state?.supervisor)}
export async function startManaged(p){
 if(existsSync(join(profileLayout('primary').home,'checkout-upgrade.json')))throw Error('Checkout upgrade is incomplete. Recover it before starting Studio.');
 await verifyRelease();const current=await lifecycleStatus(p);
 if(current.server==='MATCH')return current;
 if(current.server!=='STOPPED')throw Error('Port '+p.port+' is not confirmed free. Close the other dashboard normally.');
 const record=readRecord(p);
 if(record&&ownerAlive(record.pid)!==false)throw Error('A supervisor is already present or unconfirmed. Inspect status.');
 const id=randomUUID();const child=spawn(process.execPath,[script,'supervise',p.name,id],{cwd:root,detached:true,windowsHide:true,stdio:'ignore'});
 child.on('error',()=>{});child.unref();
 const waitOrch=p.name==='primary'&&p.port===8795&&process.env.STUDIO_DISABLE_ORCHESTRATION!=='1';
 return waitFor(p,s=>s.managed&&s.supervisor==='RUNNING'&&(!waitOrch||['MATCH','DIFFERENT','CONFLICT'].includes(s.orchestration?.state)));
}
export async function stopManaged(p){
 const current=await lifecycleStatus(p);const record=readRecord(p);
 if(current.server==='STOPPED'&&(!record||ownerAlive(record.pid)===false))return current;
 if(!record||record.root!==root||record.digest!==hash()||ownerAlive(record.pid)!==true)throw Error('No confirmed supervisor for this installation. Close an unmanaged foreground dashboard normally.');
 if(!safeToStop(p)||current.orchestration?.validatingCount>0)throw Error('Active verification or recovery state. Finish or cancel the job before stopping the dashboard.');
 const db=database(p,true);try{const changed=db.prepare('UPDATE supervisor SET stop=1 WHERE instance=? AND pid=? AND root=? AND digest=?').run(record.instance,record.pid,root,hash());if(changed.changes!==1)throw Error('Supervisor changed. Inspect again.')}finally{db.close()}
 return waitFor(p,s=>s.server==='STOPPED'&&s.supervisor==='STOPPED'&&s.supervisorAlive===false);
}
async function main(){
 const [action='status',name='primary',extra,...rest]=process.argv.slice(2);const p=profileLayout(name);
 if(rest.length)throw Error('Unexpected arguments.');
 if(action==='supervise'&&/^[a-f0-9-]{36}$/.test(extra||''))return supervise(p,extra);
 if(extra&&!(action==='start'&&extra==='--open'))throw Error('Unexpected argument.');
 let result;if(action==='status')result=await lifecycleStatus(p);else if(action==='start')result=await startManaged(p);else if(action==='stop')result=await stopManaged(p);else if(action==='restart'){await stopManaged(p);result=await startManaged(p)}else throw Error('Use start, stop, restart or status.');
 console.log(JSON.stringify(result,null,2));
 if(action==='start'&&extra==='--open'&&result.server==='MATCH'&&process.platform==='win32')execFile('rundll32.exe',['url.dll,FileProtocolHandler',`http://127.0.0.1:${p.port}/`],{windowsHide:true},()=>{});
}
if(process.argv[1]&&resolve(process.argv[1])===script)main().catch(e=>{console.error(e.message);process.exitCode=1});
