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
# Use a deterministic storage stand-in because set_content has no stable web origin.
# Simulate a fresh document with the captured storage value; never claim native browser persistence.
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(5000);errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 import json
 def load(saved):
  storage="const persisted="+json.dumps(saved)+";Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:k=>Object.hasOwn(persisted,k)?persisted[k]:null,setItem:(k,v)=>persisted[k]=String(v),removeItem:k=>delete persisted[k]}});"
  html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>'+storage+fixture+'</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("evidenceState.snapshot().overview==='observed'");p.locator('a[data-view=orchestration]').click();p.wait_for_function("localLedger?.available===true && session?.controls===true")
 load({});p.locator('#releaseKind').select_option('rollback');p.locator('#releaseConfirm').fill('ROLLBACK '+'b'*64);p.locator('#releaseExecute').click();p.wait_for_function('releaseNeedsReview && !releaseBusy');p.locator('#retryConfirm').fill('RERUN 1 '+'c'*40);p.locator('#retryExecute').click();p.wait_for_function('retryNeedsReview && !retrySubmitting');saved=p.evaluate('persisted');assert json.loads(saved['repx.recovery-review.v1:muhammadmobeenuk/RepX-AI'])=={'release':True,'retry':True}
 p.close();p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(5000);p.on('pageerror',lambda e:errors.append(str(e)));load(saved);p.locator('#releaseKind').select_option('rollback');p.locator('#releaseConfirm').fill('ROLLBACK '+'b'*64);p.locator('#retryConfirm').fill('RERUN 1 '+'c'*40);assert p.locator('#releaseExecute').is_disabled();assert p.locator('#retryExecute').is_disabled();assert p.locator('#recoveryReview').is_visible();assert p.locator('#retryReview').is_visible();p.locator('#recoveryReviewed').click();p.locator('#retryReviewed').click();assert p.locator('#releaseConfirm').input_value()=='';assert p.locator('#retryConfirm').input_value()=='';assert json.loads(p.evaluate('persisted')[ 'repx.recovery-review.v1:muhammadmobeenuk/RepX-AI'])=={'release':False,'retry':False};assert p.evaluate('model.posts.length')==0;assert not errors,errors;print('PASS: persisted review flags in simulated storage across fresh document; manual review and confirmation reset; no writes after reload');b.close()
