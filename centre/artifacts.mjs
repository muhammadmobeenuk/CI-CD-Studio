import {join} from 'node:path';
import {existsSync,lstatSync,readFileSync,readdirSync,mkdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {hash} from './intelligence.mjs';
import {ensure,git,identify,project,inspect} from './projects.mjs';
import {evidenceReview} from './assurance.mjs';
import {store,atomic,record,integrity} from './store.mjs';
import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {writeState} from '../autopilot/state-io.mjs';
export function measurements(root,at){
 const result={};
 const cov=join(root,'coverage','coverage-summary.json');
 if(existsSync(cov)&&lstatSync(join(root,'coverage')).isDirectory()&&lstatSync(cov).isFile()&&lstatSync(cov).size<2**22&&lstatSync(cov).mtimeMs>=at){
 const pct=JSON.parse(readFileSync(cov,'utf8')).total?.lines?.pct;
 if(Number.isFinite(pct)&&pct>=0&&pct<=100)result.coverage=pct;
 }
 const dist=join(root,'dist');
 if(existsSync(dist)&&lstatSync(dist).isDirectory()){
 let n=0,size=0,newest=0;
 function visit(dir,depth){
 ensure(depth<16,'Output depth limit');
 for(const name of readdirSync(dir)){
 ensure(++n<10000,'Output inventory limit');
 const path=join(dir,name),s=lstatSync(path);
 if(s.isFile()){size+=s.size;newest=Math.max(newest,s.mtimeMs)}
 else if(s.isDirectory())visit(path,depth+1);
 else throw Error('Unsupported output link');
 }
 }
 visit(dist,0);if(newest>=at)result.buildBytes=size;
 }
 return result;
}
// Opt-in source cache for reviewed local checkouts. Never consumed by cloud uploads.
export function archive(home,id,sha){
 const p=project(home,id),rev=identify(p.root);
 ensure(rev.clean&&rev.sha===sha,'Revision changed');
 const scan=spawnSync('git',['grep','-I','-q','-E','(BEGIN ([A-Z]+ )?PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{32,}|AKIA[A-Z0-9]{16}|sk-[A-Za-z0-9_-]{32,}|AIza[A-Za-z0-9_-]{35})',sha,'--'],{cwd:p.root,timeout:20000,stdio:'ignore'});
 ensure(scan.status===1,'Possible credential or scan unavailable. Review source locally.');
 const names=git(p.root,'ls-tree','-rz',sha).split('\0').filter(Boolean);
 ensure(!existsSync(join(git(p.root,'rev-parse','--absolute-git-dir'),'info','attributes')),'Local export attributes require review');
 const inputs=names.map(row=>{
 const name=row.slice(row.indexOf('\t')+1);
 ensure(/^100(644|755) blob /.test(row)&&/^[a-z0-9_.\/-]+$/i.test(name)&&!/(^|\/)(\.env|\.npmrc|\.pypirc|id_rsa|credentials|secrets?|client_secret)|\.(pem|pfx|key|sqlite|db|kdbx|p12)$|\.gitattributes$/i.test(name),'Review sensitive, unsupported or linked entries');
 return name;
 }).filter(x=>!/(^|\/)(node_modules|dist|coverage|\.cache|logs)(\/|$)/.test(x));
 ensure(inputs.length>0,'No eligible files');
 const dir=join(home,'source-cache',id);mkdirSync(dir,{recursive:true,mode:0o700});
 ensure(lstatSync(join(home,'source-cache')).isDirectory()&&lstatSync(dir).isDirectory(),'Invalid cache');
 const key=hash(JSON.stringify([id,sha,inputs,'zip-v1']));
 const digest=store(home,db=>{integrity(db);return db.prepare("SELECT json_extract(body,'$.digest') digest FROM audit WHERE kind='ARCHIVE' AND json_extract(body,'$.key')=? ORDER BY seq DESC LIMIT 1").get(key)?.digest},true);
 const path=join(dir,digest+'.zip');
 let hit=false,bytes;
 if(digest&&/^[a-f0-9]{64}$/.test(digest)&&existsSync(path)){
 ensure(lstatSync(path).isFile()&&lstatSync(path).size<=128*1024**2,'Invalid cache object');
 bytes=readFileSync(path);ensure(hash(bytes)===digest,'Cache digest mismatch');hit=true;
 }else{
 const exclusions=['node_modules','dist','coverage','.cache','logs'].flatMap(n=>[':(exclude,glob)**/'+n+'/**']);
 bytes=execFileSync('git',['-c','core.attributesFile='+ (process.platform==='win32'?'NUL':'/dev/null'),'archive','--format=zip',sha,'--','.',...exclusions],{cwd:p.root,maxBuffer:128*1024**2,timeout:60000,stdio:['ignore','pipe','ignore']});
 writeFileSync(join(dir,hash(bytes)+'.zip'),bytes,{flag:'wx',mode:0o600});
 }
 const result={project:id,sha,key,digest:hash(bytes),bytes:bytes.length,hit};
 store(home,db=>atomic(db,()=>record(db,'ARCHIVE',result)));
 return result;
}
export function prepare(home,id,runId){
 const p=project(home,id),rev=identify(p.root);
 ensure(rev.clean&&rev.branch!=='detached','Require clean branch');
 return store(home,db=>atomic(db,()=>{
 integrity(db);
 const run=JSON.parse(db.prepare("SELECT body FROM audit WHERE kind='RUN' AND json_extract(body,'$.project')=? ORDER BY seq DESC LIMIT 1").get(id)?.body||'null');
 ensure(run?.id===runId&&run?.stages?.length>1&&evidenceReview(inspect(p),run).ok,'Latest full local checks with exact mandatory gate identity required');
 const changes=git(p.root,'diff-tree','--root','--no-commit-id','--stat','--shortstat','-r',rev.sha).split('\n').at(-1);
 const packet={id:randomUUID(),project:id,sha:rev.sha,run:runId,planDigest:run.planDigest,changes:/^[0-9a-z ,()+-]*$/.test(changes)?changes:null,gates:run.stages.map(g=>g.id),state:'REVIEW_REQUIRED',approval:false,delivery:false};
 const digest=record(db,'PR_DRAFT',packet);
 return {...packet,digest};
 }));
}

export function cacheReview(home,id,token){
 project(home,id);
 const dir=join(home,'source-cache',id);
 if(!existsSync(dir))return {expired:0};
 ensure(lstatSync(join(home,'source-cache')).isDirectory()&&lstatSync(dir).isDirectory(),'Redirected cache');
 const known=store(home,db=>{
 integrity(db);
 return new Set(db.prepare("SELECT json_extract(body,'$.digest') digest FROM audit WHERE kind='ARCHIVE' AND json_extract(body,'$.project')=?").all(id).map(r=>r.digest));
 },true);
 const entries=[];
 for(const name of readdirSync(dir).sort()){
 if(!/^[0-9a-f]{64}\.zip$/.test(name)||!known.has(name.slice(0,-4)))continue;
 const stat=lstatSync(join(dir,name));
 if(stat.isFile()&&stat.nlink===1&&Date.now()-stat.mtimeMs>30*86400000)entries.push({name,size:stat.size,mtime:stat.mtimeMs});
 }
 const digest=hash(JSON.stringify([id,entries]));
 if(token){
 ensure(token===digest,'Cache inventory changed');
 const checked=e=>{const file=join(dir,e.name),s=lstatSync(file);ensure(s.isFile()&&s.nlink===1&&s.mtimeMs===e.mtime&&s.size===e.size&&s.size<=128*1024**2&&hash(readFileSync(file))===e.name.slice(0,-4),'Modified archive');return file};
 for(const e of entries)checked(e);
 for(const e of entries)unlinkSync(checked(e));
 store(home,db=>atomic(db,()=>record(db,'PRUNE',{project:id,count:entries.length,digest})));
 }
 return {expired:entries.length,bytes:entries.reduce((n,e)=>n+e.size,0),digest,applied:!!token};
}
