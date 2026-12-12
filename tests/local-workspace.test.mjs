import test from 'node:test';
import assert from 'node:assert/strict';
import {assets,identity,localServer} from '../local/server.mjs';
import {assess} from '../local/readiness.mjs';
import {browserFixture} from '../acceptance/browser.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const pkg=identity();
function record(){
 const stages=['inventory','frontend','tests','browser'].map(name=>({name,status:'passed',durationMs:43,exit:0}));
 stages[2].counts={tests:pkg.expectedTests,pass:pkg.expectedTests,fail:0,cancelled:0,skipped:0,todo:0};
 return {schema:1,manifest:pkg.digest,version:pkg.version,started:'2026-01-01T00:00:00Z',finished:'2026-01-01T00:01:00Z',status:'passed',platform:'win32',stages};
}
test('report reconciliation pins release and rejects missing or misreported checks',()=>{
 assert.equal(assess(record(),pkg).status,'passed');
 for(const change of [r=>r.manifest='0'.repeat(64),r=>r.version='16.6',r=>r.stages.reverse(),r=>r.stages.pop(),r=>r.stages[1].exit=2,
  r=>{r.stages[2].counts.tests=r.stages[2].counts.pass=1},r=>r.stages[2].counts.skipped++,r=>r.stages[2].counts.pass--,r=>r.platform='linux',r=>r.finished='invalid',r=>r.status='incomplete']){
  const r=record();change(r);assert.equal(assess(r,pkg).status,'invalid');
 }
 const r=record();r.status=r.stages[3].status='incomplete';assert.equal(assess(r,pkg).status,'incomplete');
 r.status=r.stages[1].status='failed';assert.equal(assess(r,pkg).status,'failed');
});
async function start(t,server){
 await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
 t.after(()=>{server.closeAllConnections();server.close()});
 return 'http://127.0.0.1:'+server.address().port;
}
const headers={'x-repx-monitor':'1'};
test('local workspace has no remote monitor API, executable job requests or cross-origin reads',async t=>{
 let requests=0;
 const base=await start(t,localServer({load:async()=>{requests++;return {cpu:7}},queue:()=>({jobs:[]})}));
 for(const [path,opts,status] of [['/api/local-queue',{},403],['/api/local-queue',{headers:{...headers,origin:'https://example.org'}},403],
 ['/api/local-queue',{headers,method:'POST'},405],['/api/cancel',{headers,method:'POST'},405],['/api/overview',{headers},404],['/server.mjs',{headers},404]]){
  assert.equal((await fetch(base+path,opts)).status,status);
 }
 assert.equal(requests,0);
 assert.deepEqual(await (await fetch(base+'/api/package',{headers})).json(),pkg);
 assert.equal((await (await fetch(base+'/api/local-queue',{headers})).json()).resource.cpu,7);
 assert.equal(requests,1);
 const page=await fetch(base);assert.match(page.headers.get('content-security-policy'),/connect-src 'self'/);
 const notebook=await fetch(base+'/RepX-Colab.ipynb');
 assert.equal(await notebook.text(),readFileSync(new URL('../colab/RepX-Colab.ipynb',import.meta.url),'utf8'));
});
test('queue failure reports unavailable without leaking diagnostic text',async t=>{
 const base=await start(t,localServer({load:async()=>{throw Error('private path')}}));
 const reply=await fetch(base+'/api/local-queue',{headers});
 assert.equal(reply.status,503);assert.doesNotMatch(await reply.text(),/private path/);
});
test('local and full screens both enter the isolated browser fixture',async t=>{
 const base=await start(t,browserFixture());
 for(const [path,token] of [['/frame?desk=1&width=390','/desk?width=390'],['/desk','/local.js'],['/','src="app.js"'],['/local.js','assess('],['/readiness.mjs','manifest']]){
  const r=await fetch(base+path);assert.equal(r.status,200);assert.ok((await r.text()).includes(token),path);
 }
});
test('assembled local client switches panels, imports workstation reports and clears prior results',async()=>{
 const bundle=assets(),html=bundle.get('/')[1],elements={},events={},calls=[];
 const item=()=>({dataset:{},value:'',files:[],validity:{valid:true},children:[],append(...a){this.children.push(...a)},replaceChildren(){this.children=[]},setAttribute(){},removeAttribute(){},addEventListener(){}});
 const el=id=>{assert.ok(html.includes('id="'+id+'"'),id);return elements[id]??=item()};
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
 el('sqFolder').value='D:\\Studio';el('sqAction').value='run quick';
 const location={hash:''},window={addEventListener:(name,fn)=>events[name]=fn,dispatchEvent:e=>events[e.type]?.()};
 const script=bundle.get('/local.js')[1].replace("import {assess} from '/readiness.mjs';",'');
 vm.runInNewContext(script,{location,window,assess,Event,AbortSignal,setInterval(){},document:{getElementById:el,addEventListener(){},createElement:item,querySelectorAll(){return []}},
 fetch:async url=>{calls.push(url);return {ok:true,json:async()=>url==='/api/package'?pkg:{jobs:[],resource:{cpu:21,workers:1,used:42}}}}});
 await new Promise(ok=>setImmediate(ok));
 assert.equal(el('sqCPU').textContent,'21%');assert.equal(el('cloudPilot').hidden,true);
 assert.deepEqual(calls,['/api/package','/api/local-queue']);
 location.hash='#colab';events.hashchange();assert.equal(el('cloudPilot').hidden,false);assert.equal(el('sched').hidden,true);
 location.hash='#checks';events.hashchange();assert.equal(el('checks').hidden,false);
 el('localReport').files=[{size:512,text:async()=>JSON.stringify(record())}];
 await el('localReport').onchange();assert.match(el('evidence').textContent,/PASSED/);assert.equal(el('checkResults').children.length,4);
 el('localReport').files=[{size:512,text:async()=>'{}'}];await el('localReport').onchange();
 assert.match(el('evidence').textContent,/INVALID/);assert.equal(el('checkResults').children.length,0);
 el('localReport').files=[];el('clearReport').onclick();assert.match(el('evidence').textContent,/No report/);
});
