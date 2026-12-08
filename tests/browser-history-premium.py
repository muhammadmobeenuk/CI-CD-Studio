"""Test-only fixture data for the run history workspace. Never used in production."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime,os
base=Path(__file__).resolve().parents[1]
now=datetime.datetime.now(datetime.timezone.utc); iso=lambda seconds:(now+datetime.timedelta(seconds=seconds)).isoformat()
state={'connected':False}; errors=[]; posts=[]
def run(i,name,conclusion,ago,elapsed,attempt=1,status='completed'):
 return {'id':i,'name':name,'display_title':f'{name} #{i} <literal>','head_branch':'expert','head_sha':'a'*40,'status':status,'conclusion':conclusion,'run_attempt':attempt,'run_started_at':iso(-ago-elapsed) if elapsed is not None else None,'updated_at':iso(-ago)}
rows=[run(7,'Backend CI','success',10,120,2),run(6,'Backend CI','failure',600,600),run(5,'Asset checks','success',900,240),run(4,'Backend CI','cancelled',2000,None),run(3,'Asset checks','success',9*86400,480),run(2,'Asset checks',None,500,None,status='queued')]
rows.extend({**run(i,'Asset checks','success',i*60,180), 'head_branch':'feature/test'} for i in range(8,26))
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'workspaces':[]}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected fixture'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':rows,'runners':[],'observedAt':iso(0)}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':2 if '/7/' in path else 1,'observedAt':iso(0)}}
 if path=='/api/infrastructure':return {'ok':True,'data':{'observedAt':iso(0),'host':{'cpuPercent':22,'totalBytes':16*2**30,'freeBytes':8*2**30},'points':[{'at':iso(-20),'cpu':15,'memory':49},{'at':iso(0),'cpu':22,'memory':50}],'vmState':'unavailable','drive':{}}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(base/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'");p.locator('a[data-view=history]').click();assert p.locator('#rhTotal').inner_text()=='—';assert p.locator('#rows tr[data-id]').count()==0
 if os.getenv('RH_OFFLINE'):p.screenshot(path=os.environ['RH_OFFLINE'],full_page=True)
 state['connected']=True;p.locator('#refresh').click();p.wait_for_function("document.getElementById('rhTotal').textContent==='24'");assert p.locator('#rhPassed').inner_text()=='21';assert p.locator('#rhFailed').inner_text()=='1';assert p.locator('#rhRetried').inner_text()=='1';assert p.locator('#rows tr[data-id]').count()==15;assert p.locator('#rhPage').inner_text()=='1 / 2';p.locator('#rhNext').click();assert p.locator('#rows tr[data-id]').count()==9;p.locator('#rhPrev').click();p.locator('#rhAttempt').select_option('retry');assert p.locator('#rows tr[data-id]').count()==1;expand=p.locator('[data-rh-key="7:2"][data-rh-action=expand]');expand.focus();expand.press('Enter');assert expand.get_attribute('aria-expanded')=='true';assert p.locator('.rh-detail').inner_text().count('a'*40)==1;assert p.locator('[data-rh-key="7:2"][data-rh-action=external]').get_attribute('href').endswith('/7/attempts/2');assert p.locator('#rows literal').count()==0;p.locator('#rhReset').click();p.locator('#rhBranch').select_option('feature/test');assert '18 of 24' in p.locator('#visibleCount').inner_text();p.locator('#rhWorkflow').select_option('Backend CI');assert p.locator('#rows tr[data-id]').count()==0;p.locator('#rhReset').click();p.locator('#filter').select_option('failure');assert p.locator('#rows tr[data-id]').count()==1;p.locator('#search').fill('not found');assert p.locator('#rows tr[data-id]').count()==0;p.locator('#rhReset').click();p.locator('#sort').select_option('duration');assert p.locator('#rows tr[data-id]').first.get_attribute('data-id')=='6';p.locator('#rhReset').click();p.locator('[data-rh-key="7:2"][data-rh-action=expand]').click()
 if os.getenv('RH_FIXTURE'):
  p.evaluate("""()=>{const e=document.createElement('div');e.id='fixture-label';e.style='position:fixed;bottom:12px;right:12px;background:#31271a;color:#ffdb9a;padding:8px 14px;border:1px solid #ac863a;border-radius:7px;z-index:10000;font:12px system-ui';e.textContent='TEST FIXTURE — NOT LIVE GITHUB DATA';document.body.append(e)}""");p.screenshot(path=os.environ['RH_FIXTURE'],full_page=True);p.evaluate("document.getElementById('fixture-label').remove()")
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 p.locator('[data-rh-key="7:2"][data-rh-action=inspect]').click();p.wait_for_function("document.getElementById('pageTitle').textContent==='Live pipeline'");p.wait_for_function("selected===7 && selectedAttempt===2");p.locator('a[data-view=history]').click();state['connected']=False;p.locator('#refresh').click();p.wait_for_function("document.getElementById('rhTotal').textContent==='—'");assert p.locator('#rows tr[data-id]').count()==0;assert not errors,errors;assert not posts,posts;print('Run History UX: counts, pagination, branch/workflow/status/retry filtering, expandable evidence, exact attempt navigation, keyboard, responsive widths and stale clearing PASS');b.close()
