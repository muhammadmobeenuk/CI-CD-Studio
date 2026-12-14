import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {profileLayout} from './profile-layout.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
export function profileSpec(name,action,args=[],root=process.env.LOCALAPPDATA||homedir()){
 if(!['secondary','third'].includes(name))throw Error('Select secondary or third.');
 const {port,home}=profileLayout(name,root);
 let cmd;
 if(action==='start'&&!args.length)cmd=['local/server.mjs','--port='+port,'--open'];
 else if(action==='doctor-live'&&!args.length)cmd=['autopilot/cli.mjs','doctor','--live'];
 else if(['setup','status','doctor','cleanup','cancel','disconnect','reliability','repair-local'].includes(action)&&!args.length)cmd=['autopilot/cli.mjs',action];
 else if(action==='inspect'&&!args.length)cmd=['autopilot/recovery.mjs'];
 else if(action==='recover'&&args.length===2&&args[0]==='--confirm-stopped'&&/^[a-f0-9-]{36}$/.test(args[1]))cmd=['autopilot/recovery.mjs',...args];
 else if(action==='report'&&args.length===1&&/^[a-f0-9-]{36}$/.test(args[0]))cmd=['autopilot/cli.mjs','report',args[0]];
 else if(action==='plan'&&args.length===2&&/^[a-f0-9-]{36}$/.test(args[0])&&['main','expert'].includes(args[1]))cmd=['autopilot/github.mjs','plan',...args];
 else throw Error('Use setup, start, status, doctor, doctor-live, cleanup, cancel, disconnect or plan JOB_ID BASE.');
 return {home,cmd};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [name,action,...args]=process.argv.slice(2);
  const {home,cmd}=profileSpec(name,action,args);
  const r=spawnSync(process.execPath,cmd,{cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:'inherit',env:{...process.env,REPX_AUTOMATION_HOME:home,REPX_STUDIO_PROFILE:name}});
  process.exitCode=r.status??1;
 }catch(e){console.error(e.message);process.exitCode=1}
}
