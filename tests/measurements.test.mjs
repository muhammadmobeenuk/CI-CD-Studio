import test from 'node:test';
import assert from 'node:assert/strict';
import {measure} from '../scheduler/load.mjs';
import {add,openQueue,recordLoad,snapshot} from '../scheduler/engine.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {browserFixture} from '../acceptance/browser.mjs';
test('host telemetry computes CPU deltas, records peak memory and cannot close twice',()=>{
 const rows=[{total:100,idle:30,used:53},{total:300,idle:110,used:45}],ticks=[0,2500];
 const stop=measure(()=>rows.shift(),()=>ticks.shift());
 assert.deepEqual(stop(),{mean:60,peak:60,ram:53,elapsed:2500,count:1});
 assert.throws(stop,/already ended/);
});
test('short tasks and non-advancing CPU clocks do not produce numbers',()=>{
 for(const [total,duration] of [[100,900],[300,499]]){
  const rows=[{total:100,idle:30,used:53},{total,idle:50,used:48}],ticks=[0,duration];
  assert.equal(measure(()=>rows.shift(),()=>ticks.shift())(),null);
 }
});
test('read-only dashboard distinguishes old records from measured jobs',t=>{
 const dir=mkdtempSync(join(tmpdir(),'studio-load-')),path=join(dir,'db'),db=openQueue(path);
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const job=add(db,'local','a'.repeat(40),'quick');
 assert.equal(snapshot(path).jobs[0].host,null);
 recordLoad(db,job.id,{elapsed:2000,mean:51,peak:69,ram:77,count:2});
 assert.equal(snapshot(path).jobs[0].host.peak,69);
 db.exec('DROP TABLE measurements');assert.equal(snapshot(path).jobs[0].host,undefined);
});
test('isolated dashboard fixture serves the packaged UI and synthetic queue only',async()=>{
 const server=browserFixture();
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const html=await (await fetch(base)).text();
  for(const part of ['watch.js','probe.js','sqCPU','cpBudget'])assert.ok(html.includes(part));
  assert.equal((await (await fetch(base+'/api/local-queue')).json()).resource.cpu,27);
  assert.equal((await fetch(base+'/api/cancel',{method:'POST'})).status,403);
  assert.equal((await fetch(base+'/server.mjs')).status,404);
 }finally{server.closeAllConnections();server.close()}
});
