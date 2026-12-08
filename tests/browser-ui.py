# Test-only responses. Production application never contains or uses them.
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,datetime
base=Path(__file__).resolve().parents[1]
now=datetime.datetime.now(datetime.timezone.utc).isoformat()
state={'connected':False,'job_fail':False,'bad_overview':False,'overview_calls':0}; errors=[]
r={'id':1,'display_title':'Test fixture only','name':'CI','head_branch':'expert','head_sha':'a'*40,'status':'in_progress','run_attempt':1,'run_started_at':now,'updated_at':now,'pull_requests':[{'number':2}]}
def fixture(path):
 if path.endswith('/infrastructure'):
  if not state['connected']:return {'ok':False,'data':{'error':'unavailable'}}
  return {'ok':True,'data':{'observedAt':now,'host':{'platform':'win32','logicalCpus':12,'cpuPercent':25,'totalBytes':16*2**30,'freeBytes':4*2**30},'vm':{'state':'Running','cpuPercent':30,'assignedBytes':4*2**30,'demandBytes':3*2**30,'processors':4,'uptimeSeconds':90,'diskFileBytes':2**30},'vmState':'observed','drive':{'totalBytes':200*2**30,'freeBytes':100*2**30},'networkState':'unavailable','points':[{'at':now,'cpu':25,'memory':75,'vmCpu':30}]}}
 if path.endswith('/archive'):return {'ok':True,'data':{'attempts':[{'id':1,'attempt':1,'title':'Test fixture only','branch':'expert','sha':'a'*40,'status':'completed','conclusion':'failure','observed':now}] if state['connected'] else [],'events':[],'backgroundState':'connected' if state['connected'] else 'unavailable','historyError':False,'lastBackgroundAt':now if state['connected'] else None}}
 if not state['connected']:return {'ok':False,'data':{'error':'GitHub data unavailable. Check gh auth status, permissions or connectivity.'}}
 if path.endswith('/overview'):
  state['overview_calls']+=1
  if state['bad_overview']:return {'ok':True,'data':{'runs':[r],'runners':[]}}
 if path.endswith('/jobs') and state['job_fail']:return {'ok':False,'data':{'error':'Job fixture unavailable'}}
 v= {'runs':[r],'runners':[],'observedAt':now,'runnersObservedAt':now} if path.endswith('/overview') else {'jobs':[{'id':2,'name':'Build','status':'completed','conclusion':'failure','steps':[{'name':'Type-check','status':'completed','conclusion':'failure','started_at':now,'completed_at':now}]}],'attempt':1,'observedAt':now} if path.endswith('/jobs') else {'controls':False} if path.endswith('/session') else {'text':'<script>alert(1)</script>','observedAt':now} if '/logs/' in path else {k:{'rows':[],'observedAt':now,'limit':50} for k in ['workflows','pulls','deployments','releases','artifacts']}
 return {'ok':True,'data':v}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(4000);p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,options)=>{const r=await window.fixture(path);return {ok:r.ok,json:async()=>r.data};};'+(base/'app.js').read_text()+'</script>')
 p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'");assert p.locator('#running').inner_text()=='—';assert p.locator('#rows tr[data-id]').count()==0
 if os.getenv('OFFLINE_SCREENSHOT'):p.screenshot(path=os.environ['OFFLINE_SCREENSHOT'],full_page=True)
 state['connected']=True;p.locator('#refresh').click();p.wait_for_selector('#rows tr[data-id]');p.locator('a[data-view=pipeline]').click();p.locator('#logJob').select_option('2');p.locator('#loadLog').click();p.wait_for_function("document.getElementById('logOutput').textContent.includes('<script>')");assert p.locator('#logOutput script').count()==0;assert p.locator('#cancelRun').is_disabled();assert 'Type-check' in p.locator('#diagnostics').inner_text();p.locator('#logSearch').fill('not present');assert p.locator('#logOutput').inner_text()=='No matching lines.';p.locator('#logSearch').fill('script');assert '<script>' in p.locator('#logOutput').inner_text()
 for view in ['operations','delivery','archive','overview','history','analytics','runners','pipeline','infrastructure','security']:
  p.locator(f'a[data-view={view}]').click();p.wait_for_timeout(80)
 p.locator('a[data-view=archive]').click();p.wait_for_function("document.getElementById('archiveTotal').textContent==='1'");assert p.locator('#archiveFailed').inner_text()=='1';p.locator('#archiveSearch').fill('missing');assert 'No matching' in p.locator('#archiveRows').inner_text();p.locator('#archiveSearch').fill('');p.locator('a[data-view=delivery]').click();p.locator('#planSha').fill('bad; echo test');p.locator('#planBuild').click();assert 'exact' in p.locator('#planOutput').inner_text();p.locator('#planSha').fill('a'*40);p.locator('#planBuild').click();assert 'a'*40 in p.locator('#planOutput').inner_text();assert p.locator('#gateMap .gateitem').count()==16
 p.locator('a[data-view=infrastructure]').click();p.wait_for_function("document.getElementById('infraCpu').textContent==='25.0%'");assert p.locator('#infraMem').inner_text()=='75.0%';assert p.locator('#infraDisk').inner_text()=='100.0 GiB';assert p.locator('#resourceChart svg').count()==1
 p.locator('a[data-view=security]').click();assert 'Dependency security audit' in p.locator('#securityEvidence').inner_text();assert 'Not observed' in p.locator('#securityEvidence').inner_text();assert 'Type-check' in p.locator('#securityEvidence').inner_text()
 p.locator('a[data-view=pipeline]').click();assert 'Type-check' in p.locator('#timelineRows').inner_text()
 p.keyboard.press('Control+k');p.locator('#paletteSearch').fill('infra');p.locator('#paletteSearch').press('Enter');assert p.locator('#pageTitle').inner_text()=='Infrastructure';assert not p.locator('#commandPalette').is_visible()
 state['connected']=False;p.locator('#infraRefresh').click();p.wait_for_function("document.getElementById('infraVm').textContent==='Unavailable'");assert p.locator('#infraCpu').inner_text()=='—';assert p.locator('#resourceChart svg').count()==0
 state['connected']=True;p.locator('#infraRefresh').click();p.wait_for_function("document.getElementById('infraCpu').textContent==='25.0%'")
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100)
  for view in ['operations','delivery','archive','pipeline','overview','infrastructure','security']:
   if width<=820:p.locator('#menu').click()
   p.locator(f'a[data-view={view}]').click();p.wait_for_timeout(70);assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),(width,view)
 # V13.1: shared refresh, explicit timestamp validation, stale logs and keyboard command navigation.
 p.locator('a[data-view=pipeline]').click();p.evaluate('update(true)');p.locator('#logJob').select_option('2');p.locator('#loadLog').click();p.wait_for_function("document.getElementById('logOutput').textContent.includes('<script>')")
 state['job_fail']=True;p.evaluate('update(true)');assert p.locator('#loadLog').is_disabled();assert 'fresh job evidence unavailable' in p.locator('#logOutput').inner_text();assert 'Fresh job evidence unavailable' in p.locator('#diagnostics').inner_text()
 state['job_fail']=False;p.evaluate('update(true)');p.locator('#logJob').select_option('2');assert p.locator('#loadLog').is_enabled()
 before=state['overview_calls'];p.evaluate('Promise.all([update(true),update(true),update(true)])');assert state['overview_calls']==before+1
 state['bad_overview']=True;p.evaluate('update(true)');assert p.locator('#mode').inner_text()=='DISCONNECTED';assert 'stale' in p.locator('#sync').inner_text();assert p.locator('#loadLog').is_disabled()
 state['bad_overview']=False;p.evaluate('update(true)');assert p.locator('#mode').inner_text()=='LIVE CONNECTION'
 p.keyboard.press('Control+k');p.locator('#paletteSearch').fill('rollback');p.locator('#paletteSearch').press('Enter');assert p.locator('#pageTitle').inner_text()=='Orchestration'
 p.keyboard.press('Control+k');p.locator('#paletteSearch').fill('');buttons=p.locator('#paletteChoices button');second=buttons.nth(1).get_attribute('data-destination');p.locator('#paletteSearch').press('ArrowDown');p.locator('#paletteSearch').press('Enter');assert p.locator('#main').get_attribute('data-view')==second
 assert not errors,errors
 print('All ten views, archive, failure diagnostics, log filtering, delivery command validation, infrastructure, security evidence, command palette, and 5 responsive widths passed')
 b.close()
