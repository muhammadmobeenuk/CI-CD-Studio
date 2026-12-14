import {resolve,join} from 'node:path';
import {existsSync,realpathSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import {execFileSync} from 'node:child_process';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import {readState} from '../autopilot/state-io.mjs';
import {verifyRelease} from './verify-release.mjs';
import {prerequisites,accept,root,freshInstall,inspectScripts,progress,classifyInstallError,digest} from './installation.mjs';
import {upgradeCheckout,rollbackCheckout,inspectTarget} from './checkout-upgrade.mjs';
const home=profileLayout('primary').home;
const say=(step,text,data)=>progress(home,step,text,data);
const terminal=createInterface({input:process.stdin,output:process.stdout});
const ask=async q=>(await terminal.question(q+' ')).trim().replace(/^"(.*)"$/,'$1');
const print=v=>console.log(JSON.stringify(v,null,2));
async function wizard(){
 const [action,arg,backup]=process.argv.slice(2);
 const mode=action||await ask('Choose inspect, install, upgrade, accept or rollback');
 if(!['inspect','install','upgrade','accept','rollback'].includes(mode))throw Error('Unknown action');
 const requested=arg||(mode==='accept'||mode==='inspect'?root:await ask('Full destination path'));
 if(!requested)throw Error('Destination required');
 const target=resolve(requested);
 await verifyRelease(root);
 console.log('RepX Studio • '+digest(root));
 const interrupted=readState(join(home,'checkout-upgrade.json'));
 if(interrupted){print({interrupted:interrupted.state,target:interrupted.target,backup:interrupted.backup});if(mode!=='rollback'&&mode!=='inspect')throw Error('Recover the interrupted transaction first')}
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
 say('Inspect','Checking scripts and package identity');
 print(inspectScripts(root));
 let installed;
 if(mode!=='accept'){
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
 say('Validate','Checking the installed build');
 const result=await accept(target,{notify:checks=>say('Validate',checks.at(-1).name+(checks.at(-1).ok?' passed':' requires review'),{checks})});
 print(result);
 if(!result.ok)throw Error('Required acceptance gates incomplete');
 say('Ready','Offline acceptance passed',{checks:result.checks});
 }catch(e){
 if(installed){
 console.log('Acceptance incomplete. Restoring verified backup.');
 await rollbackCheckout(target,installed.backup);
 say('Restored','Previous application restored after failed acceptance');
 process.exitCode=2;return;
 }
 throw e;
 }
 if(mode!=='accept'&&await ask('Start the verified primary supervisor? Type START')==='START'){
 execFileSync(process.execPath,['local/lifecycle.mjs','start','primary','--open'],{cwd:target,timeout:45000,stdio:'inherit'});
 }
}
try{await wizard()}catch(e){const code=classifyInstallError(e);console.error(code,e.message.split('\n')[0].slice(0,240));try{say('Blocked',code)}catch{}process.exitCode=1}finally{terminal.close()}
