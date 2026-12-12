// Compare only earlier successful executions in the same checkout and test scope.
export function comparator(db){
 const prior=db.prepare(`SELECT m.elapsed,m.mean,m.ram FROM jobs now
 JOIN jobs past ON past.root=now.root AND past.sha=now.sha AND past.base=now.base
 AND past.mode=now.mode AND past.workers=now.workers
 JOIN measurements m ON m.job=past.id
 WHERE now.id=? AND now.state='passed' AND past.state='passed' AND past.id<>now.id
 AND past.finished<=now.started AND m.elapsed>=500
 ORDER BY past.finished DESC,past.id DESC LIMIT 3`);
 return (id,host)=>{
  const rows=prior.all(id);
  if(rows.length!==3)return {samples:rows.length};
  const median=key=>rows.map(v=>v[key]).sort((a,b)=>a-b)[1];
  const ms=median('elapsed');
  const round=x=>Math.round(x*10)/10;
  return {samples:3,medianMs:ms,timePct:round(100*(host.elapsed-ms)/ms),
   cpuPoints:round(host.mean-median('mean')),ramPoints:round(host.ram-median('ram'))};
 };
}
