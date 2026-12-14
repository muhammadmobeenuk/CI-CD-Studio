import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,writeFileSync,rmSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {generateKeyPairSync,sign} from 'node:crypto';
import {metrics,plan,recovery,classify,pressure} from '../centre/intelligence.mjs';
import {store,record,atomic,integrity} from '../centre/store.mjs';
import {run,register,proposal,order} from '../centre/projects.mjs';
import {archive,prepare,measurements} from '../centre/artifacts.mjs';
import {snapshot} from '../centre/snapshot.mjs';
import {backup,restoreDrill,authenticate,capture,handoff} from '../centre/control.mjs';
import {profileBusy} from '../autopilot/admission.mjs';
import {groupActive,killProcessTree} from '../validation-engine.mjs';
import {localServer} from '../local/server.mjs';
function temp(t){const d=mkdtempSync(join(tmpdir(),'centre-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d}
function repo(t,bad=false){
 const home=temp(t),root=temp(t);
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
 git('init','-q');git('config','user.name','Fixture');git('config','user.email','test@example.invalid');
 mkdirSync(join(root,'tests'));
 writeFileSync(join(root,'tests','sample.test.mjs'),bad?"throw Error('Assertion failed secret=TEST_CREDENTIAL')":"import 'node:test'");
 git('add','.');git('commit','-qm','fixture');register(home,'demo',root);
 return {home,root,git,sha:git('rev-parse','HEAD')};
}
const job={id:'j',sha:'sha',ownerPid:3,state:'RUNNING',runtime:'rt',checkpoints:[{stageId:'01',executionId:'x',commit:'sha',state:'COMPLETE'}]};
const state={job,head:'sha',owner:{id:'j',pid:3,at:new Date(0).toISOString()},reservation:{jobId:'j',runtimeId:'rt'},alive:false,events:[{job:'j',stage:'01',execution:'x',state:'COMPLETE',sha:'sha'}]};
for(const [name,input] of Object.entries({CHECKPOINTS_PRESERVED:{},CANCEL_PENDING:{cancel:{jobId:'j'}},UNKNOWN_OWNER:{alive:null},CHECK_HEARTBEAT:{alive:true},WAIT_FOR_OWNER:{now:10},MONITOR:{now:10,alive:true},IDENTITY_CONFLICT:{pending:{runtime:'other'}},CHECKPOINT_CONFLICT:{events:[...state.events,{...state.events[0],execution:'other'}]},STALE:{head:'moved'},VERIFY_PROVIDER:{events:[]}})){
 test('recovery never authorizes replay '+name,()=>{const result=recovery({...state,...input});assert.equal(result.state,name);assert.equal(result.replay,false);assert.equal(result.release,false)});
}
test('ordered gates fail closed for cyclic inputs and unavailable Linux',()=>{
 const options={busy:false,resources:{workers:1},cloud:true,remaining:3,estimate:1};
 assert.throws(()=>plan([{id:'a',needs:['a']}],options));
 const gates=[{id:'a'},{id:'b',linux:true,remote:true,needs:['a']}];
 assert.deepEqual(plan(gates,options).map(x=>x.route),['LOCAL','BLOCKED']);
 assert.equal(plan(gates,{...options,vm:true})[1].route,'VM');
 assert.equal(plan(gates,{...options,approved:true,remaining:0})[1].route,'BLOCKED');
 assert.equal(plan(gates,{...options,approved:true})[1].route,'CLOUD_REVIEW');
});
test('failure classification avoids repair for infrastructure and security',()=>{
 assert.equal(classify('EPERM assertion'),'INFRASTRUCTURE');assert.equal(classify('TS1002'),'TYPE');assert.equal(classify('secret exposure'),'SECURITY');
});
test('analytics do not count cancelled jobs as success or failure',()=>{
 const rows=[{at:10,state:'CANCELLED'},{at:11,state:'FAIL',sha:'a',seconds:2},{at:1011,state:'PASS',sha:'a',seconds:10}];
 const a=metrics(rows);assert.equal(a.rate,50);assert.equal(a.inconsistent,1);assert.equal(a.p95,10);assert.equal(a.meanRecoverySeconds,1);assert.equal(metrics([]).median,null);
});
test('local verification binds exact revision and produces a review-only draft',async t=>{
 const {home,root,sha}=repo(t);
 assert.equal(proposal(home,'demo').sha,sha);
 await assert.rejects(run(home,'demo','other'));
 const row=await run(home,'demo',sha);assert.equal(row.state,'PASS');assert.equal(prepare(home,'demo',row.id).delivery,false);
 assert.equal(snapshot(home).rows[0].id,row.id);
 writeFileSync(join(root,'untracked'),'changed');assert.throws(()=>prepare(home,'demo',row.id));
});
test('manual repair withholds raw errors and rejects duplicate requests',async t=>{
 const {home,sha}=repo(t,true),row=await run(home,'demo',sha);
 assert.equal(row.state,'FAIL');
 const task=handoff(home,'demo',row.id);assert.equal(task.state,'AWAITING_REVIEW');assert(!JSON.stringify(task).includes('TEST_CREDENTIAL'));
 assert.throws(()=>handoff(home,'demo',row.id));
});
test('pre-cancellation cannot grant a passing result',async t=>{
 const {home,sha}=repo(t);const row=await run(home,'demo',sha,{signal:AbortSignal.abort()});assert.equal(row.state,'CANCELLED');assert(!profileBusy(home));
});
test('source cache verifies content and refuses modified object',t=>{
 const {home,sha}=repo(t);
 const first=archive(home,'demo',sha);assert(!first.hit);assert(archive(home,'demo',sha).hit);
 writeFileSync(join(home,'source-cache','demo',first.digest+'.zip'),'tampered');assert.throws(()=>archive(home,'demo',sha),/digest/);
});
test('sensitive filenames stop source packaging',t=>{
 const {home,root,git}=repo(t);writeFileSync(join(root,'.env'),'fake');git('add','.env');git('commit','-qm','test');assert.throws(()=>archive(home,'demo',git('rev-parse','HEAD')),/sensitive/);
});
test('lease blocks concurrent local or profile execution',async t=>{
 const {home,sha}=repo(t);store(home,d=>d.exec("INSERT INTO leases VALUES('local',1,'busy')"));
 assert(profileBusy(home));await assert.rejects(run(home,'demo',sha));
});
test('upstream dependencies and fairness',()=>{
 const list=[{id:'a',deps:'[]'},{id:'b',deps:'[]'},{id:'c',deps:'["a"]'}];
 assert.deepEqual(order(list,{a:500,b:100}).map(x=>x.id),['b','a','c']);assert.throws(()=>order(list.slice(-1)));
});
test('atomic audit rollback, tamper detection and isolated restore',t=>{
 const home=temp(t);
 const digest=store(home,db=>{
 assert.throws(()=>atomic(db,()=>{record(db,'BAD',{});throw Error('interrupt')}));
 assert.equal(integrity(db),'');return record(db,'OK',{});
 });
 const copy=backup(home);
 assert.equal(restoreDrill(copy.file,copy.sha256,join(home,'drill')).audit,digest);
 assert.throws(()=>restoreDrill(copy.file,'bad',join(home,'fail')));
 store(home,d=>{d.exec("UPDATE audit SET kind='bad'");assert.throws(()=>integrity(d))});
});
test('signature binds exact bytes and pinned key',t=>{
 const h=temp(t),m=join(h,'manifest'),k=join(h,'key'),s=join(h,'sig');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 writeFileSync(m,'abc');writeFileSync(k,publicKey.export({type:'spki',format:'pem'}));writeFileSync(s,sign(null,Buffer.from('abc'),privateKey));
 assert(authenticate(m,k,s).signature);writeFileSync(m,'xyz');assert.throws(()=>authenticate(m,k,s));
});
test('empty home and repeated recovery review remain isolated and idempotent',t=>{
 const h=temp(t),other=temp(t);assert.equal(snapshot(h).rows.length,0);
 capture(h);capture(h);assert.equal(snapshot(h).audit.length,1);assert.equal(snapshot(other).audit.length,0);
});
test('coverage and output measurements reject stale data',t=>{
 const d=temp(t);mkdirSync(join(d,'dist'));mkdirSync(join(d,'coverage'));
 writeFileSync(join(d,'dist','app.js'),'123');writeFileSync(join(d,'coverage','coverage-summary.json'),'{"total":{"lines":{"pct":87}}}');
 assert.deepEqual(measurements(d,0),{buildBytes:3,coverage:87});assert.deepEqual(measurements(d,Date.now()+10000),{});
});
test('centre snapshot enforces local monitor header and rejects foreign origins',async t=>{
 const s=localServer();s.listen(0,'127.0.0.1');await once(s,'listening');t.after(()=>s.close());
 const url='http://127.0.0.1:'+s.address().port+'/api/centre';
 assert.equal((await fetch(url)).status,403);
 assert.equal((await fetch(url,{headers:{origin:'https://example.invalid','x-repx-monitor':'1'}})).status,403);
});
test('process group verification follows grandchild after leader exit on Linux',async t=>{
 if(process.platform!=='linux'){assert.equal(groupActive(process.pid),true);return}
 const child=spawn(process.execPath,['-e',"require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},15000)'],{stdio:'ignore'}).unref()"],{detached:true,stdio:'ignore'});
 await once(child,'exit');assert(groupActive(child.pid));assert((await killProcessTree(child.pid)).confirmedDead);assert(!groupActive(child.pid));
});
import {batch} from '../centre/projects.mjs';
import {receiveIdle} from '../centre/control.mjs';
import vm from 'node:vm';
test('failed upstream prevents a dependent batch from executing',async t=>{
 const a=repo(t,true),b=repo(t);
 register(a.home,'next',b.root,['demo']);
 const plan={demo:a.sha,next:b.sha};
 const result=await batch(a.home,plan,new AbortController().signal);
 assert.equal(result.results.demo.state,'FAIL');assert.equal(result.results.next.state,'BLOCKED');
 await assert.rejects(batch(a.home,{next:b.sha},new AbortController().signal));
});
test('idle receipt deduplicates only after identity validation and contains no conversation text',t=>{
 const {home,root}=repo(t),payload={cwd:root,conversationId:'private-text'};
 assert.equal(receiveIdle(home,payload,{},()=>false),false);
 assert.equal(receiveIdle(home,payload,{},()=>true),true);
 assert.equal(receiveIdle(home,payload,{},()=>true),false);
 assert(!store(home,d=>d.prepare('SELECT body FROM audit WHERE kind=?').get('IDE_IDLE').body).includes('private-text'));
});
test('all thirty views render with empty and observed data in DOM harness',async t=>{
 const {home,sha}=repo(t);
 for(const full of [false,true]){
 if(full)await run(home,'demo',sha);
 const data=snapshot(home),elements={},location={hash:'#v1'},window={scrollTo(){}};
 const el=id=>elements[id]??={value:'30',focus(){},innerHTML:'',replaceChildren(){this.innerHTML=''}};
 const document={getElementById:el,addEventListener(){},querySelectorAll(){return []}};
 const context=vm.createContext({window,location,document,AbortSignal,fetch:async()=>({ok:true,json:async()=>data})});
 vm.runInContext(readFileSync(new URL('../centre/ui.js',import.meta.url),'utf8'),context);
 await new Promise(r=>setImmediate(r));
 for(let i=1;i<=30;i++){
 el('view').innerHTML='';location.hash='#v'+i;window.onhashchange();
 assert(el('view').innerHTML.includes('<article>')||el('view').innerHTML.includes('<input'),String(i));
 assert(!el('view').innerHTML.includes('NaN'));
 }
 }
});
test('advisory endpoints omit raw job logs and credentials',async t=>{
 const h=temp(t),id='12345678-1234-1234-1234-123456789012';
 writeFileSync(join(h,'job-'+id+'.json'),JSON.stringify({id,started:new Date().toISOString(),state:'FAIL',logs:['fake_secret'],repo:'/private/path',stages:[{id:'test',summary:'fake_secret',status:'fail'}]}));
 const {reader}=await import('../centre/snapshot.mjs');
 const get=reader(h),[a,b]=await Promise.all([get(),get()]);
 assert.equal(a.rows.length,1);assert.equal(a,b);assert.doesNotMatch(JSON.stringify(a),/fake_secret|private\/path/);
});
import {reconcile,projection} from '../centre/settlement.mjs';
function cancelled(){
 const time=Date.parse('2026-12-14T00:19:29.072Z'),end=time+2488898,at=x=>new Date(x).toISOString();
 const id='12345678-1234-1234-1234-123456789012',runtime='studio-example',day='2026-12-14';
 const config={rate:.26,daily:.5,units:10},record={id,state:'CANCELLED',runtime,finished:at(end)};
 const ledger={schema:2,day,count:1,activeReservation:{reservationId:'abc',day,jobId:id,runtimeId:runtime,preliminaryDelta:.312,startedAt:at(time-1000)},ratePerHour:.26,spent:.312,allocated:.737142,activeRuntimes:[],failedCleanups:[],lastConfirmedShutdown:{runtimeId:runtime,confirmedAt:at(end)},entries:[{type:'runtime_started',at:at(time),jobId:id,runtimeId:runtime},{type:'release',runtimeId:runtime,at:at(end)}]};
 return {ledger,record,config,end};
}
test('December recovery uses runtime events, preserves the input and refuses duplicate settlement',()=>{
 const {ledger,record,config,end}=cancelled(),p=projection(ledger,record,config,end);
 assert.equal(p.summary.spent,.179754);assert.equal(p.summary.allocated,.604896);assert.equal(ledger.spent,.312);
 assert.throws(()=>projection(p.result,record,config,end));
 assert.throws(()=>projection(ledger,record,{rate:1},end));
 assert.throws(()=>projection(ledger,record,config,end+86400000));
});
test('terminal settlement blocks active resources and conflicting journal events',()=>{
 const {ledger,record,config,end}=cancelled();
 assert.throws(()=>projection({...ledger,activeRuntimes:[{}]},record,config,end));
 ledger.entries.push(ledger.entries[0]);assert.throws(()=>projection(ledger,record,config,end));
});
test('settlement confirmation binds live state and preserves a recoverable backup in isolated home',t=>{
 const h=temp(t),{ledger,record,config}=cancelled();
 const day=new Date().toISOString().slice(0,10);
 ledger.day=ledger.activeReservation.day=day;
 const now=Date.now();
 for(const [i,e] of ledger.entries.entries())e.at=new Date(now-5000+i*1000).toISOString();
 ledger.activeReservation.startedAt=new Date(now-6000).toISOString();
 ledger.lastConfirmedShutdown.confirmedAt=ledger.entries[1].at;
 for(const [name,v] of Object.entries({latest:record,config,budget:ledger,['job-'+record.id]:record}))writeFileSync(join(h,name+'.json'),JSON.stringify(v));
 const preview=reconcile(h);assert.throws(()=>reconcile(h,'bad'));
 const applied=reconcile(h,preview.token);assert(existsSync(applied.backup));assert.throws(()=>reconcile(h,preview.token));
});
import {cacheReview} from '../centre/artifacts.mjs';
import {utimesSync} from 'node:fs';
test('cache cleanup requires an exact review and protects unrelated files',t=>{
 const {home,sha}=repo(t),item=archive(home,'demo',sha),dir=join(home,'source-cache','demo');
 const file=join(dir,item.digest+'.zip');utimesSync(file,1,1);writeFileSync(join(dir,'other.zip'),'foreign');
 const p=cacheReview(home,'demo');assert.equal(p.expired,1);
 assert.throws(()=>cacheReview(home,'demo','wrong'));
 cacheReview(home,'demo',p.digest);assert(!existsSync(file));assert(existsSync(join(dir,'other.zip')));
});
test('local archive refuses a known credential pattern in a neutral file',t=>{
 const {root,home,git}=repo(t);writeFileSync(join(root,'example.txt'),'ghp_'+'x'.repeat(36));git('add','.');git('commit','-qm','fixture');
 assert.throws(()=>archive(home,'demo',git('rev-parse','HEAD')),/credential/);
});
