import {readFile,lstat,realpath,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {RELEASE_VERSION} from '../release-info.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
// Checks shipped files against a release manifest, not authenticity. Run before migration.
export async function verifyRelease(directory=root,{installedDigest=null,requiredFiles=[
 'tools/browser-environment.mjs','tools/supervisor-migration.mjs','tools/studio-agent.mjs','centre/execution-router.mjs','centre/recovery-plan.mjs','centre/index.html','centre/ui.js','centre/style.css','centre/snapshot.mjs','tools/centre.mjs','app.js','index.html','server.mjs','start-ci-monitor.cmd',
 'tools/build-frontend.mjs','tools/stage-release.mjs','acceptance/check.mjs',
 'v15-start-here.md','release-info.mjs','redact.mjs','orchestration-store.mjs',
 'state-machine.mjs','antigravity-adapter.mjs','validation-engine.mjs','antigravity/hook-relay.mjs',
 'START-HERE.md','START.cmd','Verify-V17.cmd','Verify-V18.cmd','INSTALL.cmd','Studio.cmd',
 'autopilot/engine.mjs','autopilot/cli.mjs','autopilot/account.mjs','autopilot/source.mjs','autopilot/install.mjs','autopilot/shell.ps1',
 'autopilot/diagnostics.mjs','autopilot/worktrees.mjs','autopilot/budget.mjs',
 'colab/cloud.mjs','colab/discover.mjs','colab/report.mjs',
 'local/server.mjs','local/dashboard-api.mjs','local/main.js','local/shell.html','local/shell.css','local/readiness.mjs',
 'scheduler/engine.mjs','studio.mjs','colab/RepX-Colab.ipynb','acceptance/workstation.mjs',
 'docs/V18.5-INSTALL-AND-UPGRADE.md','docs/V18.5-COLAB-CONNECTION.md','docs/V18.5-ANTIGRAVITY-INTEGRATION.md','docs/V18.5-LIMITATIONS-AND-RISKS.md'
]}={}){
 const base=await realpath(directory),manifestPath=path.join(base,'RELEASE-MANIFEST.json');
 const info=await lstat(manifestPath);if(!info.isFile()||info.isSymbolicLink()||info.size>2*1024*1024)throw Error('Invalid release manifest file');
 const manifestBytes=await readFile(manifestPath);
 const m=JSON.parse(manifestBytes.toString('utf8'));
 if(installedDigest!==null&&(!/^[a-f0-9]{64}$/.test(installedDigest)||digest(manifestBytes)!==installedDigest))throw Error('Installed manifest identity mismatch');
 if(m.version!==RELEASE_VERSION||!Array.isArray(m.files)||!m.files.length||m.files.length>1000)throw Error('Invalid release manifest');
 const seen=new Set(),exact=new Set(),directories=new Set();
 for(const entry of m.files){
  const name=entry?.path;
  if(typeof name!=='string'||!name.split('/').every(x=>/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x))||name==='RELEASE-MANIFEST.json'||seen.has(name.toLowerCase())||!Number.isSafeInteger(entry.bytes)||entry.bytes<0||entry.bytes>16*1024*1024||!/^[a-f0-9]{64}$/.test(entry.sha256??''))throw Error('Invalid or duplicate manifest entry');
  seen.add(name.toLowerCase());exact.add(name);let target=base;const parts=name.split('/');for(let i=1;i<parts.length;i++)directories.add(parts.slice(0,i).join('/'));
  for(let i=0;i<parts.length;i++){target=path.join(target,parts[i]);const stat=await lstat(target);if(stat.isSymbolicLink()||(i<parts.length-1?!stat.isDirectory():!stat.isFile()))throw Error(`Redirected or invalid release path: ${name}`);}
  const stat=await lstat(target);if(stat.size!==entry.bytes||digest(await readFile(target))!==entry.sha256)throw Error(`Release integrity mismatch: ${name}`);
 }
 for(const required of requiredFiles)if(!seen.has(required.toLowerCase()))throw Error(`Required release file absent: ${required}`);
 // Generated data belongs to a source checkout only. Staged releases stay strict.
 const generated=new Set(['dist-staging','local-delivery','logs','.studio-runtime','.playwright-mcp']);
 const repoMetadata=new Set(['.git','.github','.gitignore','.gitattributes']);
 const ownRoot=base===await realpath(root);
 const git=(ownRoot||installedDigest!==null)?await lstat(path.join(base,'.git')).catch(e=>{
  if(e.code!=='ENOENT')throw e;
  return null;
 }):null;
 const checkout=git?.isDirectory()||git?.isFile();
 let externalCheckout=false;
 if(!ownRoot&&installedDigest!==null&&git){
  if(!checkout||git.isSymbolicLink())throw Error('Invalid Git metadata');
  const env={...process.env};for(const k of Object.keys(env))if(/^GIT_/i.test(k))delete env[k];
  const top=execFileSync('git',['--no-optional-locks','-c','core.fsmonitor=false','rev-parse','--show-toplevel'],{cwd:base,env,encoding:'utf8',timeout:5000,windowsHide:true,stdio:['ignore','pipe','ignore']}).trim();
  if(await realpath(top)!==base)throw Error('Git checkout identity mismatch');
  externalCheckout=true;
 }
 async function inventory(dir,prefix=''){
  for(const item of await readdir(dir,{withFileTypes:true})){
   const name=prefix+item.name;
   if(name==='RELEASE-MANIFEST.json')continue;
   if(item.isSymbolicLink())throw Error(`Unexpected release link: ${name}`);
   if((ownRoot||externalCheckout)&&repoMetadata.has(name))continue;
   if(checkout&&generated.has(name)&&item.isDirectory())continue;
   if(item.isDirectory()){
    if(!directories.has(name))throw Error(`Unexpected release directory: ${name}`);
    await inventory(path.join(dir,item.name),name+'/');
   }else if(!item.isFile()||!exact.has(name))throw Error(`Unexpected release file: ${name}`);
  }
 }
 await inventory(base);
 return {version:m.version,files:m.files.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const dirArg=process.argv.find(x=>x.startsWith('--dir='));
 const targetDir=dirArg?path.resolve(dirArg.slice(6)):root;
 try{const result=await verifyRelease(targetDir);console.log(`Verified ${result.files} shipped files against V${result.version} manifest. This is not a signature or live acceptance.`);}catch(e){console.error(`Release verification failed: ${e.code?'Missing or unreadable release file.':e.message}`);process.exitCode=1;}
}
