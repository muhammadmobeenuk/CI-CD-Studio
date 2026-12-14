import {browserEnvironment,publicEnvironment,browserReceipt} from './browser-environment.mjs';
import {spawnSync,execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdirSync,realpathSync,lstatSync,renameSync} from 'node:fs';
import {join,dirname,resolve,relative,isAbsolute,sep} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {verifyRelease} from './verify-release.mjs';
import {durableWrite,writeState,readState} from '../autopilot/state-io.mjs';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import {RELEASE_VERSION} from '../release-info.mjs';
export const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
export const digest=dir=>createHash('sha256').update(readFileSync(join(dir,'RELEASE-MANIFEST.json'))).digest('hex');
// Explicit installed destination; package staging continues to use strict default verification.
export const verifyInstalled=dir=>verifyRelease(dir,{installedDigest:digest(root)});
export const installationFile=home=>join(home,'installation-progress.json');
export const progressStates=['Inspect','Prepare','Migrate','Validate','Ready','Blocked','Restored'];
export function progress(home,step,detail,extra={}){
 if(!progressStates.includes(step))throw Error('Invalid installer step');
 const file=installationFile(home);
 const data={version:RELEASE_VERSION,digest:digest(root),step,detail,at:new Date().toISOString(),...extra};
 writeState(file,data);
 const phases=progressStates.slice(0,5);
 const index=phases.indexOf(step);
 if(process.stdout.isTTY&&index>=0){
  const bar=phases.map((name,i)=>(i===index?'\x1b[96m':i<index?'\x1b[92m':'\x1b[90m')+(i+1)+' '+name+'\x1b[0m').join('  ');
  console.log('\n'+bar);
 }
 console.log('['+step+'] '+detail);
}
export function readProgress(home){
 const p=readState(installationFile(home));
 if(!p||!progressStates.includes(p.step)||!Number.isFinite(Date.parse(p.at)))return null;
 return {step:p.step,at:p.at,matching:p.digest===digest(root),checks:p.checks?.filter?.(x=>['integrity','frontend','windows','regression','browser'].includes(x.name)).map(x=>({name:x.name,ok:x.ok===true,...(x.name==='browser'?{code:/^[A-Z_]{2,60}$/.test(x.code||'')?x.code:null,layoutChecks:x.layoutChecks===90?90:null,environment:{source:['managed','explicit','path'].includes(x.environment?.source)?x.environment.source:null,python:/^3\.\d+\.\d+$/.test(x.environment?.python||'')?x.environment.python:null,playwright:/^\d+\.\d+\.\d+$/.test(x.environment?.playwright||'')?x.environment.playwright:null}}: {})}))||[]};
}
export function saveAcceptance(home,dir,result){
 if(!result.ok)throw Error('Incomplete acceptance');
 writeState(join(home,'offline-acceptance.json'),{schema:1,digest:digest(dir),root:realpathSync(dir),at:new Date().toISOString(),checks:result.checks});
}
export function acceptanceReceipt(home,dir,expected){
 const r=readState(join(home,'offline-acceptance.json'));
 if(!r||r.schema!==1||r.digest!==digest(dir)||r.root!==realpathSync(dir)||!Number.isFinite(Date.parse(r.at))||!Array.isArray(r.checks)||r.checks.length!==5)return {ok:false,code:'ACCEPTANCE_REQUIRED'};
 const names=['integrity','frontend','windows','regression','browser'];
 const regression=r.checks[3],browser=r.checks[4];
 const ok=names.every((n,i)=>r.checks[i]?.name===n&&r.checks[i].ok===true)&&regression.counts?.tests===expected&&regression.counts?.pass===expected&&['fail','cancelled','skipped','todo'].every(k=>regression.counts?.[k]===0)&&regression.exit===0&&browser.layoutChecks===90&&browser.exit===0;
 return {ok,at:r.at,checks:r.checks.map(c=>({name:c.name,ok:c.ok===true})),code:ok?'OK':'ACCEPTANCE_REQUIRED'};
}
export function classifyInstallError(e){
 const msg=String(e?.message||e);
 if(/PYTHON_NOT_FOUND|PLAYWRIGHT_MISSING|BROWSER_MISSING|BROWSER_LAUNCH_FAILED|DEPENDENCY_VERSION_MISMATCH|INVALID_INTERPRETER/.test(msg))return 'BROWSER_ENVIRONMENT';
 if(/Zone.Identifier|download marker|script policy/i.test(msg))return 'SCRIPT_REVIEW';
 if(/ENOSPC|disk full/i.test(msg))return 'STORAGE_FULL';
 if(/EPERM|EACCES|access denied/i.test(msg))return 'PERMISSION';
 if(/transaction|rollback/i.test(msg))return 'RECOVERY';
 if(/manifest|baseline|integrity|unexpected local bytes/i.test(msg))return 'BUILD_MISMATCH';
 if(/profile|supervisor|listener|port conflict/i.test(msg))return 'SUPERVISOR';
 return 'INSPECTION_REQUIRED';
}
// No execution policy changes or modification of downloaded files.
const probe=String.raw`
$ErrorActionPreference='Stop'
$manifest=Get-Content -LiteralPath 'RELEASE-MANIFEST.json' -Raw | ConvertFrom-Json
$items=@($manifest.files | Where-Object { $_.path -match '\.(ps1|cmd|bat)$' } | ForEach-Object { Get-Item -LiteralPath $_.path })
$blocked=@()
$syntax=@()
foreach($f in $items) {
 $stream=@(Get-Item -LiteralPath $f.FullName -Stream * | Where-Object Stream -eq 'Zone.Identifier')
 if ($stream.Count -gt 0) {
  $text=Get-Content -LiteralPath $f.FullName -Stream Zone.Identifier -Raw
  if($text -notmatch '(?m)^ZoneId=[012]\s*$' -or $text -match '(?m)^ZoneId=[34]'){$blocked+=$f.FullName.Substring((Get-Location).Path.Length+1).Replace('\','/')}
 }
 if($f.Extension -eq '.ps1'){
  $tokens=$null
  $errors=$null
  [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName,[ref]$tokens,[ref]$errors)
  if ($errors.Count -gt 0){$syntax+=$f.Name}
 }
}
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
[ordered]@{count=$items.Count;marked=$blocked;parseFailures=$syntax;policy=[string](Get-ExecutionPolicy);elevated=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)} | ConvertTo-Json -Compress`;
export function assessScripts(r){
 if(!Number.isInteger(r?.count)||!r.count||!Array.isArray(r.marked)||!Array.isArray(r.parseFailures)||r.elevated!==false||!r.policy)throw Error('Windows script policy unknown or elevated');
 if(r.marked.length)throw Error('Download marker review required for '+r.marked.join(', '));
 if(r.parseFailures.length)throw Error('PowerShell parse error in '+r.parseFailures.join(', '));
 if(['Restricted','AllSigned','Undefined'].includes(r.policy))throw Error('Windows script policy requires review. Use an approved distribution.');
 return r;
}
const ps=(dir,command)=>execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',command],{cwd:dir,encoding:'utf8',timeout:40000,windowsHide:true});
export function scriptReview(dir=root){
 if(process.platform!=='win32')return {platform:process.platform,verified:false};
 const r=JSON.parse(ps(dir,probe));
 // Markers are a reviewable condition; policy, elevation and parse failures are not.
 assessScripts({...r,marked:[]});
 return {...r,verified:r.marked.length===0};
}
export function inspectScripts(dir=root){
 const r=scriptReview(dir);return process.platform==='win32'?{...assessScripts(r),verified:true}:r;
}
export function scriptToken(manifest,review){
 const paths=manifest.files.filter(f=>/\.(ps1|cmd|bat)$/i.test(f.path)).map(f=>f.path);
 if(review.count!==paths.length||!Array.isArray(review.marked)||new Set(review.marked).size!==review.marked.length||review.marked.some(p=>!paths.includes(p)))throw Error('Script inventory changed');
 assessScripts({...review,marked:[]});
 return createHash('sha256').update(JSON.stringify([manifest,review.policy,[...review.marked].sort()])).digest('hex');
}
export async function prepareReviewedScripts(dir,token){
 await verifyInstalled(dir);
 const manifest=JSON.parse(readFileSync(join(dir,'RELEASE-MANIFEST.json'),'utf8')),review=scriptReview(dir);
 if(process.platform!=='win32'||token!==scriptToken(manifest,review))throw Error('Script review changed; inspect again');
 if(review.marked.length){
 const encoded=Buffer.from(JSON.stringify(review.marked),'utf8').toString('base64');
 ps(dir,`$ErrorActionPreference='Stop'; $paths=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))); foreach($p in $paths){Unblock-File -LiteralPath $p -ErrorAction Stop}`);
 }
 await verifyInstalled(dir);return inspectScripts(dir);
}
export function prerequisites(){
 if(Number(process.versions.node.split('.')[0])<24)throw Error('Node.js 24 or newer required');
 if(process.platform!=='win32')throw Error('Windows required for full acceptance. Use the isolated local preview for other platforms.');
 const git=spawnSync('git',['--version'],{timeout:5000,windowsHide:true});
 if(git.status!==0)throw Error('Git required before upgrade.');
 const script="import os;from playwright.sync_api import sync_playwright;p=sync_playwright().start();b=p.chromium.launch(channel=os.getenv('STUDIO_BROWSER','msedge'),headless=True);b.close();p.stop()";
 const environment=browserEnvironment();if(!environment.ok)throw Error(environment.code+' — inspect browser environment before migration');
 const browser=spawnSync(environment.executable,['-I','-c',script],{timeout:30000,windowsHide:true});
 if(browser.status!==0)throw Error('Python 3 with Playwright and a working Edge browser required. No files migrated.');
}
export function testSummary(out,expected){
 const counts={};
 for(const k of ['tests','pass','fail','cancelled','skipped','todo']){
 const matches=[...out.matchAll(new RegExp('^# '+k+' ([0-9]+)\\r?$','gm'))];
 if(matches.length!==1)return {ok:false,counts};
 counts[k]=+matches[0][1];
 }
 return {ok:counts.tests===expected&&counts.pass===expected&&['fail','cancelled','skipped','todo'].every(k=>counts[k]===0),counts};
}
export async function accept(dir,{full=true,browser=true,notify=()=>{}}={}){
 const checks=[];
 const add=(name,ok,details={})=>{checks.push({name,ok,...details});notify(checks.slice())};
 await verifyInstalled(dir);add('integrity',true);
 const exec=(exe,args)=>spawnSync(exe,args,{cwd:dir,encoding:'utf8',timeout:600000,maxBuffer:32*1024**2,windowsHide:true});
 const frontend=exec(process.execPath,['tools/build-frontend.mjs','--check']);
 add('frontend',frontend.status===0);
 if(!checks.at(-1).ok)return {ok:false,checks};
 if(!full)return {ok:true,checks,scope:'files'};
 const scripts=inspectScripts(dir);add('windows',scripts.verified);
 const expected=Number(execFileSync(process.execPath,['--input-type=module','-e',"import {identity} from './local/server.mjs';console.log(identity().expectedTests)"],{cwd:dir,encoding:'utf8',timeout:15000}));
 const test=exec(process.execPath,['--test','--test-concurrency=1','--test-reporter=tap','tests/*.test.mjs']);
 const summary=testSummary(test.stdout||'',expected);
 add('regression',test.status===0&&summary.ok,{counts:summary.counts,exit:test.status});
 if(browser){const environment=browserEnvironment();if(!environment.ok)add('browser',false,{environment:publicEnvironment(environment),code:environment.code});else{const result=exec(environment.executable,['-I','acceptance/centre-browser.py']);const receipt=browserReceipt(result);add('browser',receipt.ok,{...receipt,environment:publicEnvironment(environment)})}}
 return {ok:browser&&checks.every(c=>c.ok),checks};
}
export async function freshInstall(target){
 await verifyRelease(root);inspectScripts(root);
 const parent=realpathSync(dirname(resolve(target))),dest=join(parent,resolve(target).split(sep).at(-1));
 const rel=relative(root,dest);
 if(!rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))||existsSync(dest))throw Error('Select a new directory outside this package');
 const stage=join(parent,'Studio-staging-'+randomUUID());
 mkdirSync(stage,{mode:0o700});
 const manifest=readState(join(root,'RELEASE-MANIFEST.json'));
 for(const name of [...manifest.files.map(x=>x.path),'RELEASE-MANIFEST.json'])durableWrite(join(stage,name),readFileSync(join(root,name)));
 if(!(await accept(stage,{full:false})).ok||digest(stage)!==digest(root))throw Error('Staging integrity failed');
 if(existsSync(dest))throw Error('Target appeared. Inspect staging directory.');
 renameSync(stage,dest);return dest;
}
