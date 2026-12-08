// Read-only recovery interpretation. These are advisory preconditions, not authorization.
export function recoveryRetryIdentity(run,repository){
 if(typeof repository!=='string'||repository!=='muhammadmobeenuk/RepX-AI'||!Number.isSafeInteger(run?.id)||run.id<=0||!Number.isSafeInteger(run.run_attempt)||run.run_attempt<=0||!(/^[a-f0-9]{40}$/.test(run.head_sha||''))||run.head_branch!=='expert'||run.event!=='push'||run.status!=='completed'||!['failure','timed_out','cancelled','startup_failure'].includes(run.conclusion))return null;
 return JSON.stringify([repository,run.id,run.run_attempt,run.head_sha,run.conclusion]);
}
export function recoveryLocalAssessment({ledger,kind,target,controls=false}={}){
 const validId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const st=ledger?.staging,validPointer=x=>x===null||validId(x);
 const known=ledger?.available===true&&Number.isSafeInteger(st?.generation)&&st.generation>=0&&validPointer(st.current_id)&&validPointer(st.previous_id)&&typeof ledger.active==='boolean'&&typeof ledger.interrupted==='boolean'&&Array.isArray(ledger.releases)&&Array.isArray(ledger.jobs)&&Array.isArray(ledger.events);
 const checks=[],add=(label,ok,detail)=>checks.push({label,state:ok===null?'unknown':ok?'pass':'blocked',detail});
 add('Local ledger',known,'Current snapshot and staging generation required.');
 add('Control session',controls===true,'Read-only mode cannot request local operations.');
 if(!known)return {state:'unavailable',checks,preview:null,incidents:[]};
 add('No active operation',!ledger.active,'Wait for an observed terminal outcome.');
 add('Interruption gate',kind==='recover'?ledger.interrupted:!ledger.interrupted,kind==='recover'?'Confirm old server has stopped outside Studio before marking interruption.':'An interrupted operation must be reviewed first.');
 const matches=ledger.releases.filter(r=>r?.id===target);
 const archive=matches.length===1&&validId(target)&&validId(matches[0].digest)&&/^[a-f0-9]{40}$/.test(matches[0].commit_sha||'');
 const targetOK=kind==='import'?/^[a-f0-9]{40}$/.test(target||''):kind==='recover'?true:['promote','rollback'].includes(kind)&&archive&&target!==st.current_id&&(kind!=='rollback'||target===st.previous_id);
 add('Exact target',targetOK,'Import requires an exact commit; pointer changes require a unique listed archive and the recorded target.');
 add('Independent verification',null,kind==='recover'?'Studio cannot establish that another process has stopped.':kind==='import'?'Manifest, checksum and provenance are not established by this preview.':'Stored bytes must be rehashed by the server before a pointer changes.');
 const preview=['promote','rollback'].includes(kind)&&targetOK&&!ledger.active&&!ledger.interrupted?{current:target,previous:st.current_id,generation:st.generation+1}:null;
 const incidents=ledger.jobs.filter(j=>j&&(['failed','interrupted'].includes(j.status)||(ledger.interrupted&&j.status==='running'))).map(j=>({id:String(j.id||''),kind:String(j.kind||'Unknown'),status:j.status==='running'?'interruption observed':j.status,detail:String(j.detail||''),events:ledger.events.filter(e=>e?.job_id===j.id).slice(-10)}));
 return {state:checks.some(c=>c.state==='blocked')?'blocked':'review',checks,preview,incidents};
}
export function recoveryRetryAssessment({run,repository,controls,reviewedReruns,stale,observedAt}={}){
 const identity=recoveryRetryIdentity(run,repository);const fresh=!stale&&Number.isFinite(Date.parse(observedAt));
 return {identity,ready:!!identity&&fresh&&controls===true&&reviewedReruns===true,reason:!identity?'No eligible observed exact attempt.':!fresh?'Refresh current run evidence.':!controls||!reviewedReruns?'Reviewed retry mode is disabled.':'Candidate only: server must check exact workflow blob, idle reviewed runner, current attempt and action claim.'};
}
export function recoveryReconcile(request,ledger){
 if(!request)return 'No request submitted in this browser session.';
 if(ledger?.available!==true)return 'Current ledger unavailable; request outcome not established.';
 if(request.kind==='recover')return ledger.interrupted===false&&ledger.active===false?'Recovery acknowledged and no interruption currently reported; verify files and old process independently.':'Recovery acknowledged; interruption or active operation remains reported.';
 const matches=Array.isArray(ledger.jobs)?ledger.jobs.filter(j=>j?.id===request.id):[];
 if(matches.length!==1)return 'Accepted operation is not uniquely present in the returned job sample; outcome not established.';
 const j=matches[0];if(j.kind!==request.kind||j.target!==request.target)return 'Returned operation identity conflicts with accepted request; inspect the ledger.';
 if(j.status!=='passed')return `Recorded operation status: ${String(j.status||'unknown')}. Do not infer completion.`;
 if(request.kind==='import')return 'Exact operation reports passed; independently inspect imported archive and provenance.';
 const st=ledger.staging;if(st?.generation===request.generation+1&&st.current_id===request.target&&st.previous_id===request.previous)return 'Recorded pass and expected current staging pointers agree; this is not service health or deployment evidence.';
 return 'Recorded pass, but current staging pointers differ from the request preview. Inspect subsequent operations; do not infer current staging consistency.';
}
