"""Recovery UI fixture: simulated responses only; no real writes or remote requests."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os
root=Path(__file__).resolve().parents[1]
fixture=r'''
const stamp='2026-12-08T02:00:00Z',a='a'.repeat(64),b='b'.repeat(64),sha='c'.repeat(40);
const model={run:{id:1,run_attempt:1,head_sha:sha,name:'CI',event:'push',head_branch:'expert',status:'completed',conclusion:'failure'},down:false,ledgerDown:false,posts:[],mode:'uncertain',generation:7,current:a,previous:b,interrupted:false};
const reply=(data,ok=true,status=200)=>({ok,status,json:async()=>data});
window.fetch=async(path,opts={})=>{
if(opts.method==='POST'){model.posts.push(JSON.parse(opts.body));if(model.mode==='uncertain')throw Error('simulated timeout');return reply({message:'Simulated accepted'});}
if(path==='/api/session')return reply({controls:true,reviewedReruns:true,repository:'muhammadmobeenuk/RepX-AI',nonce:'fixture'});
if(path==='/api/overview')return model.down?reply({error:'offline'},false):reply({runs:[{...model.run}],runners:[],observedAt:stamp});
if(path.endsWith('/jobs'))return reply({jobs:[],attempt:model.run.run_attempt,observedAt:stamp});
if(path==='/api/local-delivery')return model.ledgerDown?reply({available:false}):reply({available:true,active:false,interrupted:model.interrupted,staging:{generation:model.generation,current_id:model.current,previous_id:model.previous},inbox:'fixture',releases:[{id:a,digest:a,commit_sha:sha,bytes:1,imported:stamp},{id:b,digest:b,commit_sha:sha,bytes:1,imported:stamp}],jobs:[{id:'incident',kind:'import',status:'failed',stage:'failed',detail:'checksum <literal>'}],events:[{job_id:'incident',stage:'failed',at:stamp,detail:'checksum mismatch'}]});
return reply({error:'fixture unavailable'},false);};
'''
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(5000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>'+fixture+'</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("evidenceState.snapshot().overview==='observed'");p.locator('a[data-view=orchestration]').click();p.wait_for_function("localLedger?.available===true && session?.controls===true")
 p.locator('#releaseKind').select_option('rollback');assert 'Hypothetical only' in p.locator('#recoveryPreview').inner_text();assert 'generation 8' in p.locator('#recoveryPreview').inner_text();p.locator('#recoveryIncidents summary').click();assert 'checksum mismatch' in p.locator('#recoveryIncidents').inner_text();assert p.locator('#recoveryIncidents literal').count()==0
 p.locator('#releaseConfirm').fill('ROLLBACK '+'b'*64);assert p.locator('#releaseExecute').is_enabled();assert p.evaluate('model.posts.length')==0
 p.evaluate('model.generation=8');p.locator('#releaseRefresh').click();p.wait_for_function("localLedger.staging.generation===8");assert p.locator('#releaseConfirm').input_value()=='';assert p.locator('#releaseExecute').is_disabled()
 p.locator('#releaseConfirm').fill('ROLLBACK '+'b'*64);p.locator('#releaseExecute').click();p.wait_for_function('releaseNeedsReview && !releaseBusy');assert p.locator('#recoveryReview').is_visible();assert p.locator('#releaseConfirm').input_value()=='';p.locator('#releaseConfirm').fill('ROLLBACK '+'b'*64);assert p.locator('#releaseExecute').is_disabled();p.locator('#recoveryReviewed').click();assert p.locator('#releaseConfirm').input_value()=='';assert p.locator('#releaseExecute').is_disabled();assert p.evaluate('model.posts.length')==1
 p.locator('#retryConfirm').fill('RERUN 1 '+'c'*40);assert p.locator('#retryExecute').is_enabled();p.evaluate('model.run.run_attempt=2; update(true)');assert p.locator('#retryConfirm').input_value()=='';assert p.locator('#retryExecute').is_disabled();p.locator('#retryConfirm').fill('RERUN 1 '+'c'*40);assert p.locator('#retryExecute').is_enabled();p.evaluate('model.down=true; update(true)');assert p.locator('#retryConfirm').input_value()=='';assert p.locator('#retryExecute').is_disabled();p.evaluate('model.down=false; update(true)');p.locator('#retryConfirm').fill('RERUN 1 '+'c'*40);p.locator('#retryExecute').click();p.wait_for_function('retryNeedsReview && !retrySubmitting');assert p.locator('#retryReview').is_visible();assert p.locator('#retryExecute').is_disabled();assert p.evaluate('model.posts.length')==2;assert p.evaluate('model.posts[1].attempt')==2
 for width in [320,390,768,1024,1440,1920]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(80);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 p.evaluate('model.ledgerDown=true');p.locator('#releaseRefresh').click();p.wait_for_function('localLedger?.available===false');assert p.locator('#releaseExecute').is_disabled();assert 'Ledger unavailable' in p.locator('#recoveryState').inner_text();assert p.evaluate('model.posts.length')==2;assert not errors,errors;print('PASS: recovery preview, incident evidence, generation/attempt/stale fences, uncertain responses, manual review, six widths; exactly two simulated POSTs, no live writes');b.close()
