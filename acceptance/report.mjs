const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function html(report){
 const t=report.stages.find(stage=>stage.name==='tests')?.counts;
 const labels={inventory:'Release inventory',frontend:'Frontend source parity',tests:'Automated tests',browser:'Desktop and mobile layout'};
 const status=report.status==='passed'?'passed':report.status==='failed'?'failed':'incomplete';
 const message=status==='passed'?'Local checks completed. Verify the live workload separately.':'Keep the current installation until all checks pass. Review the stage results below.';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Studio verification</title><style>
*{box-sizing:border-box}body{margin:0;background:#0b1320;color:#edf4ff;font:16px/1.5 system-ui,sans-serif}
main{max-width:780px;margin:5vh auto;padding:24px}header,section{border:1px solid #304459;border-radius:16px;padding:22px;background:#122134;margin:18px 0}
p,small{color:#becde0}small{letter-spacing:.06em}h1{letter-spacing:-.04em;line-height:1.2;margin:12px 0}
.passed{color:#64e0b7}.failed{color:#ffa8ae}.incomplete,.blocked{color:#ffcf85}
.row{display:flex;gap:8px;flex-wrap:wrap;padding:14px 0;justify-content:space-between;border-bottom:1px solid #304459}
.row:last-child{border-bottom:0}.row strong{margin-left:auto}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}b{display:block;font-size:26px}
code{overflow-wrap:anywhere}footer{font-size:14px;color:#becde0}
</style></head><body><main>
<small>STUDIO V${escape(report.version)} · LOCAL VERIFICATION</small>
<header><h1>Workstation checks <span class="${status}">${status}</span></h1><p>${message}</p>
${t?'<div class="stats"><div><b>'+t.pass+'</b>Passed</div><div><b>'+t.fail+'</b>Failed</div><div><b>'+t.skipped+'</b>Skipped</div></div>':''}</header>
<section>${report.stages.map(s=>'<div class="row"><span>'+escape(labels[s.name])+'</span><strong class="'+escape(s.status)+'">'+escape(s.status)+'</strong><span>'+(s.durationMs==null?'':(s.durationMs/1000).toFixed(1)+' s')+'</span></div>').join('')}</section>
<p>${escape(report.platform)} · ${escape(report.arch)} · Node ${escape(report.node)} · ${escape(report.started)}</p>
<footer>These checks use test fixtures. They do not certify a live Colab run or measure laptop savings. Share summary.json for review and keep raw logs private.</footer>
</main></body></html>`;
}
