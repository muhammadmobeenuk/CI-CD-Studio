// Run from an independently extracted, verified V21 preview full release. Never from target.
import {inspectScripts} from './installation.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, mkdirSync, unlinkSync, rmdirSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { verifyRelease } from './verify-release.mjs';
import { RELEASE_VERSION } from '../release-info.mjs';
import { durableWrite, readState, writeState } from '../autopilot/state-io.mjs';
import { profileLayout, PROFILE_PORTS } from '../autopilot/profile-layout.mjs';
import { profileBusy } from '../autopilot/admission.mjs';
import { lifecycleStatus } from '../local/lifecycle.mjs';
const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const oldDigests=new Set([
 'e243b1e4395b49ef4e3d24878fffe5ea975d8f8f0814d20fdb42544619368b0d', // 21.0.0-preview.4
 '2c0bfd633b1f5e882278b9d6258567a2137b11da0ebd897e4f60e36742e990cc', // 21.0.0-rc.1
]);
const manifest='RELEASE-MANIFEST.json', sha=b=>createHash('sha256').update(b).digest('hex');
const inside=(parent,child)=>{const r=relative(parent,child);return !r||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep))};
function checkedPath(base,name){
 if(!name.split('/').every(x=>/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x)))throw Error('Invalid package path');
 let p=base;const parts=name.split('/');for(let i=0;i<parts.length;i++){
  p=join(p,parts[i]);let s;try{s=lstatSync(p)}catch(e){if(e.code==='ENOENT')continue;throw e}
  if(s.isSymbolicLink()||(i<parts.length-1?!s.isDirectory():!s.isFile()))throw Error('Redirected package path: '+name);
 }
 return p;
}
const bytes=(base,name)=>{const p=checkedPath(base,name);try{return readFileSync(p)}catch(e){if(e.code==='ENOENT')return null;throw e}};
const digest=b=>b===null?null:sha(b);
function entries(base){
 const m=bytes(base,manifest);if(!m)throw Error('Manifest absent');const data=JSON.parse(m);
 const map=new Map();const seen=new Set();
 if(!Array.isArray(data.files)||!data.files.length||data.files.length>1000)throw Error('Invalid manifest inventory');
 for(const e of data.files){const key=e.path?.toLowerCase();if(!key||key===manifest.toLowerCase()||seen.has(key)||!/^[a-f0-9]{64}$/.test(e.sha256)||!Number.isSafeInteger(e.bytes)||e.bytes<0||e.bytes>16777216)throw Error('Invalid manifest entry');seen.add(key);const b=bytes(base,e.path);if(!b||sha(b)!==e.sha256||b.length!==e.bytes)throw Error('Invalid package file: '+e.path);map.set(e.path,e.sha256)}
 map.set(manifest,sha(m));return map;
}
function copyChecked(from,to,map){for(const [name,hash] of map){const b=bytes(from,name);if(digest(b)!==hash)throw Error('Package changed: '+name);durableWrite(checkedPath(to,name),b)}}
// The verified old and new trees are immutable inputs; never trust paths from an arbitrary journal.
export function reconcileFiles(target,oldDir,newDir,direction,{afterFile=()=>{}}={}){
 if(!['apply','rollback'].includes(direction))throw Error('Invalid direction');
 const old=entries(oldDir),next=entries(newDir);const cases=new Map();for(const name of [...old.keys(),...next.keys()]){const key=name.toLowerCase();if(cases.has(key)&&cases.get(key)!==name)throw Error('Case-changing package path requires manual migration');cases.set(key,name)}const names=[...new Set([...old.keys(),...next.keys()])].filter(n=>n!==manifest).sort();names.push(manifest);
 const want=direction==='apply'?next:old, source=direction==='apply'?newDir:oldDir;
 // All conflicts must be detected before the first write. Recheck each file at mutation.
 const inspect=name=>{const current=digest(bytes(target,name));if(current!==(old.get(name)??null)&&current!==(next.get(name)??null))throw Error('Unexpected local bytes; preserve and inspect: '+name);return current};
 for(const name of names)inspect(name);
 for(const name of names){const current=inspect(name),hash=want.get(name)??null;if(current===hash)continue;
  const p=checkedPath(target,name);if(hash===null){unlinkSync(p);let d=dirname(p);while(d!==target){try{rmdirSync(d)}catch{break}d=dirname(d)}}else{const b=bytes(source,name);if(digest(b)!==hash)throw Error('Backup changed');durableWrite(p,b)}afterFile(name);
 }
 return {files:want.size-1,direction};
}
function runAt(target,args){return execFileSync(process.execPath,args,{cwd:target,encoding:'utf8',windowsHide:true,timeout:40000,stdio:['ignore','pipe','pipe']})}
function ensureTarget(target){if(target===root||inside(target,root)||inside(root,target))throw Error('Extract full release outside the target checkout.');if(!lstatSync(target).isDirectory())throw Error('Invalid target');}
export function stopPlan(observations){
 for(const s of observations){
  if(s.safeToStop!==true)throw Error('Profile busy or unknown: '+s.profile);
  if(s.server==='STOPPED'&&s.supervisorAlive===false)continue;
  if(!s.managed||s.server!=='MATCH'||s.supervisor!=='RUNNING'||s.supervisorAlive!==true||!Number.isFinite(s.heartbeatSeconds)||s.heartbeatSeconds>10)throw Error('Supervisor ownership or health not confirmed: '+s.profile);
 }
 return observations.filter(s=>s.managed&&s.server==='MATCH').map(s=>s.profile);
}
export function inspectTarget(target){
 target=realpathSync(target);ensureTarget(target);
 const identity=digest(bytes(target,manifest));
 if(!oldDigests.has(identity)&&identity!==digest(bytes(root,manifest)))throw Error('Unsupported baseline. Keep the current installation intact.');
 entries(target);runAt(target,['tools/verify-release.mjs']);
 const profiles=Object.keys(PROFILE_PORTS).map(name=>{
 const status=JSON.parse(runAt(target,['local/lifecycle.mjs','status',name]));
 if(status.profile!==name)throw Error('Profile mismatch');
 return status;
 });
 return {profiles,stop:stopPlan(profiles)};
}
async function ensureIdle({stopOld=false,target}={}){
 if(stopOld){
  const {stop}=inspectTarget(target);
  for(const name of stop)runAt(target,['local/lifecycle.mjs','stop',name]);
 }
 for(const name of Object.keys(PROFILE_PORTS)){
  const p=profileLayout(name);if(profileBusy(p.home))throw Error('Active or unresolved verification: '+name);

  const s=await lifecycleStatus(p);if(s.server!=='STOPPED'||s.supervisorAlive!==false||s.safeToStop!==true||['UNKNOWN','STATE_UNAVAILABLE','STOP_TIMEOUT','HEARTBEAT_STALE'].includes(s.supervisor))throw Error('Profile not confirmed stopped: '+name);
 }
}
async function locked(fn){const base=profileLayout('primary').home;mkdirSync(base,{recursive:true});const db=new DatabaseSync(join(base,'profile-admission.sqlite'));let held=false;try{db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE');held=true;return await fn(join(base,'checkout-upgrade.json'))}finally{try{if(held)db.exec('ROLLBACK')}finally{db.close()}}}
export async function upgradeCheckout(target){
 target=realpathSync(target);ensureTarget(target);await verifyRelease(root);
 return locked(async marker=>{
  if(existsSync(marker))throw Error('Interrupted upgrade exists. Use status or rollback.');
  const targetDigest=digest(bytes(target,manifest));
  if(!oldDigests.has(targetDigest))throw Error('Target is not an exact verified V21 baseline (Preview 4 or RC1). No changes made.');
  inspectScripts(root);const old=entries(target),next=entries(root);runAt(target,['tools/verify-release.mjs']);
  await ensureIdle({stopOld:true,target});
  const backup=join(dirname(target),'Studio-upgrade-backup-'+randomUUID());mkdirSync(backup,{mode:0o700});const before=join(backup,'before'),after=join(backup,'after');mkdirSync(before);mkdirSync(after);
  copyChecked(target,before,old);copyChecked(root,after,next);entries(before);entries(after);await ensureIdle();
  const journal={schema:1,target,backup,oldDigest:targetDigest,newDigest:next.get(manifest),state:'APPLYING',at:new Date().toISOString()};
  writeState(join(backup,'transaction.json'),journal);writeState(marker,journal);console.log('Recovery backup: '+backup);
  try{reconcileFiles(target,before,after,'apply');await ensureIdle();runAt(target,['tools/verify-release.mjs']);runAt(target,['tools/build-frontend.mjs','--check']);writeState(join(backup,'transaction.json'),{...journal,state:'APPLIED'});unlinkSync(marker);return {ok:true,backup,version:RELEASE_VERSION,restart:'manual after tests'}}
  catch(e){try{await ensureIdle();reconcileFiles(target,before,after,'rollback');runAt(target,['tools/verify-release.mjs']);writeState(join(backup,'transaction.json'),{...journal,state:'ROLLED_BACK'});unlinkSync(marker)}catch{throw Error('Upgrade interrupted; rollback not confirmed. Preserve backup and marker. '+backup)}throw Error('Upgrade reverted: '+e.message)}
 });
}
function verifiedTransaction(j,target){
 if(!j||j.schema!==1||j.target!==target||!oldDigests.has(j.oldDigest)||j.newDigest!==digest(bytes(root,manifest)))throw Error('No matching upgrade transaction.');
 const backup=realpathSync(j.backup);if(dirname(backup)!==dirname(target)||!/^Studio-upgrade-backup-[a-f0-9-]{36}$/.test(backup.split(sep).at(-1)))throw Error('Invalid backup location');
 const before=join(backup,'before'),after=join(backup,'after');for(const d of [before,after])if(realpathSync(d)!==d||!lstatSync(d).isDirectory())throw Error('Invalid backup directory');
 if(digest(bytes(before,manifest))!==j.oldDigest||digest(bytes(after,manifest))!==j.newDigest)throw Error('Backup manifest mismatch');
 entries(before);entries(after);return {backup,before,after};
}
export async function rollbackCheckout(target,appliedBackup=null){target=realpathSync(target);ensureTarget(target);await verifyRelease(root);return locked(async marker=>{
 let j=readState(marker);
 if(appliedBackup){
  if(j)throw Error('Interrupted transaction exists; use rollback without backup argument.');
  const b=realpathSync(appliedBackup);j=readState(join(b,'transaction.json'));if(j?.state!=='APPLIED'||j.backup!==b)throw Error('Not a completed upgrade backup.');
  verifiedTransaction(j,target);if(digest(bytes(target,manifest))!==j.newDigest)throw Error('Target differs from upgraded build.');entries(target);runAt(target,['tools/verify-release.mjs']);await ensureIdle({stopOld:true,target});
  j={...j,state:'ROLLING_BACK'};writeState(marker,j);
 }
 const {backup,before,after}=verifiedTransaction(j,target);
 await ensureIdle();reconcileFiles(target,before,after,'rollback');runAt(target,['tools/verify-release.mjs']);writeState(join(backup,'transaction.json'),{...j,state:'ROLLED_BACK'});unlinkSync(marker);return {ok:true,state:'ROLLED_BACK',backup};
 })}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const [action,target,backup,...extra]=process.argv.slice(2);if(extra.length||!['apply','rollback','status'].includes(action)||!target||(backup&&action!=='rollback'))throw Error('Use apply|rollback|status TARGET [BACKUP for completed rollback] from extracted full release.');const result=action==='status'?{transaction:readState(join(profileLayout('primary').home,'checkout-upgrade.json'))}:await (action==='apply'?upgradeCheckout(target):rollbackCheckout(target,backup));console.log(JSON.stringify(result,null,2))}catch(e){console.error(e.message);process.exitCode=1}
}
