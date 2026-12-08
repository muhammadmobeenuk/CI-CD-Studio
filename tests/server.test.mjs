import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMonitor,REPO} from '../server.mjs';
import http from 'node:http';
const port=18787, base=`http://127.0.0.1:${port}`;
let clock=Date.parse('2026-12-07T12:00:00Z'),attempt=1,fail=false,runnerFail=false,calls=[];
const runs=()=>({workflow_runs:[{id:101,workflow_id:501,display_title:'<img src=x onerror=alert(1)>',status:'in_progress',run_attempt:attempt,pull_requests:[{number:5}],token:'secret-never-return'}]});
const fixture=async url=>{calls.push(url);if(url.includes('/actions/runs?')){if(fail)throw Error('private secret');return runs();}if(url.includes('/actions/runners?')){if(runnerFail)throw Error('denied');return {runners:[{name:'repx-ci-vm',status:'online',busy:true,labels:[{name:'self-hosted'}]}]};}if(url.includes('/jobs?'))return {total_count:101,jobs:[{id:12,name:'Build',status:'in_progress',steps:[{name:'Test',status:'in_progress',secret:'do not expose'}]}]};throw Error('unexpected URL');};
const server=createMonitor({port,request:fixture,now:()=>clock});await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
const get=(url,opts={})=>fetch(base+url,{...opts,headers:{'X-RepX-Monitor':'1',...opts.headers}});
try{
 await test('static HTML & external script with strict CSP',async()=>{const r=await get('/');assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);assert.match(await r.text(),/src="app.js"/);assert.equal((await get('/app.js')).status,200);});
 await test('mutation blocked',async()=>assert.equal((await get('/api/overview',{method:'POST'})).status,405));
 await test('wrong origin blocked',async()=>assert.equal((await get('/api/overview',{headers:{Origin:'https://evil.example'}})).status,403));
 await test('cross-site request blocked',async()=>assert.equal((await get('/api/overview',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403));
 await test('missing API header blocked',async()=>assert.equal((await fetch(base+'/api/overview')).status,403));
 await test('forged Host blocked',async()=>{const status=await new Promise((resolve,reject)=>{http.get(base+'/api/overview',{headers:{Host:'evil.example','X-RepX-Monitor':'1'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject)});assert.equal(status,403);});
 await test('file traversal and arbitrary endpoint blocked',async()=>{assert.equal((await get('/server.mjs')).status,404);assert.equal((await get('/api/runs/123/jobs')).status,404);assert.equal((await get('/api/runs/101%2Fjobs/jobs')).status,404);});
 await test('concurrent requests coalesce and secrets stripped',async()=>{calls=[];const rs=await Promise.all([get('/api/overview'),get('/api/overview')]);const x=await rs[0].json();assert.equal(x.runs[0].id,101);assert.equal(x.runs[0].workflow_id,501);assert.equal(x.runs[0].token,undefined);assert.equal(calls.length,2);assert.equal(x.observedAt,new Date(clock).toISOString());});
 await test('cache does not advance observed timestamp',async()=>{clock+=1000;const x=await (await get('/api/overview')).json();assert.equal(Date.parse(x.observedAt),clock-1000);});
 await test('job endpoint pinned to attempt; partial list and field allowlist',async()=>{const x=await (await get('/api/runs/101/jobs')).json();assert.equal(x.attempt,1);assert.equal(x.truncated,true);assert.equal(x.jobs[0].steps[0].secret,undefined);assert.ok(calls.includes(`repos/${REPO}/actions/runs/101/attempts/1/jobs?per_page=100`));});
 await test('rerun invalidates jobs cache',async()=>{attempt=2;clock+=16000;await get('/api/overview');const x=await (await get('/api/runs/101/jobs')).json();assert.equal(x.attempt,2);assert.ok(calls.includes(`repos/${REPO}/actions/runs/101/attempts/2/jobs?per_page=100`));});
 await test('runner permission failure remains separate',async()=>{runnerFail=true;clock+=31000;const x=await (await get('/api/overview')).json();assert.equal(x.runs.length,1);assert.equal(x.runners,null);assert.equal(x.runnersObservedAt,null);});
 await test('error does not leak CLI output',async()=>{fail=true;clock+=31000;const r=await get('/api/overview');assert.equal(r.status,502);assert.doesNotMatch(await r.text(),/private secret/);});
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
