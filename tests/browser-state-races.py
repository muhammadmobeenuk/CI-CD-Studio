"""Deterministic, browser-level race regression using isolated response fixtures."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os
root=Path(__file__).resolve().parents[1]
fixture=r'''
const stamp='2026-12-08T02:00:00Z';
const model={run:{id:1,run_attempt:1,head_sha:'a'.repeat(40),name:'CI',head_branch:'expert',status:'in_progress',run_started_at:stamp},job:2,down:false,holdJobs:false,holdLog:false};
const pendingJobs=[],pendingLogs=[];const response=(data,ok=true)=>({ok,json:async()=>data});
const jobData=(job=model.job,attempt=model.run.run_attempt)=>({jobs:[{id:job,name:'Job '+job,status:'completed',conclusion:'failure',steps:[{name:'Step '+job,status:'completed',conclusion:'failure'}]}],attempt,observedAt:stamp});
window.fetch=async path=>{
 if(path==='/api/session')return response({controls:false,repository:'muhammadmobeenuk/RepX-AI'});
 if(path==='/api/overview')return model.down?response({error:'offline'},false):response({runs:[{...model.run}],runners:[],observedAt:stamp,runnersObservedAt:stamp});
 if(path.endsWith('/jobs')){const payload=jobData();if(model.holdJobs)return new Promise(resolve=>pendingJobs.push(()=>resolve(response(payload))));return response(payload);}
 if(path.includes('/logs/')){const payload={text:'log job '+path.split('/').at(-1),observedAt:stamp};if(model.holdLog)return new Promise(resolve=>pendingLogs.push(()=>resolve(response(payload))));return response(payload);}
 return response({error:'fixture unavailable'},false);
};
'''
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(5000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>'+fixture+'</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("evidenceState.snapshot().detail==='observed'");p.locator('a[data-view=pipeline]').click()
 # Log from a removed job cannot overwrite newer job evidence.
 p.locator('#logJob').select_option('2');p.evaluate('model.holdLog=true');p.locator('#loadLog').click();p.wait_for_function('pendingLogs.length===1')
 p.evaluate('model.job=3; update(true)');assert 'job no longer observed' in p.locator('#logOutput').inner_text();p.evaluate('pendingLogs.shift()(); model.holdLog=false');p.wait_for_timeout(50);assert 'log job 2' not in p.locator('#logOutput').inner_text()
 # Stale detail response after changed HEAD for the same run/attempt must not replace current jobs.
 p.evaluate('model.holdJobs=true; void selectRun(1)');p.wait_for_function('pendingJobs.length===1');p.evaluate("model.holdJobs=false; model.run.head_sha='b'.repeat(40); model.job=4; update(true)");assert p.locator('#logJob option[value="4"]').count()==1;p.evaluate('pendingJobs.shift()()');p.wait_for_timeout(50);assert p.locator('#logJob option[value="3"]').count()==0
 # On reconnect, old job evidence must remain unusable until a new job response completes.
 p.locator('#logJob').select_option('4');p.evaluate('model.down=true; update(true)');assert p.locator('#loadLog').is_disabled();p.evaluate('model.down=false; model.holdJobs=true; void update(true)');p.wait_for_function('pendingJobs.length===1');assert p.locator('#loadLog').is_disabled();assert 'Fresh job evidence unavailable' in p.locator('#diagnostics').inner_text();p.evaluate('model.holdJobs=false; pendingJobs.shift()()');p.wait_for_function("evidenceState.snapshot().detail==='observed'");p.locator('#logJob').select_option('4');assert p.locator('#loadLog').is_enabled()
 assert not errors,errors;print('PASS: removed-job log race, exact SHA change, reconnection stale-evidence fence');b.close()
