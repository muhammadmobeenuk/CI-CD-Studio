import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMonitor} from '../server.mjs';
const port=18788,base=`http://127.0.0.1:${port}`;
let attempts=1,status='in_progress',writes=[],logReads=0;
const fixture=async (p,m='GET')=>{
 if(m==='POST'){writes.push(p);return null;}
 if(p.endsWith('/actions/runs/101'))return{id:101,run_attempt:attempts,status,head_sha:'a'.repeat(40)};
 if(p.includes('/actions/runs?'))return {workflow_runs:[{id:101,run_attempt:attempts,status,head_sha:'a'.repeat(40)}]};
 if(p.includes('/actions/runners?'))return {runners:[]};
 if(p.includes('/jobs?'))return {jobs:[{id:22,status:'completed',name:'Build'},{id:23,status:'in_progress'}]};
 if(p.includes('/actions/workflows?'))return {workflows:[{id:1,name:'CI',state:'active',secret:'hidden'}]};
 if(p.endsWith('/pulls/1'))return {state:'open',head:{sha:'a'.repeat(40)},mergeable:true,draft:false};
 if(p.includes('/check-runs?'))return {check_runs:[{name:'CI',status:'completed',conclusion:'success',output:{text:'private'}}],total_count:1};
 if(p.includes('/status?'))return {statuses:[],total_count:0};
 if(p.includes('/pulls?'))return [{number:1,head:{sha:'a'.repeat(40)},base:{ref:'expert'},body:'private'}];
 if(p.includes('/deployments?'))throw Error('denied');
 if(p.includes('/releases?'))return [];
 if(p.includes('/actions/artifacts?'))return {artifacts:[{id:9,name:'build',size_in_bytes:1024,archive_download_url:'private'}]};
 throw Error('unexpected endpoint');
};
const server=createMonitor({port,request:fixture,controls:true,readLog:async()=>{logReads++;return 'literal <script>alert(1)</script>';}});
await new Promise(r=>server.listen(port,'127.0.0.1',r));
const get=async(path,options={})=>fetch(base+path,{...options,headers:{'X-RepX-Monitor':'1',...options.headers}});
const token=(await(await get('/api/session')).json()).nonce;
const cancel=(body,headers={})=>get('/api/cancel',{method:'POST',body:JSON.stringify(body),headers:{Origin:base,'X-RepX-Session':token,'Content-Type':'application/json',...headers}});
try{
 await test('inventory separates denied sources and removes private fields',async()=>{const a=await(await get('/api/operations')).json();assert.equal(a.deployments.rows,null);assert.deepEqual(a.releases.rows,[]);assert.equal(a.workflows.rows[0].secret,undefined);assert.equal(a.pulls.rows[0].body,undefined);assert.equal(a.artifacts.rows[0].archive_download_url,undefined);});
 await test('exact HEAD check inventory, no arbitrary PR access',async()=>{assert.equal((await get('/api/pulls/9/checks')).status,404);const r=await get('/api/pulls/1/checks');assert.equal(r.status,200);const v=await r.json();assert.equal(v.sha,'a'.repeat(40));assert.equal(v.checks[0].conclusion,'success');assert.equal(v.checks[0].output,undefined);});
 await test('unobserved logs denied',async()=>assert.equal((await get('/api/runs/101/logs/22')).status,404));
 await get('/api/overview');await get('/api/runs/101/jobs');
 await test('only observed completed job log is returned as JSON',async()=>{assert.equal((await get('/api/runs/101/logs/23')).status,404);assert.equal((await get('/api/runs/101/logs/99')).status,404);const r=await get('/api/runs/101/logs/22');assert.equal(r.status,200);assert.match((await r.json()).text,/<script>/);assert.equal(logReads,1);});
 await test('cancel requires nonce, exact origin and typed confirmation',async()=>{const b={id:101,attempt:1,confirm:'CANCEL 101'};assert.equal((await cancel(b,{'X-RepX-Session':'wrong'})).status,403);assert.equal((await cancel(b,{Origin:'https://evil.invalid'})).status,403);assert.equal((await cancel({...b,confirm:'yes'})).status,400);assert.equal(writes.length,0);});
 await test('attempt change or completion blocks cancellation',async()=>{const b={id:101,attempt:1,confirm:'CANCEL 101'};attempts=2;assert.equal((await cancel(b)).status,409);attempts=1;status='completed';assert.equal((await cancel(b)).status,409);status='in_progress';assert.equal(writes.length,0);});
 await test('explicit cancellation calls only fixed endpoint, then cools down',async()=>{const b={id:101,attempt:1,confirm:'CANCEL 101'};assert.equal((await cancel(b)).status,202);assert.equal(writes.length,1);assert.match(writes[0],/\/actions\/runs\/101\/cancel$/);assert.equal((await cancel(b)).status,429);});
 await test('dispatch, merge, release and deployment routes do not mutate',async()=>{for(const p of ['dispatch','merge','release','deploy'])assert.equal((await get('/api/'+p,{method:'POST'})).status,405);assert.equal(writes.length,1);});
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
