// Read-only; run from the currently installed build before copying a new release.
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {verifyRelease} from './verify-release.mjs';
import {profileLayout,PROFILE_PORTS} from '../autopilot/profile-layout.mjs';
import {lifecycleStatus} from '../local/lifecycle.mjs';
export async function upgradePreflight({verify=verifyRelease,inspect=lifecycleStatus,layout=profileLayout}={}){
 const release=await verify();
 const profiles=await Promise.all(Object.keys(PROFILE_PORTS).map(name=>inspect(layout(name))));
 const blockers=profiles.filter(x=>x.server!=='STOPPED'||x.safeToStop!==true||x.supervisorAlive!==false||['UNKNOWN','STATE_UNAVAILABLE','HEARTBEAT_STALE','STOP_TIMEOUT'].includes(x.supervisor)).map(x=>({profile:x.profile,port:x.port,server:x.server,supervisor:x.supervisor,safeToStop:x.safeToStop}));
 return {ok:!blockers.length,release,profiles,blockers,action:blockers.length?'Finish verification, resolve cleanup and stop the matching dashboard normally. No changes made.':'Local preflight passed. Back up before replacing files; this is not an upgrade lock.'};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await upgradePreflight();console.log(JSON.stringify(result,null,2));if(!result.ok)process.exitCode=2}catch(e){console.error(e.message);process.exitCode=1}
}
