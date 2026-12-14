import {browserEnvironment,publicEnvironment} from './browser-environment.mjs';
import {migrateSupervisors} from './supervisor-migration.mjs';
import {resolve,join} from 'node:path';
import {existsSync,realpathSync,unlinkSync,readFileSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import {execFileSync} from 'node:child_process';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import {readState} from '../autopilot/state-io.mjs';
import {verifyRelease} from './verify-release.mjs';
import {prerequisites,accept,root,freshInstall,inspectScripts,progress,classifyInstallError,digest,saveAcceptance,acceptanceReceipt,scriptReview,scriptToken,prepareReviewedScripts,verifyInstalled} from './installation.mjs';
import {upgradeCheckout,rollbackCheckout,inspectTarget} from './checkout-upgrade.mjs';
const home=profileLayout('primary').home;
const say=(step,text,data)=>progress(home,step,text,data);
const terminal=createInterface({input:process.stdin,output:process.stdout});
const ask=async q=>(await terminal.question(q+' ')).trim().replace(/^"(.*)"$/,'$1');
const print=v=>console.log(JSON.stringify(v,null,2));
async function prepare(dir){
 await verifyInstalled(dir);
 const review=scriptReview(dir);print({folder:dir,...review});
 if(!review.marked?.length)return inspectScripts(dir);
 const manifest=JSON.parse(readFileSync(join(dir,'RELEASE-MANIFEST.json'),'utf8'));
 const token=scriptToken(manifest,review);
 if(await ask('Trust the source and remove download markers ONLY from these reviewed scripts? Type PREPARE')!=='PREPARE')throw Error('Script review declined. No markers removed.');
 const result=await prepareReviewedScripts(dir,token);print(result);return result;
}
async function operational(dir){
 // Run from the actual installed tree, not the separate installer.
 execFileSync(process.execPath,['tools/setup.mjs','operational'],{cwd:dir,timeout:45000,stdio:'inherit'});
}
async function startAndCheck(dir){
 execFileSync(process.execPath,['local/lifecycle.mjs','start','primary','--open'],{cwd:dir,timeout:45000,stdio:'inherit'});
 await operational(dir);
}
async function migrateIfNeeded(){
 const {lifecycleStatus}=await import('../local/lifecycle.mjs');
 const {PROFILE_PORTS}=await import('../autopilot/profile-layout.mjs');
 const states=await Promise.all(Object.keys(PROFILE_PORTS).map(name=>lifecycleStatus(profileLayout(name))));
 if(states.some(x=>x.safeToStop!==true))throw Error('Profile busy or unknown. No migration performed.');
 if(states.every(x=>(x.server==='STOPPED'&&x.supervisorAlive===false&&!['UNKNOWN','STATE_UNAVAILABLE','HEARTBEAT_STALE','STOP_TIMEOUT'].includes(x.supervisor))||(x.server==='MATCH'&&x.managed&&x.supervisor==='RUNNING')))return;
 const plan=await migrateSupervisors();print(plan);
 if(await ask('Stop only verified idle supervisors listed above? Type MIGRATE')!=='MIGRATE')throw Error('Supervisor migration declined');
 print(await migrateSupervisors({confirm:plan.token}));
}
async function wizard(){
 const [action,arg,backup]=process.argv.slice(2);
 const mode=action||await ask('Choose complete, inspect, environment, install, upgrade, migrate, accept, operational or rollback');
 if(!['inspect','install','upgrade','accept','rollback','environment','migrate','operational','complete'].includes(mode))throw Error('Unknown action');
 const requested=arg||(['accept','inspect','environment','migrate','operational','complete'].includes(mode)?root:await ask('Full destination path'));
 if(!requested)throw Error('Destination required');
 const target=existsSync(requested)?realpathSync(requested):resolve(requested);
 await verifyRelease(root);
 console.log('RepX Studio • '+digest(root));
 const interrupted=readState(join(home,'checkout-upgrade.json'));
 if(interrupted){print({interrupted:interrupted.state,target:interrupted.target,backup:interrupted.backup});if(mode!=='rollback'&&mode!=='inspect'&&mode!=='environment')throw Error('Recover the interrupted transaction first')}
 if(mode==='environment'){const result=publicEnvironment(browserEnvironment());print(result);if(!result.ok)process.exitCode=1;return;}
 if(mode==='migrate'){if(target!==root)throw Error('Run migrate from the installed checkout');const plan=await migrateSupervisors();print(plan);if(await ask('Stop only the verified idle supervisors? Type MIGRATE')!=='MIGRATE')return;say('Migrate','Stopping verified supervisors');print(await migrateSupervisors({confirm:plan.token}));return;}
 if(mode==='operational'){if(target!==root)throw Error('Run operational from the installed checkout');const {lifecycleStatus}=await import('../local/lifecycle.mjs');const {identity}=await import('../local/server.mjs');const p=acceptanceReceipt(home,root,identity().expectedTests);const s=await lifecycleStatus(profileLayout('primary'));const ok=p.ok===true&&s.managed&&s.server==='MATCH'&&s.supervisor==='RUNNING';print({ok,offline:p,supervisor:s,scope:'local only; live doctor separate'});if(!ok)process.exitCode=1;return;}
 if(mode==='inspect'){
 print(inspectScripts(root));
 if(target!==root&&!interrupted)print(inspectTarget(target));
 return;
 }
 if(mode==='rollback'){
 const snapshot=interrupted?null:backup||await ask('Full backup directory');
 if(!interrupted&&!snapshot)throw Error('Backup required');
 if(await ask('Restore application files in '+target+'? Type RESTORE')!=='RESTORE')return;
 print(await rollbackCheckout(target,snapshot));say('Restored','Application files restored. Validate the previous installation.');return;
 }
 if(mode==='complete'&&target!==root)throw Error('Run complete from the installed checkout');
 // An already-copied exact release has no safe previous application snapshot to reconstruct.
 if(mode==='upgrade'&&existsSync(target)&&digest(target)===digest(root)){
 await verifyInstalled(target);
 console.log('Destination already contains this exact release. Resuming acceptance in destination; no new backup or file replacement.');
 terminal.close();execFileSync(process.execPath,['tools/setup.mjs','complete'],{cwd:target,stdio:'inherit'});return;
 }
 say('Inspect','Checking scripts and package identity');
 if(['complete','install','upgrade'].includes(mode))await prepare(root);else print(inspectScripts(root));
 if(mode==='complete'){prerequisites();await migrateIfNeeded();}
 let installed;
 if(!['accept','complete'].includes(mode)){
 prerequisites();
 if(mode==='upgrade')print(inspectTarget(target));
 if(mode==='install'&&existsSync(target))throw Error('Destination already exists');
 console.log('Only exact, idle managed supervisors can be stopped. Application files only. Full acceptance will run locally.');
 if(await ask('Type '+mode.toUpperCase()+' to continue with '+target)!==mode.toUpperCase()){say('Blocked','Cancelled before installation');return}
 say('Prepare','Checking destination and protecting existing files');
 say('Migrate',mode==='upgrade'?'Migrating the verified checkout':'Staging a new installation');
 if(mode==='upgrade'){installed=await upgradeCheckout(target);print(installed)}
 else print({installed:await freshInstall(target)});
 }
 try{
 if(digest(target)!==digest(root))throw Error('Target manifest differs');
 if(['install','upgrade'].includes(mode))await prepare(target);
 const receiptFile=join(home,'offline-acceptance.json');if(existsSync(receiptFile))unlinkSync(receiptFile);
 say('Validate','Checking the installed build');
 const result=await accept(target,{notify:checks=>say('Validate',checks.at(-1).name+(checks.at(-1).ok?' passed':' requires review'),{checks})});
 print(result);
 if(!result.ok)throw Error('Required acceptance gates incomplete');
 saveAcceptance(home,target,result);say('Ready','Offline acceptance passed',{checks:result.checks});
 }catch(e){
 if(installed){
 console.log('Acceptance incomplete. Restoring verified backup.');
 await rollbackCheckout(target,installed.backup);
 say('Restored','Previous application restored after failed acceptance');
 process.exitCode=2;return;
 }
 throw e;
 }
 if(mode!=='accept'&&await ask('Start and verify the primary supervisor? Type START')==='START'){await startAndCheck(target);if(await ask('Run read-only live account diagnostics (no cloud allocation)? Type LIVE')==='LIVE')execFileSync(process.execPath,['autopilot/cli.mjs','doctor','--live'],{cwd:target,timeout:120000,stdio:'inherit'});}
}
try{await wizard()}catch(e){const code=classifyInstallError(e);console.error(code,e.message.split('\n')[0].slice(0,240));try{say('Blocked',code)}catch{}process.exitCode=1}finally{terminal.close()}
