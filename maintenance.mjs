// V12 offline backup / verification / non-destructive recovery export.
// Never installs a snapshot over active data. No GitHub or privileged commands.
import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,lstat,realpath,readFile,writeFile,open,copyFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaultHistoryPath,defaultDeliveryDir,defaultOrchestrationPath} from './history.mjs';
import {loadWorkspaces,workspaceHistoryPath,PRIMARY} from './workspaces.mjs';
const MAX_DB=128*1024**2,MAX_ARCHIVE=1024**3,MAX_TOTAL=10*1024**3;
const SHA=/^[0-9a-f]{64}$/;
const equalPath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const fail=message=>Object.assign(Error(message),{safe:true});
const validName=n=>typeof n==='string'&&/^(?:history\/(?:primary|[a-f0-9]{64})\.sqlite(?:\.pipelines\.sqlite)?|orchestration\/orchestration\.sqlite|local-delivery\/(?:release-ledger\.sqlite|preview-ledger\.sqlite|library\/[a-f0-9]{64}\.tar\.gz))$/.test(n);
const kindFor=n=>n.endsWith('.pipelines.sqlite')?'pipelines':n.endsWith('orchestration.sqlite')?'orchestration':n.endsWith('release-ledger.sqlite')?'release':n.endsWith('preview-ledger.sqlite')?'preview':n.endsWith('.sqlite')?'history':'archive';
const schemas={history:['attempts','activity','control_claims'],pipelines:['plans','executions'],orchestration:['tasks','task_attempts','state_transitions','validation_runs','validation_gates','repair_packages','approvals','audit_log','agent_connections'],release:['releases','jobs','events','staging'],preview:['preview','preview_events']};
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function checked(p,dir=false){const s=await lstat(p);if(s.isSymbolicLink()||!(dir?s.isDirectory():s.isFile())||!equalPath(await realpath(p),path.resolve(p)))throw fail('Symbolic link, redirected path, or unexpected file type rejected.');return s;}
async function digest(p,cap){const s=await checked(p);if(s.size<1||s.size>cap)throw fail('Backup file outside allowed size range.');const f=await open(p,constants.O_RDONLY|(constants.O_NOFOLLOW||0));try{const st=await f.stat();if(!st.isFile()||st.size!==s.size)throw fail('File changed during verification.');const hash=createHash('sha256'),buf=Buffer.alloc(1024*1024);let size=0;while(true){const r=await f.read(buf,0,buf.length,null);if(!r.bytesRead)break;size+=r.bytesRead;if(size>cap)throw fail('Backup file exceeded size limit.');hash.update(buf.subarray(0,r.bytesRead));}const after=await f.stat();if(size!==s.size||after.size!==s.size||after.mtimeMs!==st.mtimeMs)throw fail('File changed during verification.');return {bytes:size,sha256:hash.digest('hex')};}finally{await f.close();}}
function dbInspect(file,kind,fn){const db=new DatabaseSync(file,{readOnly:true});try{db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF;');const result=db.prepare('PRAGMA quick_check').all();if(result.length!==1||Object.values(result[0])[0]!=='ok')throw fail('SQLite integrity check failed.');const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name));if(!schemas[kind]?.every(t=>tables.has(t)))throw fail('Backup database schema mismatch.');return fn?.(db);}finally{db.close();}}
async function offline(){for(const port of [8787,8788,8789,8790,8791]){const active=await new Promise((resolve,reject)=>{const s=net.createConnection({host:'127.0.0.1',port});s.setTimeout(1000);s.once('connect',()=>{s.destroy();resolve(true);});s.once('error',e=>{s.destroy();if(e.code==='ECONNREFUSED')resolve(false);else reject(fail('Could not establish that Studio is stopped.'));});s.once('timeout',()=>{s.destroy();reject(fail('Could not establish that Studio is stopped.'));});});if(active)throw fail('Stop all Studio monitors and preview services before maintenance.');}}
async function newRoot(destination){const root=path.resolve(destination);await checked(path.dirname(root),true);await mkdir(root,{mode:0o700});await checked(root,true);return root;}
async function ensureParent(root,name){const parent=path.dirname(path.join(root,name));await mkdir(parent,{recursive:true,mode:0o700});await checked(parent,true);}
async function sqliteSnapshot(src,dst,kind){await checked(src);for(const ext of ['-wal','-shm','-journal'])if(await exists(src+ext))await checked(src+ext);dbInspect(src,kind);const db=new DatabaseSync(src,{readOnly:true});try{await backup(db,dst);}finally{db.close();}const standalone=new DatabaseSync(dst);try{standalone.exec('PRAGMA journal_mode=DELETE;');}finally{standalone.close();}dbInspect(dst,kind);return digest(dst,MAX_DB);}
async function archiveCopy(src,dst,expected){const before=await digest(src,MAX_ARCHIVE);if(before.sha256!==expected.digest||before.bytes!==expected.bytes)throw fail('Archive does not match release ledger.');await copyFile(src,dst,constants.COPYFILE_EXCL);const after=await digest(dst,MAX_ARCHIVE);if(after.sha256!==before.sha256||after.bytes!==before.bytes)throw fail('Copied archive failed integrity verification.');return after;}
function releaseRows(file){return dbInspect(file,'release',db=>{const rows=db.prepare('SELECT id,commit_sha,digest,bytes FROM releases LIMIT 101').all();if(rows.length>100||rows.some(r=>!SHA.test(r.id)||!SHA.test(r.digest)||!/^[a-f0-9]{40}$/.test(r.commit_sha)||!Number.isSafeInteger(r.bytes)||r.bytes<1||r.bytes>MAX_ARCHIVE||createHash('sha256').update(`${r.commit_sha}:${r.digest}`).digest('hex')!==r.id))throw fail('Invalid release ledger entries.');const p=db.prepare('SELECT current_id,previous_id FROM staging WHERE singleton=1').get();if(!p||[p.current_id,p.previous_id].some(id=>id!==null&&!rows.some(r=>r.id===id)))throw fail('Staging points to missing release.');return rows;});}
export async function createBackup(destination,{history=defaultHistoryPath(),delivery=defaultDeliveryDir(),orchestration=defaultOrchestrationPath(),profiles=loadWorkspaces(),requireOffline=offline}={}){
 await requireOffline();const root=await newRoot(destination),entries=[],missing=[];let total=0;
 const add=(name,info)=>{total+=info.bytes;if(total>MAX_TOTAL)throw fail('Backup capacity exceeded.');entries.push({name,kind:kindFor(name),...info});};
 const dbs=[['history/primary.sqlite',history],['history/primary.sqlite.pipelines.sqlite',history+'.pipelines.sqlite'],['orchestration/orchestration.sqlite',orchestration],['local-delivery/release-ledger.sqlite',path.join(delivery,'release-ledger.sqlite')],['local-delivery/preview-ledger.sqlite',path.join(delivery,'preview-ledger.sqlite')]];
 for(const p of profiles.filter(p=>p.repository.toLowerCase()!==PRIMARY.toLowerCase()))dbs.push([`history/${createHash('sha256').update(p.repository.toLowerCase()).digest('hex')}.sqlite`,workspaceHistoryPath(p.repository,history)]);
 for(const [name,src] of dbs){if(!await exists(src)){missing.push(name);continue;}const dst=path.join(root,name);await ensureParent(root,name);add(name,await sqliteSnapshot(src,dst,kindFor(name)));}
 const ledger=path.join(root,'local-delivery/release-ledger.sqlite');if(await exists(ledger)){for(const row of releaseRows(ledger)){const name=`local-delivery/library/${row.id}.tar.gz`;await ensureParent(root,name);if(total+row.bytes>MAX_TOTAL)throw fail('Backup capacity exceeded.');add(name,await archiveCopy(path.join(delivery,'library',`${row.id}.tar.gz`),path.join(root,name),row));}}
 if(!entries.length)throw fail('No existing Studio databases found. No complete backup created.');await requireOffline();const manifest={format:1,createdAt:new Date().toISOString(),entries,missing,totalBytes:total,scope:'configured Studio databases and indexed release archives; not application data or inbox'};
 await writeFile(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});await verifyBackup(root);return {root,files:entries.length,totalBytes:total,missing};
}
export async function verifyBackup(directory){const root=path.resolve(directory);await checked(root,true);const mp=path.join(root,'manifest.json'),st=await checked(mp);if(st.size>128*1024)throw fail('Invalid backup manifest size.');const m=JSON.parse(await readFile(mp,'utf8'));if(m?.format!==1||!Array.isArray(m.entries)||!m.entries.length||m.entries.length>110||!Array.isArray(m.missing)||!m.missing.every(n=>validName(n)&&kindFor(n)!=='archive'))throw fail('Invalid backup manifest.');const names=new Set();let total=0;for(const e of m.entries){if(!e||!validName(e.name)||names.has(e.name)||e.kind!==kindFor(e.name)||!SHA.test(e.sha256)||!Number.isSafeInteger(e.bytes))throw fail('Invalid backup entry.');names.add(e.name);const file=path.join(root,e.name),actual=await digest(file,e.kind==='archive'?MAX_ARCHIVE:MAX_DB);if(actual.sha256!==e.sha256||actual.bytes!==e.bytes)throw fail('Backup checksum mismatch.');total+=actual.bytes;if(total>MAX_TOTAL)throw fail('Backup capacity exceeded.');if(e.kind!=='archive'){for(const ext of ['-wal','-shm','-journal'])if(await exists(file+ext))throw fail('Unexpected SQLite sidecar in backup.');dbInspect(file,e.kind);}}
 if(total!==m.totalBytes)throw fail('Backup total does not match manifest.');const ledger=names.has('local-delivery/release-ledger.sqlite')?releaseRows(path.join(root,'local-delivery/release-ledger.sqlite')):[];const expected=new Set(ledger.map(r=>`local-delivery/library/${r.id}.tar.gz`));if([...names].filter(n=>kindFor(n)==='archive').length!==expected.size||[...expected].some(n=>!names.has(n)))throw fail('Backup archive inventory does not match ledger.');for(const r of ledger){const e=m.entries.find(e=>e.name===`local-delivery/library/${r.id}.tar.gz`);if(e.sha256!==r.digest||e.bytes!==r.bytes)throw fail('Backup archive checksum does not match ledger.');}if(names.has('local-delivery/preview-ledger.sqlite'))dbInspect(path.join(root,'local-delivery/preview-ledger.sqlite'),'preview',db=>{const p=db.prepare('SELECT current_id,previous_id FROM preview WHERE singleton=1').get();if(!p||[p.current_id,p.previous_id].some(id=>id!==null&&!ledger.some(r=>r.id===id)))throw fail('Preview ledger points to missing release.');});return m;
}
// Recovery is deliberately an inspection export, not an active database restore.
export async function exportRecovery(source,destination){const manifest=await verifyBackup(source),root=await newRoot(destination);for(const e of manifest.entries){await ensureParent(root,e.name);await copyFile(path.join(source,e.name),path.join(root,e.name),constants.COPYFILE_EXCL);}await writeFile(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});await verifyBackup(root);await writeFile(path.join(root,'RECOVERY-REVIEW.txt'),'Inspection copy only. Do not replace active databases with this snapshot. Reconcile newer control claims and operation journals first. Keep all remote controls disabled until recovery is explicitly reviewed.\n',{flag:'wx',mode:0o600});return {root,files:manifest.entries.length};}
export async function migrateDeliveryDirectory(legacyDir,targetDir,{requireOffline=offline}={}){
 await requireOffline();
 const src=path.resolve(legacyDir),dst=path.resolve(targetDir);
 if(equalPath(src,dst))throw fail('Source and destination delivery directories must differ.');
 await checked(src,true);
 const srcLedger=path.join(src,'release-ledger.sqlite');
 if(!await exists(srcLedger))throw fail('Legacy release ledger not found.');
 const releases=releaseRows(srcLedger);
 const srcPreview=path.join(src,'preview-ledger.sqlite');
 const hasPreview=await exists(srcPreview);
 if(hasPreview)dbInspect(srcPreview,'preview');
 if(await exists(dst)){
  await checked(dst,true);
  const dstLedger=path.join(dst,'release-ledger.sqlite');
  if(await exists(dstLedger)){
   const existing=releaseRows(dstLedger);
   const st=dbInspect(dstLedger,'release',db=>db.prepare('SELECT current_id,previous_id,generation FROM staging WHERE singleton=1').get());
   if(existing.length>0||st.generation>0||st.current_id||st.previous_id)throw fail('Target delivery directory already contains releases or staging state. Refusing to merge or overwrite.');
  }
 }else{await mkdir(dst,{recursive:true,mode:0o700});await checked(dst,true);}
 const dstLibrary=path.join(dst,'library');
 if(!await exists(dstLibrary)){await mkdir(dstLibrary,{recursive:true,mode:0o700});}
 await checked(dstLibrary,true);
 await sqliteSnapshot(srcLedger,path.join(dst,'release-ledger.sqlite')+'.migrating','release');
 const {rename}=await import('node:fs/promises');
 await rename(path.join(dst,'release-ledger.sqlite')+'.migrating',path.join(dst,'release-ledger.sqlite'));
 if(hasPreview){
  await sqliteSnapshot(srcPreview,path.join(dst,'preview-ledger.sqlite')+'.migrating','preview');
  await rename(path.join(dst,'preview-ledger.sqlite')+'.migrating',path.join(dst,'preview-ledger.sqlite'));
 }
 let copiedArchives=0;
 if(releases.length){
  const srcLib=path.join(src,'library');
  await checked(srcLib,true);
  for(const row of releases){
   await archiveCopy(path.join(srcLib,`${row.id}.tar.gz`),path.join(dstLibrary,`${row.id}.tar.gz`),row);
   copiedArchives++;
  }
 }
 return {source:src,destination:dst,releases:releases.length,copiedArchives,previewMigrated:hasPreview,sourcePreserved:true};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const [action,a,b,...extra]=process.argv.slice(2);if(extra.length)throw fail('Unexpected arguments.');if(action==='backup'&&a&&!b)console.log(JSON.stringify(await createBackup(a),null,2));else if(action==='verify'&&a&&!b){const m=await verifyBackup(a);console.log(`Verified ${m.entries.length} files; ${m.totalBytes} bytes. Checksums and SQLite structure match; not a signed backup.`);}else if(action==='recover'&&a&&b)console.log(JSON.stringify(await exportRecovery(a,b),null,2));else if(action==='migrate-delivery'&&a&&b)console.log(JSON.stringify(await migrateDeliveryDirectory(a,b),null,2));else throw fail('Usage: node maintenance.mjs backup NEW_DIR | verify BACKUP_DIR | recover BACKUP_DIR NEW_INSPECTION_DIR | migrate-delivery LEGACY_DIR TARGET_DIR');}catch(e){console.error(e.safe?e.message:'Maintenance failed. Preserve any incomplete output; do not install it. Check local paths, disk capacity and permissions.');process.exitCode=1;}
}
