import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {PRIMARY,validateWorkspaces,workspaceHistoryPath} from '../workspaces.mjs';
import {createMonitor} from '../server.mjs';
const other='example-owner/Second-project';
const profiles=validateWorkspaces([{repository:PRIMARY},{repository:other}]);
test('portfolio requires explicit safe repository names, bounds count and rejects duplicates',()=>{
 assert.deepEqual(profiles,[{repository:PRIMARY,port:8787},{repository:other,port:8788}]);
 for(const repo of ['../secret','a/../b','a/b?x','a/b#x','a/b;echo','https://github.com/a/b','-a/b','a/.','a/..'])assert.throws(()=>validateWorkspaces([{repository:PRIMARY},{repository:repo}]));
 assert.throws(()=>validateWorkspaces([{repository:PRIMARY},{repository:PRIMARY.toUpperCase()}]));
 assert.throws(()=>validateWorkspaces([{repository:other}]));
 assert.throws(()=>validateWorkspaces([{repository:PRIMARY,port:99}]));
 assert.throws(()=>validateWorkspaces([PRIMARY,other]));
 assert.throws(()=>validateWorkspaces(Array.from({length:5},(_,i)=>({repository:i?`owner/r${i}`:PRIMARY}))));
});
test('history paths remain compatible for primary and isolate secondary repositories case-insensitively',()=>{
 const base=path.join(os.tmpdir(),'studio','history.sqlite');assert.equal(workspaceHistoryPath(PRIMARY,base),base);
 assert.notEqual(workspaceHistoryPath(other,base),base);assert.equal(workspaceHistoryPath(other,base),workspaceHistoryPath(other.toUpperCase(),base));assert.notEqual(workspaceHistoryPath(other,base),workspaceHistoryPath('example-owner/third',base));
});
test('additional repository cannot activate specialized mutation or local delivery controls',()=>{
 for(const opt of [{controls:true},{reviewedReruns:true},{releaseDirectory:'/tmp/anything'}])assert.throws(()=>createMonitor({repository:other,...opt}),/read-only/);
});
const portA=18891,portB=18892;
const get=(p,url,opts={})=>fetch(`http://127.0.0.1:${p}${url}`,{...opts,headers:{'X-RepX-Monitor':'1',...opts.headers}});
test('two live local instances isolate overlapping run IDs, job logs, caches, history and repository routes',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'studio-workspaces-'));const calls=[];const logs=[];
 const make=(repo,port,runId,title)=>createMonitor({port,repository:repo,workspaces:profiles,historyPath:workspaceHistoryPath(repo,path.join(dir,'history.sqlite')),request:async(ep,method='GET')=>{
  calls.push([repo,ep,method]);assert.ok(ep.startsWith(`repos/${repo}/`));assert.equal(method,'GET');
  if(ep.includes('/actions/runs?'))return {workflow_runs:[{id:runId,run_attempt:1,head_sha:(repo===PRIMARY?'a':'b').repeat(40),status:'completed',conclusion:'success',display_title:title}]};
  if(ep.includes('/actions/runners?'))return {runners:[]};
  if(ep.includes('/jobs?'))return {total_count:1,jobs:[{id:91,name:title,status:'completed',conclusion:'success',steps:[]}]};
  throw Error('unexpected');},readLog:async(job,scope)=>{logs.push([job,scope]);return title;}});
 const a=make(PRIMARY,portA,42,'primary-only');const b=make(other,portB,42,'secondary-only');
 await Promise.all([new Promise(r=>a.listen(portA,'127.0.0.1',r)),new Promise(r=>b.listen(portB,'127.0.0.1',r))]);
 try{
  for(const [port,repo,title] of [[portA,PRIMARY,'primary-only'],[portB,other,'secondary-only']]){
   const session=await (await get(port,'/api/session')).json();assert.equal(session.repository,repo);assert.equal(session.controls,false);
   const overview=await (await get(port,'/api/overview')).json();assert.equal(overview.runs[0].display_title,title);
   const jobs=await (await get(port,'/api/runs/42/jobs')).json();assert.equal(jobs.jobs[0].name,title);
   const log=await (await get(port,'/api/runs/42/logs/91')).json();assert.equal(log.text,title);
   const archive=await (await get(port,'/api/archive')).json();assert.equal(archive.attempts.length,1);assert.equal(archive.attempts[0].title,title);
   assert.equal((await get(port,'/api/runs/999/jobs')).status,404);
  }
  assert.deepEqual(logs,[[91,PRIMARY],[91,other]]);
  assert.equal((await get(portB,'/api/local-delivery')).status,200);assert.equal((await (await get(portB,'/api/local-delivery')).json()).available,false);
  for(const ep of ['/api/cancel','/api/retry-reviewed','/api/local-delivery','/api/evidence'])assert.equal((await get(portB,ep,{method:'POST',headers:{Origin:`http://127.0.0.1:${portB}`,'Content-Type':'application/json'},body:'{}'})).status,403);
  const page=await (await get(portB,'/')).text();assert.ok(page.includes(`data-repository="${other}"`));assert.ok(page.includes(`https://github.com/${other}/actions`));assert.ok(!page.includes(`https://github.com/${PRIMARY}/actions`));
  assert.ok(calls.every(([repo,ep,method])=>ep.startsWith(`repos/${repo}/`)&&method==='GET'));
 }finally{for(const s of [a,b])s.closeAllConnections();await Promise.all([new Promise(r=>a.close(r)),new Promise(r=>b.close(r))]);await rm(dir,{recursive:true,force:true});}
});
test('portfolio document navigation is permitted but cross-port API requests remain denied; favicon available',async()=>{
 const port=18893;const s=createMonitor({port});await new Promise(r=>s.listen(port,'127.0.0.1',r));try{
  const h={'Sec-Fetch-Site':'same-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'};
  const navigateStatus=await new Promise((resolve,reject)=>http.get(`http://127.0.0.1:${port}/`,{headers:h},r=>{r.resume();resolve(r.statusCode);}).on('error',reject));assert.equal(navigateStatus,200);
  assert.equal((await get(port,'/api/session',{headers:h})).status,403);
  assert.equal((await get(port,'/',{headers:{'Sec-Fetch-Site':'same-site'}})).status,403);
  const f=await get(port,'/favicon.ico');assert.equal(f.status,200);assert.match(f.headers.get('content-type'),/image\/svg\+xml/);
 }finally{s.closeAllConnections();await new Promise(r=>s.close(r));}
});
