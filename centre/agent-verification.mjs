// Explicitly authorized local-only processing of an observed IDE idle receipt.
// The existing Stop hook only records observations. No automatic remote dispatch or repair.
import {store,atomic,record,integrity} from './store.mjs';
import {project,inspect,ensure,run} from './projects.mjs';
import {hash} from './intelligence.mjs';
import {evidenceReview,gateIdentity} from './assurance.mjs';
import {profileBusy} from '../autopilot/admission.mjs';
const fullSha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
export function selectIdle(rows,{workspace,sha,now=Date.now(),maxAge=3600000}){
 ensure(fullSha(sha)&&/^[a-f0-9]{16}$/.test(workspace),'Invalid idle scope');
 const latest=rows.find(r=>r.body?.workspace===workspace);
 if(!latest)return {ok:false,reason:'NO_IDLE_RECEIPT'};
 if(latest.body.sha!==sha)return {ok:false,reason:'REVISION_CHANGED'};
 if(!Number.isSafeInteger(latest.at)||latest.at>now||now-latest.at>maxAge)return {ok:false,reason:'STALE_IDLE_RECEIPT'};
 if(!/^[a-f0-9]{64}$/.test(latest.digest)||!/^[a-f0-9]{16}$/.test(latest.body.conversation||''))return {ok:false,reason:'INVALID_IDLE_RECEIPT'};
 return {ok:true,receipt:latest.digest,at:latest.at};
}
function review(home,id,sha,db){
 const p=db.prepare('SELECT * FROM projects WHERE id=?').get(id);ensure(p,'Unknown project');
 const info=inspect(p);ensure(info.clean&&info.sha===sha,'Select the exact clean revision');
 const rows=db.prepare("SELECT at,digest,body FROM audit WHERE kind='IDE_IDLE' ORDER BY seq DESC LIMIT 500").all().map(r=>({...r,body:JSON.parse(r.body)}));
 const selected=selectIdle(rows,{workspace:hash(p.root).slice(0,16),sha});
 if(!selected.ok)return selected;
 const planDigest=gateIdentity(info);
 const consumed=db.prepare("SELECT body FROM audit WHERE kind='IDE_VERIFY_CLAIM' AND (json_extract(body,'$.receipt')=? OR (json_extract(body,'$.project')=? AND json_extract(body,'$.sha')=? AND json_extract(body,'$.planDigest')=?))").get(selected.receipt,id,sha,planDigest);
 if(consumed)return {ok:false,reason:'ALREADY_CLAIMED',receipt:selected.receipt};
 return {...selected,project:id,sha,planDigest,dispatch:'LOCAL_ONLY',cloudAllocation:false,delivery:false};
}
export function agentReview(home,id,sha){return store(home,db=>{integrity(db);return review(home,id,sha,db)},true)||{ok:false,reason:'NO_STORE'};}
export async function verifyIdle(home,id,sha,receipt,{signal=new AbortController().signal}={}){
 ensure(!signal.aborted,'Cancelled before claim');
 ensure(!profileBusy(home),'Active or unresolved verification');
 const claim=store(home,db=>atomic(db,()=>{
  integrity(db);const plan=review(home,id,sha,db);
  ensure(plan.ok&&plan.receipt===receipt,'Idle receipt changed or already claimed');
  record(db,'IDE_VERIFY_CLAIM',{receipt,project:id,sha,planDigest:plan.planDigest});return plan;
 }));
 // Claim survives crashes; no implicit retry of a consumed event. run() performs actual profile admission.
 let result;
 try{
  const row=await run(home,id,sha,{signal});
  const current=inspect(project(home,id));
  const exact=evidenceReview(current,row).ok&&row.planDigest===claim.planDigest;
  result={receipt,project:id,sha,run:row.id,state:exact?'VERIFIED_LOCAL':row.state==='PASS'?'REVIEW_REQUIRED':row.state,delivery:false,cloudAllocation:false,repairDispatch:false};
 }catch(e){result={receipt,project:id,sha,state:'REVIEW_REQUIRED',delivery:false,cloudAllocation:false,repairDispatch:false};}
 store(home,db=>atomic(db,()=>record(db,'IDE_VERIFY_RESULT',result)));
 return result;
}
