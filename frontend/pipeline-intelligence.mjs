// Topological analysis of supported local verification checks, not GitHub job scheduling.
const piChecks = ['gates','routing','runner','archive'];
export function analyzePipeline(nodes){
 const invalid=reason=>({valid:false,reason,layers:[],chains:[],depth:null,links:null,impact:[]});
 if(!Array.isArray(nodes)||!nodes.length||nodes.length>piChecks.length)return invalid('Select one to four supported checks.');
 if(nodes.some(n=>!n||!piChecks.includes(n.key)||!Array.isArray(n.after)||n.after.length>3||new Set(n.after).size!==n.after.length||n.after.some(k=>!piChecks.includes(k)||k===n.key)))return invalid('Invalid stage or prerequisite.');
 const keys=nodes.map(n=>n.key),set=new Set(keys);
 if(set.size!==keys.length||nodes.some(n=>n.after.some(k=>!set.has(k))))return invalid('Duplicate stage or missing prerequisite.');
 const layers=[],done=new Set();
 while(done.size<keys.length){const layer=nodes.filter(n=>!done.has(n.key)&&n.after.every(k=>done.has(k))).map(n=>n.key);if(!layer.length)return invalid('Dependency cycle detected. Remove a cyclic prerequisite.');layers.push(layer);layer.forEach(k=>done.add(k));}
 const paths=new Map();for(const key of layers.flat()){const deps=nodes.find(n=>n.key===key).after;const candidates=deps.length?deps.flatMap(k=>paths.get(k).map(p=>[...p,key])):[[key]];const max=Math.max(...candidates.map(p=>p.length));paths.set(key,candidates.filter(p=>p.length===max));}
 const chains=[...paths.values()].flat().filter(p=>p.length===layers.length);
 const impact=keys.map(key=>{const upstream=new Set(),downstream=new Set();function visit(k,seen,next){for(const n of next(k)){if(!seen.has(n)){seen.add(n);visit(n,seen,next);}}}visit(key,upstream,k=>nodes.find(n=>n.key===k).after);visit(key,downstream,k=>nodes.filter(n=>n.after.includes(k)).map(n=>n.key));return {key,upstream:keys.filter(k=>upstream.has(k)),downstream:keys.filter(k=>downstream.has(k))};});
 return {valid:true,reason:null,layers,chains,depth:layers.length,links:nodes.reduce((s,n)=>s+n.after.length,0),impact};
}
export function comparePipelineEvidence(nodes,execution){
 const plan=analyzePipeline(nodes);if(!plan.valid||!execution)return null;
 const keys=['revision',...nodes.map(n=>n.key),'fence'];const raw=Array.isArray(execution.report?.rows)?execution.report.rows:[];const rows=new Map();let unexpected=0;
 for(const row of raw){if(!row||!keys.includes(row.key)){unexpected++;continue;}if(!rows.has(row.key))rows.set(row.key,[]);rows.get(row.key).push(row);}
 const accepted=new Set(['passed','failed','blocked','unavailable']);const stages=keys.map(key=>{const entries=rows.get(key)||[];const state=entries.length===0?'not observed':entries.length!==1||!accepted.has(entries[0].state)?'ambiguous':entries[0].state;return {key,state};});
 const stateOf=k=>stages.find(s=>s.key===k).state;const checks=nodes.map(n=>({key:n.key,state:stateOf(n.key),unmet:n.after.filter(k=>stateOf(k)!=='passed'),upstreamNotPassed:plan.impact.find(x=>x.key===n.key).upstream.filter(k=>stateOf(k)!=='passed')}));
 const target=execution.target,report=execution.report;const hasIdentity=Number.isSafeInteger(target?.id)&&target.id>0&&Number.isSafeInteger(target.attempt)&&target.attempt>0&&typeof target.sha==='string'&&/^[a-f0-9]{40}$/.test(target.sha)&&Number.isSafeInteger(report?.id)&&Number.isSafeInteger(report?.attempt)&&typeof report?.sha==='string';
 const identity=hasIdentity?(target.id===report.id&&target.attempt===report.attempt&&target.sha===report.sha?'matched':'mismatch'):'not verified';
 const inconsistencies=checks.filter(c=>c.state==='passed'&&(c.upstreamNotPassed.length||stateOf('revision')!=='passed')).map(c=>c.key);
 const counts=Object.fromEntries([...accepted,'not observed','ambiguous'].map(s=>[s,stages.filter(x=>x.state===s).length]));
 const complete=identity==='matched'&&!unexpected&&!inconsistencies.length&&counts.passed===keys.length&&report?.state==='checks_passed'&&execution.state==='checks_passed';
 return {stages,checks,counts,expected:keys.length,unexpected,identity,inconsistencies,complete};
}
export function pipelineReadiness({nodes,run,stale,observedAt,archiveId,archives=[],busy=false,loading=false}={}){
 const reasons=[];const plan=analyzePipeline(nodes);if(!plan.valid)reasons.push('Select a valid saved definition.');if(stale||!Number.isFinite(Date.parse(observedAt)))reasons.push('Refresh workflow observations.');
 const target=Number.isSafeInteger(run?.id)&&run.id>0&&Number.isSafeInteger(run.run_attempt)&&run.run_attempt>0&&typeof run.head_sha==='string'&&/^[a-f0-9]{40}$/.test(run.head_sha);
 if(!target)reasons.push('Select an exact observed run and attempt.');
 if(plan.valid&&nodes.some(n=>n.key==='archive')&&(!target||typeof archiveId!=='string'||!/^[a-f0-9]{64}$/.test(archiveId)||!Array.isArray(archives)||!archives.some(a=>a?.id===archiveId&&a.commit_sha===run.head_sha)))reasons.push('Select an imported archive matching the commit.');
 if(busy||loading)reasons.push('Wait for the current local request to finish.');
 return {ready:reasons.length===0,reasons};
}
