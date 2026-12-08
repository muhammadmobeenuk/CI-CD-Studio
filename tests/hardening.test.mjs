import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMonitor} from '../server.mjs';
const port=18922,base=`http://127.0.0.1:${port}`,headers={'X-RepX-Monitor':'1'};
const run={id:11,run_attempt:1,status:'in_progress',head_sha:'b'.repeat(40)};
let calls=0,posts=0,clock=Date.now();
const request=async(p,m='GET')=>{calls++;if(m==='POST'){posts++;return null;}if(p.includes('/actions/runs?'))return {workflow_runs:[run]};if(p.includes('/actions/runners?'))return {runners:[]};if(p.endsWith('/actions/runs/11'))return run;if(p.includes('/jobs?'))return {jobs:[],total_count:0};throw Error('unexpected');};
const s=createMonitor({port,request,now:()=>clock,controls:true});await new Promise(r=>s.listen(port,'127.0.0.1',r));
const get=p=>fetch(base+p,{headers});const session=await(await get('/api/session')).json();const post=(p,b)=>fetch(base+p,{method:'POST',headers:{...headers,Origin:base,'X-RepX-Session':session.nonce,'Content-Type':'application/json'},body:JSON.stringify(b)});
try{
 await test('runtime diagnostics reveal limits, not credentials, and require the monitor header',async()=>{assert.equal((await fetch(base+'/api/health')).status,403);await get('/api/overview');const h=await(await get('/api/health')).json();assert.equal(h.version,12);assert.equal(h.upstream.requestsLastMinute,2);assert.equal(h.upstream.limitPerMinute,40);assert.equal(h.cache.entries,2);assert.ok(h.cache.bytes>0&&h.cache.bytes<=h.cache.limitBytes);assert.equal(h.nonce,undefined);});
 await test('multibyte oversized JSON cannot reach local operations',async()=>{const r=await post('/api/cancel',{padding:'界'.repeat(800)});assert.equal(r.status,413);assert.equal(posts,0);});
 await test('cancellation shares upstream budget and does not dispatch after exhaustion',async()=>{const p=18923,b=`http://127.0.0.1:${p}`;let n=0,remote=0;const m=createMonitor({port:p,controls:true,request:async(endpoint,method='GET')=>{n++;if(method==='POST'){remote++;return null;}if(endpoint.includes('/actions/runs?'))return {workflow_runs:Array.from({length:50},(_,i)=>({...run,id:i+1}))};if(endpoint.includes('/actions/runners?'))return {runners:[]};if(endpoint.includes('/jobs?'))return {jobs:[],total_count:0};return run;}});await new Promise(r=>m.listen(p,'127.0.0.1',r));try{await fetch(b+'/api/overview',{headers});const ss=await(await fetch(b+'/api/session',{headers})).json();for(let id=1;id<=38;id++)assert.equal((await fetch(b+`/api/runs/${id}/jobs`,{headers})).status,200);const res=await fetch(b+'/api/cancel',{method:'POST',headers:{...headers,Origin:b,'X-RepX-Session':ss.nonce,'Content-Type':'application/json'},body:JSON.stringify({id:11,attempt:1,confirm:'CANCEL 11'})});assert.equal(res.status,502);assert.equal(n,40);assert.equal(remote,0);}finally{m.closeAllConnections();await new Promise(r=>m.close(r));}});
}finally{s.closeAllConnections();await new Promise(r=>s.close(r));}
await test('recognizable log credentials masked; ordinary log content retained',async()=>{const {sanitizeLog}=await import('../server.mjs');const token='ghp_'+'a'.repeat(36),raw=`build OK\n${token}\nAuthorization: Bearer abcdef\n-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----\n\u001b[31mred`;const clean=sanitizeLog(raw);assert.match(clean,/build OK/);assert.doesNotMatch(clean,new RegExp(token));assert.doesNotMatch(clean,/abcdef|secret|\u001b/);assert.match(clean,/REDACTED PRIVATE KEY/);});
await test('four simultaneous reads admitted; overflow rejected; capacity restored', {timeout:15000}, async()=>{
 const p=18924,b=`http://127.0.0.1:${p}`;let active=0,peak=0,jobCalls=0;
 let release,entered;const hold=new Promise(r=>release=r),fourEntered=new Promise(r=>entered=r);
 const m=createMonitor({port:p,request:async(endpoint)=>{
  if(endpoint.includes('/actions/runs?'))return {workflow_runs:Array.from({length:11},(_,i)=>({...run,id:i+1}))};
  if(endpoint.includes('/actions/runners?'))return {runners:[]};
  if(endpoint.includes('/jobs?')){jobCalls++;active++;peak=Math.max(peak,active);if(active===4)entered();try{await hold;return {jobs:[],total_count:0};}finally{active--;}}
  throw Error('unexpected');
 }});await new Promise(r=>m.listen(p,'127.0.0.1',r));
 const get=id=>fetch(b+`/api/runs/${id}/jobs`,{headers,signal:AbortSignal.timeout(5000)});
 const health=async()=> (await (await fetch(b+'/api/health',{headers})).json()).upstream;
 let admitted=[];
 try{
  assert.equal((await fetch(b+'/api/overview',{headers})).status,200);
  admitted=Array.from({length:4},(_,i)=>get(i+1));admitted.forEach(p=>p.catch(()=>{}));
  await Promise.race([fourEntered, new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('Four reads did not enter')),4000);t.unref();})]);
  const overflow=await Promise.all(Array.from({length:6},(_,i)=>get(i+5)));
  assert.ok(overflow.every(r=>r.status===502));assert.equal(peak,4);assert.equal(jobCalls,4);
  assert.equal((await health()).active,4);assert.equal((await health()).requestsLastMinute,6);
  release();assert.ok((await Promise.all(admitted)).every(r=>r.status===200));
  assert.equal((await health()).active,0);assert.equal((await get(11)).status,200);
  assert.equal(jobCalls,5);assert.equal((await health()).requestsLastMinute,7);
 }finally{release();await Promise.allSettled(admitted);m.closeAllConnections();await new Promise(r=>m.close(r));}
});
