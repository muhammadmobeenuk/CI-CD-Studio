import {archive,prepare,cacheReview} from '../centre/artifacts.mjs';
import {home} from '../autopilot/account.mjs';
import {batch,register,proposal,run,order,ensure,project,inspect} from '../centre/projects.mjs';
import {store,integrity,atomic,record} from '../centre/store.mjs';
import {capture,handoff,backup,restoreDrill,authenticate,review} from '../centre/control.mjs';
import {ownerAlive} from '../autopilot/state-io.mjs';
import {verifyRelease} from './verify-release.mjs';
const [cmd,id,a,...args]=process.argv.slice(2);
const controller=new AbortController();
for(const s of ['SIGTERM','SIGINT'])process.once(s,()=>controller.abort());
try{
 await verifyRelease();
 let result;
 switch(cmd){
 case 'agent-review':{ensure(id&&a&&!args.length,'Use agent-review PROJECT SHA');const {agentReview}=await import('../centre/agent-verification.mjs');result=agentReview(home,id,a);if(!result.ok)process.exitCode=1;break;}
 case 'agent-verify':{ensure(id&&a&&args.length===2&&args[1]==='--trust-local'&&/^[a-f0-9]{64}$/.test(args[0]),'Use agent-verify PROJECT SHA RECEIPT --trust-local');const {verifyIdle}=await import('../centre/agent-verification.mjs');result=await verifyIdle(home,id,a,args[0],{signal:controller.signal});if(result.state!=='VERIFIED_LOCAL')process.exitCode=1;break;}
 case 'batch':{
 ensure(a==='--trust-local','Review every checkout before running the batch');
 const {readState}=await import('../autopilot/state-io.mjs');
 result=await batch(home,readState(id),controller.signal);if(!result.complete)process.exitCode=1;break;
 }
 case 'settlement':{
 const {reconcile}=await import('../centre/settlement.mjs');
 ensure(!id||id==='--confirm'&&/^[a-f0-9]{64}$/.test(a),'Use settlement or settlement --confirm TOKEN');
 result=reconcile(home,a);break;
 }
 case 'draft':result=prepare(home,id,a);break;
 case 'evidence':{const {evidenceReview}=await import('../centre/assurance.mjs');const info=inspect(project(home,id));const last=store(home,db=>JSON.parse(db.prepare("SELECT body FROM audit WHERE kind='RUN' AND json_extract(body,'$.project')=? ORDER BY seq DESC LIMIT 1").get(id)?.body||'null'),true);result=evidenceReview(info,last);if(!result.ok)process.exitCode=1;break;}
 case 'route':result=proposal(home,id).routing;break;
 case 'cache':ensure(!a||a==='--prune'&&args[0],'Use cache ID or cache ID --prune DIGEST');result=cacheReview(home,id,args[0]);break;
 case 'archive':ensure(args.includes('--reviewed-source'),'Review all source content for secrets first');result=archive(home,id,a);break;
 case 'register':result=register(home,id,a,args);break;
 case 'plan':result=proposal(home,id);break;
 case 'run':
 ensure(args.includes('--trust-local'),'Review repository scripts and specify --trust-local');
 result=await run(home,id,a,{focused:args.includes('--focused'),signal:controller.signal});
 if(result.state!=='PASS')process.exitCode=1;break;
 case 'queue':result=store(home,db=>order(db.prepare('SELECT id,deps FROM projects').all(),Object.fromEntries(db.prepare("SELECT json_extract(body,'$.project') project,max(at) at FROM audit WHERE kind='RUN' GROUP BY project").all().map(x=>[x.project,x.at]))),true);break;
 case 'handoff':result=handoff(home,id,a,args[0]);break;
 case 'review':result=capture(home);break;
 case 'recovery-plan':{const {recoveryPlan}=await import('../centre/recovery-plan.mjs');ensure(!id||(id==='--confirm'&&/^[a-f0-9]{64}$/.test(a)&&!args.length),'Use recovery-plan or recovery-plan --confirm TOKEN');result=recoveryPlan(home,h=>review(h,{includeIdentity:true}),a);break;}
 case 'audit':result=store(home,integrity,true);break;
 case 'backup':result=backup(home);break;
 case 'restore-drill':result=restoreDrill(id,a,args[0]);break;
 case 'signature':result=authenticate('RELEASE-MANIFEST.json',id,a);break;
 case 'retire':
 ensure(a==='--confirmed-no-descendants','Confirm worker tree has stopped first');
 result=store(home,db=>atomic(db,()=>{
 const lease=db.prepare('SELECT * FROM leases WHERE run=?').get(id);
 ensure(lease&&ownerAlive(lease.pid)===false,'Unknown or live owner');
 record(db,'INTERRUPTED',{id});db.prepare('DELETE FROM leases WHERE run=?').run(id);
 return {state:'INTERRUPTED',replay:false};
 }));break;
 default:throw Error('Choose register, plan, run, queue, handoff, review, retire, audit, backup, restore-drill or signature');
 }
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error('Blocked:',e.code||e.message.split('\n')[0].slice(0,140));process.exitCode=1}
