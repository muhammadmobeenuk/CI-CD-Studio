"""Isolated fixtures: diagnostics never issue a mutation or persist log contents."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os
root=Path(__file__).resolve().parents[1]
fixture=r'''
const stamp='2026-12-08T02:00:00Z'; const baseRun={id:1,run_attempt:1,head_sha:'a'.repeat(40),name:'CI',event:'push',head_branch:'expert',status:'completed',conclusion:'failure',run_started_at:stamp};
const model={run:{...baseRun},down:false,jobFail:false,log:'error TS2322: <secret>\nENOSPC: disk full',posts:0};
const reply=(data,ok=true)=>({ok,json:async()=>data});
window.fetch=async (path,opts={})=>{if(opts.method==='POST')model.posts++;
if(path==='/api/session')return reply({controls:false,repository:'muhammadmobeenuk/RepX-AI'});
if(path==='/api/overview')return model.down?reply({error:'offline'},false):reply({runs:[{...model.run},{...baseRun,id:7},{...baseRun,id:8,head_branch:'main'}],runners:[],observedAt:stamp});
if(path.endsWith('/jobs'))return model.jobFail?reply({error:'offline'},false):reply({jobs:[{id:2,name:'Build <literal>',status:'completed',conclusion:'failure',steps:[{name:'Compile',status:'completed',conclusion:'failure'}]},{id:3,name:'Lint',status:'completed',conclusion:'success',steps:[]}],attempt:model.run.run_attempt,observedAt:stamp,truncated:true});
if(path.includes('/logs/'))return reply({text:model.log,observedAt:stamp});return reply({error:'fixture unavailable'},false);};
'''
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(5000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>'+fixture+'</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("evidenceState.snapshot().detail==='observed'");p.locator('a[data-view=pipeline]').click();d=p.locator('#diagnostics')
 assert 'Failure observed' in d.inner_text() and 'Compile' in d.inner_text();assert 'partial or invalid job records' in d.inner_text();assert '1 other completed failed runs' in d.inner_text();assert 'Run #7' in d.inner_text() and 'Run #8' not in d.inner_text();assert d.locator('.dx-metrics strong').all_inner_texts()==['1','1','—'];assert d.locator('literal').count()==0
 p.locator('#logJob').select_option('2');p.locator('#loadLog').click();p.wait_for_function("document.getElementById('diagnostics').textContent.includes('Storage or quota signal')");assert 'TypeScript compiler signal' in d.inner_text() and 'pattern match, not proven cause' in d.inner_text();assert '<secret>' not in d.inner_text();assert d.locator('.dx-metrics strong').all_inner_texts()==['1','1','2'];p.locator('#logSearch').fill('not present');assert 'TypeScript compiler signal' in d.inner_text()
 for width in [320,390,768,1024,1440,1920]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(80);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 p.locator('#logJob').select_option('3');assert 'Storage or quota signal' not in d.inner_text();assert d.locator('.dx-metrics strong').all_inner_texts()==['1','1','—'];p.evaluate("model.log='0 tests failed';");p.locator('#loadLog').click();p.wait_for_function("document.getElementById('diagnostics').textContent.includes('No supported error patterns matched')");assert d.locator('.dx-metrics strong').all_inner_texts()==['1','1','0'];p.locator('#clearLog').click();assert d.locator('.dx-metrics strong').all_inner_texts()==['1','1','—']
 p.locator('#logJob').select_option('2');p.evaluate("model.log='ENOSPC';");p.locator('#loadLog').click();p.wait_for_function("document.getElementById('diagnostics').textContent.includes('Storage or quota signal')");p.evaluate('model.run.run_attempt=2; update(true)');assert 'attempt 2' in d.inner_text() and 'Storage or quota signal' not in d.inner_text()
 p.evaluate('model.jobFail=true; update(true)');assert 'Fresh job evidence unavailable' in d.inner_text();p.evaluate('model.jobFail=false; model.down=true; update(true)');assert 'Fresh job evidence unavailable' in d.inner_text();assert p.evaluate('model.posts')==0;assert not errors,errors;print('PASS: bounded diagnostics, related run labels, exact log identity, clear, attempt change, disconnection, literal-safe text, six widths and zero POSTs');b.close()
