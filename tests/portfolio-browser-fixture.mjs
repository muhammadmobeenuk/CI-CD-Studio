// Test-only local HTTP servers. No real GitHub requests or mutations.
import {createMonitor} from '../server.mjs';
import {PRIMARY,validateWorkspaces} from '../workspaces.mjs';
const profiles=validateWorkspaces([{repository:PRIMARY},{repository:'test-owner/Second-project'}]);
const servers=[];
for(const p of profiles){const server=createMonitor({...p,workspaces:profiles,request:async(ep)=>{
 if(!ep.startsWith(`repos/${p.repository}/`))throw Error('scope mismatch');
 if(ep.includes('/actions/runs?'))return {workflow_runs:[{id:123,run_attempt:1,status:'completed',conclusion:'success',display_title:`Test-only ${p.repository}`,head_sha:'a'.repeat(40),head_branch:'expert',event:'push',run_started_at:new Date(Date.now()-60000).toISOString(),updated_at:new Date().toISOString()}]};
 if(ep.includes('/actions/runners?'))return {runners:[]};
 if(ep.includes('/jobs?'))return {total_count:1,jobs:[{id:321,name:'Build',status:'completed',conclusion:'success',steps:[]}]};
 throw Error('not in test fixture');}});await new Promise((r,j)=>{server.once('error',j);server.listen(p.port,'127.0.0.1',r);});servers.push(server);}
console.log('READY');
process.on('SIGTERM',()=>{for(const s of servers){s.closeAllConnections();s.close();}process.exit(0);});
