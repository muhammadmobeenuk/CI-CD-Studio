import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import {profileSpec} from '../autopilot/profiles.mjs';
import {profileBusy,withProfileAdmission} from '../autopilot/admission.mjs';
import {safeToStop,probeProfile,lifecycleStatus,startManaged,stopManaged} from '../local/lifecycle.mjs';
import {assets,identity} from '../local/server.mjs';
import {writeState} from '../autopilot/state-io.mjs';
import {createEmptyLedger} from '../autopilot/budget.mjs';
const temp=t=>{const d=mkdtempSync(join(tmpdir(),'studio-v1941-'));t.after(()=>rmSync(d,{recursive:true,force:true,maxRetries:5,retryDelay:150}));return d};
const listen=s=>new Promise((r,j)=>s.once('error',j).listen(0,'127.0.0.1',()=>r(s.address().port)));
const close=s=>new Promise(r=>s.close(r));
const until=async(fn,ok,ms=25000)=>{const end=Date.now()+ms;let v;do{v=await fn();if(ok(v))return v;await delay(250)}while(Date.now()<end);throw Error('Timed out: '+JSON.stringify(v))};
const testIdentity=()=>({...identity(),profile:'primary',instance:null});
test('central profile mapping has three isolated fixed ports; live diagnostics scoped to selected profile',t=>{
 const d=temp(t),a=profileLayout('primary',d),b=profileLayout('secondary',d),c=profileLayout('third',d);assert.deepEqual([a.port,b.port,c.port],[8795,8796,8797]);assert.equal(new Set([a.home,b.home,c.home]).size,3);assert.throws(()=>profileLayout('__proto__',d));assert.deepEqual(profileSpec('secondary','doctor-live',[],d).cmd,['autopilot/cli.mjs','doctor','--live']);
});
test('profile probe checks version, digest and profile, distinguishes closed versus unreachable',async()=>{
 const p=profileLayout('primary');assert.equal((await probeProfile(p,async()=>Response.json(testIdentity()))).state,'MATCH');
 for(const v of [{profile:'third'},{digest:'0'.repeat(64)},{version:'19.3'}])assert.equal((await probeProfile(p,async()=>Response.json({...testIdentity(),...v}))).state,'DIFFERENT');
 assert.equal((await probeProfile(p,async()=>{throw Object.assign(Error(),{code:'ECONNREFUSED'})})).state,'STOPPED');assert.equal((await probeProfile(p,async()=>{throw Error('timeout')})).state,'UNREACHABLE');
});
test('profile stop is blocked by running lock, reservation, pending runtime, or running record',t=>{
 const d=temp(t),p={home:d};assert.equal(safeToStop(p),true);for(const [name,value] of [['pending',{jobId:'x'}],['latest',{state:'RUNNING'}],['budget',{...createEmptyLedger(),activeReservation:{jobId:'x',preliminaryDelta:1}}]]){writeState(join(d,name+'.json'),value);assert.equal(safeToStop(p),false);rmSync(join(d,name+'.json'))}mkdirSync(join(d,'running'));assert.equal(safeToStop(p),false);
});
test('corrupt profile state never looks idle or authorizes stop',t=>{const d=temp(t);writeFileSync(join(d,'budget.json'),'{');assert.throws(()=>profileBusy(d));assert.equal(safeToStop({home:d}),false)});
test('cross-profile admission refuses competing and unresolved jobs without altering evidence',t=>{
 const d=temp(t),a=profileLayout('primary',d),b=profileLayout('secondary',d);mkdirSync(join(b.home,'running'),{recursive:true});assert.throws(()=>withProfileAdmission(()=>assert.fail('must not start'),{name:a.name,home:a.home,root:d}),/Another profile/);rmSync(join(b.home,'running'),{recursive:true});assert.equal(withProfileAdmission(()=>42,{name:a.name,home:a.home,root:d}),42);writeState(join(b.home,'pending.json'),{jobId:'x'});assert.throws(()=>withProfileAdmission(()=>0,{name:a.name,home:a.home,root:d}),/Another profile/);
});
test('cross-profile guard rejects corrupt peer state but does not touch explicitly isolated automation homes',t=>{
 const d=temp(t),a=profileLayout('primary',d),b=profileLayout('third',d);mkdirSync(b.home,{recursive:true});writeFileSync(join(b.home,'budget.json'),'{');assert.throws(()=>withProfileAdmission(()=>0,{name:a.name,home:a.home,root:d}),/unreadable/);assert.equal(withProfileAdmission(()=>7,{name:a.name,home:join(d,'isolated'),root:d}),7);
});
test('foreign occupied port is refused without stopping the listener',async t=>{
 const d=temp(t),s=createServer((q,r)=>{r.writeHead(403);r.end()});const port=await listen(s);t.after(()=>close(s));const p={name:'primary',home:d,port};assert.equal((await lifecycleStatus(p)).server,'CONFLICT');await assert.rejects(startManaged(p),/not confirmed free/);await assert.rejects(stopManaged(p),/No confirmed supervisor/);assert.equal(s.listening,true);
});
test('real supervised local dashboard survives launch, refuses active stop, restarts a crashed child, and stops cleanly',async t=>{
 const d=mkdtempSync(join(tmpdir(),'studio-v1941-live-'));const reservation=createServer();const port=await listen(reservation);await close(reservation);
 const p={name:'primary',home:d,port},id=randomUUID();const code=`import {supervise} from ${JSON.stringify(new URL('../local/lifecycle.mjs',import.meta.url).href)};await supervise(${JSON.stringify(p)},${JSON.stringify(id)});`;
 const proc=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','ignore','pipe'],windowsHide:true});let errors='';proc.stderr.on('data',b=>errors+=b);const exit=new Promise(r=>proc.once('exit',r));
 t.after(async()=>{try{if(proc.exitCode===null&&proc.signalCode===null){rmSync(join(d,'running'),{recursive:true,force:true});try{await stopManaged(p)}catch{proc.kill()}}await Promise.race([exit,delay(5000)])}finally{rmSync(d,{recursive:true,force:true,maxRetries:10,retryDelay:200})}});
 const state=await until(()=>lifecycleStatus(p),s=>s.managed&&s.supervisor==='RUNNING').catch(e=>{throw Error(e.message+' '+errors)});assert.equal(state.server,'MATCH');
 mkdirSync(join(d,'running'));await assert.rejects(stopManaged(p),/Active verification/);rmSync(join(d,'running'),{recursive:true});
 const db=new DatabaseSync(join(d,'dashboard-supervisor.sqlite'),{readOnly:true});const child=db.prepare('SELECT child FROM supervisor').get().child;db.close();assert.ok(Number.isSafeInteger(child)&&child>0);process.kill(child,'SIGKILL');
 const recovered=await until(()=>lifecycleStatus(p),s=>s.managed&&s.supervisor==='RUNNING'&&s.restarts===1);assert.equal(recovered.safeToStop,true);
 const stopped=await stopManaged(p);assert.equal(stopped.server,'STOPPED');assert.equal(stopped.supervisor,'STOPPED');assert.equal(await exit,0);
});
test('account centre uses observed states, estimates, and explicit terminal lifecycle commands',()=>{
 const html=assets().get('/')[1],js=assets().get('/local.js')[1];for(const v of ['opAdmission','Cleanup','Desktop'])assert.ok(html.includes(v));for(const v of ['Google sign-in','Plan headroom','Supervisor heartbeat','doctor-live','local/lifecycle.mjs stop','local/lifecycle.mjs restart'])assert.ok(js.includes(v));
 const win=readFileSync(new URL('../windows/Start-Studio.ps1',import.meta.url),'utf8');assert.match(win,/local\\lifecycle\.mjs/);assert.match(win,/8795='primary'/);assert.match(readFileSync(new URL('../START.cmd',import.meta.url),'utf8'),/local\/lifecycle\.mjs start primary/);
});
