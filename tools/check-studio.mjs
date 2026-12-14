import {identity} from '../local/server.mjs';
import {verifyRelease} from './verify-release.mjs';
import {accounts} from '../autopilot/health.mjs';
await verifyRelease();
const wanted=identity();
console.log('Verified folder',wanted.version,'· expected tests',wanted.expectedTests);
const rows=await Promise.all(accounts().map(async a=>{
 const result={profile:a.name,port:a.port,localState:a.health?.label||'Unknown',server:'No response',build:'Unknown'};
 try{
  const reply=await fetch('http://127.0.0.1:'+a.port+'/api/package',{headers:{'X-RepX-Monitor':'1'},redirect:'error',signal:AbortSignal.timeout(1800)});
  if(!reply.ok)return result;
  const data=await reply.json();
  if(!/^[0-9.]+(?:-[a-z0-9.]+)?$/i.test(data.version))return result;
  result.server=data.version;
  result.build=data.digest===wanted.digest&&data.version===wanted.version&&data.profile===a.name?'Matches':'Different';
 }catch{}
 return result;
}));
console.table(rows);
if(rows.some(r=>r.build==='Different')){console.log('Let existing work finish. Close the older dashboard before launching the verified folder.');process.exitCode=2;}
