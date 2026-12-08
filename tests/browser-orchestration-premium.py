"""Explicit local fixture. Does not contact GitHub, a VM or a real delivery endpoint."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,datetime
base=Path(__file__).resolve().parents[1];errors=[];calls=[]
now=datetime.datetime.now(datetime.timezone.utc).isoformat(); a='a'*64;b='b'*64;c='c'*64
state={'available':True,'controls':False,'generation':5,'current':a,'previous':b,'interrupted':False,'active':False}
releases=[dict(id=k,commit_sha=ch*40,digest=ch*64,bytes=n,imported=now) for k,ch,n in [(a,'1',1073741824),(b,'2',536870912),(c,'3',536870912)]]
jobs=[dict(id='test-1',kind='promote',target=a,status='passed',stage='complete',detail='Fixture staging pointer updated'),dict(id='test-2',kind='import',target='2'*40,status='failed',stage='failed',detail='Fixture checksum mismatch')]
events=[dict(job_id='test-2',stage='checksum',at=now,detail='Fixture checking bytes'),dict(job_id='test-2',stage='failed',at=now,detail='Fixture checksum mismatch'),dict(job_id='test-1',stage='complete',at=now,detail='Fixture staging pointer updated')]
def fixture(path,opts):
 if path.endswith('/session'):return {'ok':True,'data':{'controls':state['controls'],'reviewedReruns':False,'nonce':'fixture','localDelivery':True}}
 if path.endswith('/local-delivery'):
  if opts.get('method')=='POST':calls.append(opts);return {'ok':False,'data':{'error':'Unexpected fixture mutation'}}
  return {'ok':True,'data':{'available':state['available'],'inbox':'D:\\Studio\\local-delivery\\inbox','staging':{'current_id':state['current'],'previous_id':state['previous'],'generation':state['generation']},'releases':releases,'jobs':jobs,'events':events,'active':state['active'],'interrupted':state['interrupted']}}
 return {'ok':False,'data':{'error':'GitHub disconnected in test environment'}}
with sync_playwright() as w:
 browser=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=browser.new_page(viewport={'width':1440,'height':1100});p.set_default_timeout(5000);p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,options)=>{const r=await window.fixture(path,options||{});return {ok:r.ok,json:async()=>r.data};};'+(base/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=orchestration]').click();p.wait_for_function("document.getElementById('releaseCount').textContent==='3'")
 assert p.locator('#orchGraph .ux-node').count()==4;assert p.locator('#orchGraph .ux-edges path').count()==3
 assert p.locator('#orchGraph .ux-node').first.inner_text().endswith('Planned');assert p.locator('#releaseExecute').is_disabled();assert p.locator('#retryExecute').is_disabled()
 node=p.locator('#orchGraph .ux-node').first;node.focus();before=node.evaluate('(el)=>el.style.left');node.press('ArrowRight');assert node.evaluate('(el)=>el.style.left')!=before
 p.locator('#orchGraph [data-ux-tool=lock]').click();before=node.evaluate('(el)=>el.style.left');node.press('ArrowRight');assert node.evaluate('(el)=>el.style.left')==before;p.locator('#orchGraph [data-ux-tool=reset]').click()
 assert p.locator('#orchCurrent').inner_text()=='1'*12;assert p.locator('#orchPrevious').inner_text()=='2'*12;assert p.locator('#orchGeneration').inner_text()=='5';assert p.locator('#orchStorage span').first.evaluate('(e)=>e.style.width')=='50%'
 p.locator('#orchFilter').select_option('previous');assert p.locator('#releaseRows tbody tr').count()==1;assert '2'*12 in p.locator('#releaseRows tbody').inner_text();p.locator('#orchFilter').select_option('all');p.locator('#orchSearch').fill('3'*40);assert p.locator('#releaseRows tbody tr').count()==1;p.locator('#orchSearch').fill('')
 p.locator('#releaseRows details summary').first.click();p.locator('#releaseRefresh').click();p.wait_for_timeout(250);assert p.locator('#releaseRows details').first.evaluate('(el)=>el.open')
 p.locator('#orchJob').select_option('test-2');assert p.locator('#orchEvents .orch-event').count()==2;assert 'checksum mismatch' in p.locator('#orchEvents').inner_text();p.locator('#orchJob').select_option('')
 if os.getenv('ORCH_FIXTURE'):
  p.locator('#releaseRows details summary').first.click();p.evaluate("document.getElementById('pageTitle').textContent='Orchestration · TEST FIXTURE';document.getElementById('banner').textContent='UI TEST FIXTURE — sample local archive and journal records, not live release evidence.'");p.evaluate('document.activeElement.blur();window.scrollTo({top:0,behavior:"instant"})');p.wait_for_timeout(300);p.screenshot(path=os.environ['ORCH_FIXTURE'],full_page=False)
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':950});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),width
 state['controls']=True;p.evaluate('session=null');p.locator('#releaseRefresh').click();p.wait_for_function("document.getElementById('releaseResult').textContent.includes('controls enabled')");p.locator('#releaseKind').select_option('promote');assert p.locator('#orchGraph .ux-node').count()==3;p.locator('#releaseSelect').select_option(c);p.locator('#releaseConfirm').fill('PROMOTE '+c);assert p.locator('#releaseExecute').is_enabled()
 p.locator('#releaseRefresh').click();p.wait_for_timeout(250);assert p.locator('#releaseExecute').is_enabled();state['generation']=6;p.locator('#releaseRefresh').click();p.wait_for_function("document.getElementById('orchGeneration').textContent==='6'");assert p.locator('#releaseConfirm').input_value()=='';assert p.locator('#releaseExecute').is_disabled()
 state['interrupted']=True;p.locator('#releaseRefresh').click();p.wait_for_function("localLedger.interrupted===true");p.locator('#releaseConfirm').fill('PROMOTE '+c);assert p.locator('#releaseExecute').is_disabled();p.locator('#releaseKind').select_option('recover');p.locator('#releaseConfirm').fill('RECOVER LOCAL');assert p.locator('#releaseExecute').is_enabled()
 state['available']=False;p.locator('#releaseRefresh').click();p.wait_for_function("document.getElementById('releaseCount').textContent==='—'");assert p.locator('#releaseExecute').is_disabled();assert p.locator('#orchEvents .orch-event').count()==0;assert p.locator('#orchCurrent').inner_text()=='—';assert p.locator('#releaseRows tbody tr').count()==0
 if os.getenv('ORCH_OFFLINE'):
  p.locator('#releaseKind').select_option('import');p.evaluate("document.getElementById('pageTitle').textContent='Orchestration';document.getElementById('banner').textContent='Disconnected preview · no local ledger observations.'");p.evaluate('document.activeElement.blur();window.scrollTo({top:0,behavior:"instant"})');p.wait_for_timeout(300);p.screenshot(path=os.environ['ORCH_OFFLINE'],full_page=False)
 assert not calls,calls;assert not errors,errors;print('Premium orchestration: graph, archive roles/bytes, filtering, job journal, confirmation fence, interrupted/unavailable ledger, five widths PASS');browser.close()
