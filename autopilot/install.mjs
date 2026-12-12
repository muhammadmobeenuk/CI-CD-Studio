import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join,resolve,dirname} from 'node:path';
import {mkdirSync,existsSync,copyFileSync,readFileSync,unlinkSync,rmdirSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {verifyRelease} from '../tools/verify-release.mjs';
import {RELEASE_VERSION} from '../release-info.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const files=base=>[...JSON.parse(readFileSync(join(base,'RELEASE-MANIFEST.json'))).files.map(f=>f.path),'RELEASE-MANIFEST.json'];
export async function installFiles(source,target){
 await verifyRelease(source);
 if(existsSync(target))throw Error('Studio is installed. Uninstall the old application from Settings before reinstalling.');
 mkdirSync(dirname(target),{recursive:true});
 const temp=mkdtempSync(join(dirname(target),'Studio-setup-'));
 try{
  for(const f of files(source)){
   mkdirSync(dirname(join(temp,f)),{recursive:true});
   copyFileSync(join(source,f),join(temp,f));
  }
  await verifyRelease(temp);renameSync(temp,target);
 }finally{if(existsSync(temp))rmSync(temp,{recursive:true,force:true})}
}
export function removeFiles(target){
 // Caller verifies manifest and install location before removing only installed files.
 const names=files(target),dirs=new Set();
 for(const name of names){
  const p=join(target,name);unlinkSync(p);
  for(let d=dirname(p);d!==target&&d!==dirname(d);d=dirname(d))dirs.add(d);
 }
 for(const d of [...dirs,target].sort((a,b)=>b.length-a.length))try{rmdirSync(d)}catch{}
}
async function main(){
 if(process.platform!=='win32'||Number(process.versions.node.split('.')[0])<24)throw Error('Requires Windows with Node.js 24 or later.');
 const target=join(process.env.LOCALAPPDATA,'Programs','RepX Studio Cloud');
 const script=join(root,'autopilot','shell.ps1');
 const shell=action=>execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
  ['-NoProfile','-STA','-Command',readFileSync(script,'utf8')],{encoding:'utf8',windowsHide:true,env:{...process.env,
  STUDIO_TARGET:target,STUDIO_VERSION:RELEASE_VERSION,STUDIO_ACTION:action,STUDIO_NODE:process.execPath}}).trim();
 await verifyRelease();
 if(process.argv[2]==='remove'){
  if(resolve(root)!==target)throw Error('Run uninstall from Windows Settings.');
  if(shell('confirmRemove')!=='Yes')return;
  execFileSync(process.execPath,[join(target,'autopilot','cli.mjs'),'disconnect'],{stdio:'inherit'});
  shell('remove');process.chdir(process.env.LOCALAPPDATA);removeFiles(target);return;
 }
 if(shell('confirm')!=='Yes')return;
 execFileSync('git',['--version'],{windowsHide:true});
 await installFiles(root,target);
 try{shell('install')}catch(e){try{shell('remove')}catch{}removeFiles(target);throw e}
 console.log('RepX Studio installed. Use Start > RepX Studio > Connect.');
 shell('finish');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
 main().catch(e=>{console.error('Setup stopped:',e.message.split('\n')[0]);process.exitCode=1});
