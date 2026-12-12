export function assess(report,identity){
 const bad=reason=>({status:'invalid',reason});
 if(!report||report.schema!==1||!identity?.version||report.version!==identity.version||
   !/^[a-f0-9]{64}$/.test(identity.digest)||report.manifest!==identity.digest)
   return bad('The version or manifest differs. Verify this installation again.');
 const stages=['inventory','frontend','tests','browser'];
 if(!Array.isArray(report.stages)||report.stages.length!==4||
   !stages.every((name,i)=>report.stages[i]?.name===name))return bad('Missing or reordered checks.');
 const end=Date.parse(report.finished),start=Date.parse(report.started);
 if(!Number.isFinite(end)||!Number.isFinite(start)||end<start||end>Date.now()+60000)
   return bad('Check the report timestamps.');
 let status='passed';
 for(const s of report.stages){
  if(!['blocked','passed','failed','incomplete'].includes(s.status))return bad('Unknown stage outcome.');
  if(s.status==='failed')status='failed';
  if(s.status==='passed'&&(s.exit!==0||!Number.isSafeInteger(s.durationMs)||s.durationMs<0||s.reason))
    return bad('A stage marked passed has inconsistent evidence.');
  if(s.status!=='passed'&&status!=='failed')status='incomplete';
 }
 const t=report.stages[2].counts;
 if(t){
  const names=['tests','pass','fail','cancelled','skipped','todo'];
  if(!names.every(k=>Number.isSafeInteger(t[k])&&t[k]>=0&&t[k]<1000000)||
    !t.tests||t.tests!==names.slice(1).reduce((n,k)=>n+t[k],0))
    return bad('Test counts do not reconcile.');
 }
 if(report.stages[2].status==='passed'&&(!t||t.tests!==t.pass||t.tests!==identity.expectedTests))return bad('Missing or incomplete test results.');
 if(report.status!==status)return bad('Overall status disagrees with the checks.');
 if(status==='passed'&&report.platform!=='win32')return bad('Windows confirmation required.');
 return {status,stages:report.stages.map(s=>s.status),finished:end,
   reason:t?t.pass+' / '+t.tests+' tests passed · '+t.skipped+' skipped · '+t.fail+' failed':'No test totals recorded'};
}
