// Local advisory assurance; no provider, agent, GitHub or execution dispatch.
import {hash,percentile} from './intelligence.mjs';
const hex=(v,n)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const name=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(v);
export function gateIdentity(info){
 if(!hex(info?.sha,40)||!Array.isArray(info.gates)||!info.gates.length||info.gates.length>100||!(info.dependencyKey===null||hex(info.dependencyKey,64)))throw Error('Invalid verification identity');
 const seen=new Set();
 const gates=info.gates.map(g=>{
  if(!name(g.id)||seen.has(g.id)||!Array.isArray(g.needs)||new Set(g.needs).size!==g.needs.length||g.needs.some(n=>!seen.has(n))||!Array.isArray(g.args)||g.args.some(x=>typeof x!=='string'))throw Error('Invalid mandatory gate order');
  seen.add(g.id);return [g.id,g.needs,g.args,!!g.git,!!g.npm,!!g.linux,!!g.remote];
 });
 return hash(JSON.stringify([1,info.project,info.sha,info.dependencyKey,process.version,process.platform,process.arch,gates]));
}
export function evidenceReview(info,run){
 const identity=gateIdentity(info),gates=info.gates.map(g=>g.id);
 const reasons=[];
 if(info.clean!==true)reasons.push('DIRTY_CHECKOUT');
 if(!run||run.project!==info.project||run.sha!==info.sha)reasons.push('REVISION_MISMATCH');
 if(run?.planDigest!==identity)reasons.push('PLAN_IDENTITY_MISMATCH');
 if(run?.route!=='LOCAL'||run?.scope!=='local'||run?.state!=='PASS')reasons.push('FULL_LOCAL_PASS_REQUIRED');
 if(!Array.isArray(run?.stages)||run.stages.length!==gates.length||run.stages.some((s,i)=>s.id!==gates[i]||s.state!=='PASS'||s.code!==0))reasons.push('MANDATORY_GATE_EVIDENCE_INCOMPLETE');
 return {ok:reasons.length===0,identity,required:gates,reasons,scope:'local review only',approval:false,delivery:false};
}
export function routeReview(gates,{local,vm,cloud,busy,remaining,estimate,approved=false}={}){
 if(!Array.isArray(gates)||!gates.length||gates.length>100)throw Error('Invalid gate inventory');
 const known=new Map();
 const rows=gates.map(g=>{
  if(!name(g.id)||known.has(g.id)||!Array.isArray(g.needs)||new Set(g.needs).size!==g.needs.length||g.needs.some(n=>!known.has(n)))throw Error('Invalid dependency order');
  let route='BLOCKED',reason='NO_VERIFIED_ADAPTER';
  const upstream=g.needs.map(n=>known.get(n));
  if(busy!==false){route='HOLD';reason='ACTIVE_OR_UNKNOWN_WORK';}
  else if(upstream.some(x=>x.route==='BLOCKED'||x.route==='HOLD')){route='HOLD';reason='UPSTREAM_UNAVAILABLE';}
  else if(local?.ready===true&&(!g.linux||local.linux===true)){route='LOCAL';reason='LOCAL_FIRST';}
  else if(vm?.ready===true&&vm?.linux===true&&vm.gates?.includes(g.id)){route='VM_REVIEW';reason='EXACT_ADAPTER_REVIEW';}
  else if(g.remote===true&&cloud?.ready===true&&cloud.gates?.includes(g.id)&&approved===true&&Number.isFinite(remaining)&&Number.isFinite(estimate)&&estimate>0&&remaining>=estimate){route='CLOUD_REVIEW';reason='EXPLICIT_BUDGET_REVIEW';}
  const row={id:g.id,needs:g.needs,route,reason,required:true};known.set(g.id,row);return row;
 });
 return {rows,complete:rows.every(x=>!['BLOCKED','HOLD'].includes(x.route)),automaticDispatch:false,cloudAllocation:false,approval:false};
}
export function gateAnalytics(rows){
 const groups=new Map();
 for(const run of rows){
  if(!(name(run.project)||/^Cloud\/[a-f0-9]{8}$/.test(run.project))||!name(run.scope)||!['LOCAL','CLOUD','VM'].includes(run.route)||!Array.isArray(run.stages))continue;
  const seen=new Set();
  for(const s of run.stages){
   if(!name(s.id)||seen.has(s.id))continue;seen.add(s.id);
   const key=JSON.stringify([run.project,run.scope,run.route,s.id]);
   const v=groups.get(key)||{project:run.project,scope:run.scope,route:run.route,gate:s.id,pass:0,fail:0,other:0,durations:[]};
   if(s.state==='PASS'){v.pass++;if(Number.isFinite(s.seconds)&&s.seconds>=0)v.durations.push(s.seconds)}else if(s.state==='FAIL')v.fail++;else v.other++;
   groups.set(key,v);
  }
 }
 return [...groups.values()].map(({durations,...v})=>({...v,samples:durations.length,p50:percentile(durations,.5),p95:percentile(durations,.95)})).sort((a,b)=>(b.p95??-1)-(a.p95??-1)||a.project.localeCompare(b.project)||a.gate.localeCompare(b.gate));
}
