import test from 'node:test';
import assert from 'node:assert/strict';
import {openQueue,add,claim,finish,decide,recover,snapshot} from '../scheduler/engine.mjs';
import {createMonitor} from '../server.mjs';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
const sha='a'.repeat(40);
test('telemetry fails closed and respects the admission limits',()=>{
 for(const [cpu,ram,free,n] of [[0,0,10,2],[39,64,6,2],[40,20,9,1],[12,65,10,1],[50,79,3,1],[65,50,5,0],[5,80,7,0],[12,14,2,0],[null,0,4,0],[NaN,50,8,0],[12,-3,5,0],[1,10,Infinity,0]])assert.equal(decide(cpu,ram,free).workers,n);
});
test('queue persists across sessions, collapses duplicates and serialises worktrees',t=>{
 const dir=mkdtempSync(join(tmpdir(),'studio-db-')),p=join(dir,'test.sqlite');
 const a=openQueue(p),b=openQueue(p);
 t.after(()=>{a.close();b.close();rmSync(dir,{recursive:true,force:true})});
 const first=add(a,'localpath',sha,'quick');
 assert.equal(first.id,add(b,'localpath',sha,'quick').id);
 const second=add(b,'localpath2',sha,'suite');
 assert.equal(snapshot(p).waiting,2);assert.equal(claim(a,first.id,0),undefined);
 assert.ok(claim(a,first.id,1));assert.equal(claim(b,second.id,2),undefined);
 assert.throws(()=>recover(b,first.id,'localpath'),/still present/);
 assert.ok(!JSON.stringify(snapshot(p)).includes('localpath'));
 finish(a,first.id,'passed','ok');assert.ok(claim(b,second.id,2));
 assert.equal(snapshot(p).active,1);
});
test('no arbitrary command, unreviewed base or invalid transition',()=>{
 const db=openQueue(':memory:');
 assert.throws(()=>add(db,'a',sha,'shell'));
 assert.throws(()=>add(db,'a',sha,'impact','--help'));
 assert.throws(()=>add(db,'a',sha,'quick','abc'));
 assert.throws(()=>finish(db,7,'running','bad'));db.close();
});
test('stale owner can be released explicitly only from its own checkout',()=>{
 const db=openQueue(':memory:');const job=add(db,'test',sha,'suite');
 claim(db,job.id,1);
 db.exec('UPDATE jobs SET owner=NULL');
 assert.throws(()=>recover(db,job.id,'other'));
 assert.equal(recover(db,job.id,'test').state,'interrupted');db.close();
});
test('local queue only serves primary, monitor-header GETs, no POST',async()=>{
 for(const repository of ['muhammadmobeenuk/RepX-AI','another/repo']){
  const s=createMonitor({repository,port:0,request:async()=>[]});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));
  try{
   const url='http://127.0.0.1:'+s.address().port+'/api/local-queue';
   const headers={'x-repx-monitor':'1'};
   assert.equal((await fetch(url)).status,403);
   assert.equal((await fetch(url,{headers,method:'POST'})).status,405);
   const r=await fetch(url,{headers});
   if(repository==='another/repo')assert.equal(r.status,403);
   else{assert.equal(r.status,200);const result=await r.json();assert.ok([0,1,2].includes(result.resource.workers));}
  }finally{s.closeAllConnections();s.close()}
 }
});
test('queue panel displays sampled values, handles failure and quotes commands',async()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),nodes={};
 const element=()=>({dataset:{},value:'',append(){},removeAttribute(){},replaceChildren(){}});
 const byId=id=>{assert.ok(html.includes('id="'+id+'"'));return nodes[id]??=element()};
 byId('sqFolder').value='D:\\An Example';byId('sqAction').value='run quick';
 let fail=false;
 vm.runInNewContext(readFileSync(new URL('../frontend/25-scheduler.js',import.meta.url),'utf8'),{
  window:{addEventListener(){}},document:{getElementById:byId,createElement:element},primaryScope:true,
  currentView:'orchestration',foregroundPoll(){},get:async()=>{
   if(fail)throw Error('offline');
   return {resource:{cpu:33,used:10,workers:2,at:1},active:0,waiting:1,jobs:[{id:1,state:'waiting',created:1}]}
  }});
 await new Promise(r=>setImmediate(r));
 assert.equal(nodes.sqCPU.textContent,'33%');
 assert.equal(nodes.sqCommand.textContent,"node 'D:\\An Example\\studio.mjs' run quick");
 nodes.sqAction.value='run impact';nodes.sqAction.oninput();assert.equal(nodes.sqCopy.disabled,true);
 nodes.sqBase.value=sha;nodes.sqBase.oninput();assert.equal(nodes.sqCopy.disabled,false);
 fail=true;await nodes.sqRefresh.onclick();assert.equal(nodes.sqCPU.textContent,'—');
});
