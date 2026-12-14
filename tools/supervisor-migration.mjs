// Migration of exact known releases only. No external PID termination, no provider requests.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {profileLayout,PROFILE_PORTS} from '../autopilot/profile-layout.mjs';
import {profileBusy} from '../autopilot/admission.mjs';
import {ownerAlive} from '../autopilot/state-io.mjs';
import {lifecycleStatus} from '../local/lifecycle.mjs';
import {verifyRelease} from './verify-release.mjs';
import {root,digest} from './installation.mjs';
export const PREVIEW2_DIGEST='5a13d1e9889ee66845c67f7169b25d7c264c927f9a467590dd5a09ff6497f2dd';
export const PREVIEW3_DIGEST='693e7e8ce28063289ee21ba05621c7ac0e18cc9130220d3dce3adf5d0d925f77';
export const PREVIEW4_DIGEST='e243b1e4395b49ef4e3d24878fffe5ea975d8f8f0814d20fdb42544619368b0d';
export const RC1_DIGEST='2c0bfd633b1f5e882278b9d6258567a2137b11da0ebd897e4f60e36742e990cc';
const prior=Object.freeze({'21.0.0-rc.1':RC1_DIGEST,'21.0.0-preview.4':PREVIEW4_DIGEST,'21.0.0-preview.3':PREVIEW3_DIGEST,'21.0.0-preview.2':PREVIEW2_DIGEST,'21.0.0-preview.1':'d590e6b1b697fdcaad39e1db256be1eb611d8ba815e36b3188742c781a2622a4'});
export function validateMigration({record,identity,profile,root,alive,busy,now=Date.now(),currentDigest}){
 if(busy!==false||alive!==true||!record||record.root!==root||!['RUNNING','UNRESPONSIVE','STARTING'].includes(record.state)||record.stop!==0||!Number.isSafeInteger(record.beat)||Math.abs(now-record.beat)>10000)throw Error('Supervisor identity or safety check failed');
 if(!/^[a-f0-9-]{36}$/.test(record.instance)||identity?.profile!==profile||identity.instance!==record.instance||identity.digest!==record.digest||!(prior[identity.version]===record.digest||currentDigest===record.digest))throw Error('Supervisor build identity mismatch');
 return {profile,version:identity.version,instance:record.instance,pid:record.pid,digest:record.digest};
}
const read=db=>db.prepare('SELECT * FROM supervisor WHERE slot=1').get();
async function observe(p){
 const res=await fetch('http://127.0.0.1:'+p.port+'/api/package',{headers:{'X-RepX-Monitor':'1'},redirect:'error',signal:AbortSignal.timeout(3000)});
 if(!res.ok)throw Error('Supervisor HTTP identity unavailable');return res.json();
}
export async function migrateSupervisors({confirm=null,layout=profileLayout}={}){
 await verifyRelease(root);
 const base=layout('primary').home;mkdirSync(base,{recursive:true});
 const lock=new DatabaseSync(join(base,'profile-admission.sqlite'));let held=false;const handles=[];
 try{
 lock.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');held=true;
 if(existsSync(join(base,'checkout-upgrade.json')))throw Error('Interrupted upgrade transaction requires rollback');
 const plan=[];
 for(const name of Object.keys(PROFILE_PORTS)){
 const p=layout(name),s=await lifecycleStatus(p);
 if(s.safeToStop!==true||profileBusy(p.home))throw Error('Profile busy or unknown: '+name);
 if(s.server==='STOPPED'&&s.supervisorAlive===false&&!['STATE_UNAVAILABLE','UNKNOWN','STOP_TIMEOUT','HEARTBEAT_STALE'].includes(s.supervisor))continue;
 const file=join(p.home,'dashboard-supervisor.sqlite');if(!existsSync(file))throw Error('Supervisor record missing: '+name);
 const db=new DatabaseSync(file,{readOnly:!confirm});handles.push(db);db.exec('PRAGMA busy_timeout=3000');
 const record=read(db),identity=await observe(p);
 const item=validateMigration({record,identity,profile:name,root,alive:ownerAlive(record?.pid),busy:profileBusy(p.home),currentDigest:digest(root)});
 plan.push({p,db,item});
 }
 const token=createHash('sha256').update(JSON.stringify(plan.map(({item})=>item))).digest('hex');
 if(!confirm)return {ok:true,mode:'review',token,profiles:plan.map(({item})=>({profile:item.profile,version:item.version})),stopped:[]};
 if(confirm!==token)throw Error('Supervisor plan changed; inspect again');
 const stopped=[];
 for(const {p,db,item} of plan){
 const record=read(db);validateMigration({record,identity:await observe(p),profile:p.name,root,alive:ownerAlive(record?.pid),busy:profileBusy(p.home),currentDigest:digest(root)});
 if(record.instance!==item.instance||record.pid!==item.pid||record.digest!==item.digest)throw Error('Supervisor changed after review');
 if(db.prepare('UPDATE supervisor SET stop=1 WHERE slot=1 AND instance=? AND pid=? AND root=? AND digest=? AND stop=0 AND state IN (\'RUNNING\',\'UNRESPONSIVE\',\'STARTING\')').run(item.instance,item.pid,root,item.digest).changes!==1)throw Error('Supervisor changed');
 let done=false;
 for(let i=0;i<80;i++){await delay(300);const r=read(db);if(r?.instance===item.instance&&r.state==='STOPPED'&&ownerAlive(item.pid)===false&&(await lifecycleStatus(p)).server==='STOPPED'){done=true;break}}
 if(!done)throw Error('Supervisor shutdown unconfirmed: '+p.name);
 stopped.push(p.name);
 }
 return {ok:true,mode:'migrated',stopped};
 }finally{for(const db of handles)db.close();try{if(held)lock.exec('ROLLBACK')}finally{lock.close()}}
}
