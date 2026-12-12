import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,realpathSync,statSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planJob} from '../colab/cloud.mjs';

export class Blocked extends Error {}
export function requireOk(ok,message){if(!ok)throw new Blocked(message)}
const remote='muhammadmobeenuk/RepX-AI';
const trusted=/^(https:\/\/github\.com\/|git@github\.com:)muhammadmobeenuk\/RepX-AI(\.git)?$/i;
const sensitive=/(^|\/)(\.env(\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials\.json|client_secret[^/]*\.json|application_default_credentials\.json|\.ssh|secrets)(\/|$)|\.(pem|pfx|key|jks|keystore|p12|sqlite3?|db|dump|bak)$/i;
export function git(repo,args,extra={}){
 const env={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'};
 for(const key of Object.keys(env))if(/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(key))delete env[key];
 return execFileSync('git',args,{cwd:repo,env:{...env,...extra},encoding:'utf8',maxBuffer:64*1024*1024,timeout:120000,windowsHide:true,stdio:['ignore','pipe','pipe']}).trimEnd();
}
export function identify(repo){
 const g=(...a)=>git(repo,a);
 requireOk(realpathSync(g('rev-parse','--show-toplevel'))===realpathSync(repo)&&trusted.test(g('remote','get-url','origin')),'Select the RepX AI repository root.');
 const branch=g('branch','--show-current'),head=g('rev-parse','HEAD');
 const status=g('status','--porcelain=v1','-z','--untracked-files=all');
 return {branch,head,status};
}
export function snapshot(repo){
 const {branch,head,status}=identify(repo);
 requireOk(!status,'Commit all intended files and resolve untracked changes before verification.');
 const g=(...a)=>git(repo,a);
 const entries=g('ls-tree','-rz',head).split('\0').filter(Boolean);
 for(const row of entries){
  const name=row.slice(row.indexOf('\t')+1);
  requireOk(/^100(644|755) blob /.test(row)&&!(sensitive.test(name)&&!/(^|\/)\.env\.(example|sample|template)$/i.test(name)),'Blocked sensitive filename, link or submodule. Review the export.');
 }
 requireOk(JSON.parse(g('show',head+':package.json')).name==='repx-ai'&&entries.some(x=>x.endsWith('\tpackage-lock.json')),'Expected RepX AI with npm lockfile.');
 return {head,branch,sha:head,dirty:false,key:[branch,head].join(':')};
}
export function pack(repo,s,c){
 const dir=mkdtempSync(join(tmpdir(),'repx-export-'));
 try{
  const zip=join(dir,'source.zip');
  git(repo,['archive','--format=zip','-1','-o',zip,s.sha]);
  requireOk(statSync(zip).size<=512*1024**2,'Archive exceeds 512 MiB.');
  const bytes=readFileSync(zip);
  const receipt={schema:1,repository:remote,commit:s.sha,digest:createHash('sha256').update(bytes).digest('hex')};
  return {bytes,receipt,plan:planJob(receipt,{target:'build',minutes:9,rate:c.rate,units:c.units},0)};
 }finally{rmSync(dir,{recursive:true,force:true})}
}
export function actionsOff(){
 const value=execFileSync('gh',['api','repos/'+remote+'/actions/permissions','--hostname','github.com'],{encoding:'utf8',timeout:20000,windowsHide:true,stdio:['ignore','pipe','pipe']});
 return JSON.parse(value).enabled===false;
}
export function pushChecked(repo,s,complete,policy,disabled=actionsOff,run=git){
 requireOk(complete===true&&!s.dirty&&s.head===s.sha&&/^[a-f0-9]{40}$/.test(s.sha),'Only a fully tested clean commit can be pushed.');
 requireOk(policy==='feature','Automatic push is off.');
 const dest=s.branch;
 requireOk(/^(feat|feature|fix|bugfix|chore|docs|test|refactor|perf|hotfix|studio)\/[A-Za-z0-9._/-]+$/.test(dest),'Push blocked on protected, detached or unapproved branch.');
 requireOk(trusted.test(run(repo,['remote','get-url','--push','--all','origin'])),'Unexpected push destination.');
 requireOk(disabled()===true,'GitHub Actions must be disabled for automatic push.');
 requireOk(snapshot(repo).key===s.key,'Checkout changed. Recheck before push.');
 run(repo,['-c','push.followTags=false','push','--recurse-submodules=no','origin',s.head+':refs/heads/'+dest]);
 return dest;
}
