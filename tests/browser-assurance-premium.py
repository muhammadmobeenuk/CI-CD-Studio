"""Local synthetic evidence only. No remote operations or actual CI approval."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os, datetime, json
base=Path(__file__).resolve().parents[1]; errors=[]; calls=[]
now=datetime.datetime.now(datetime.timezone.utc).isoformat(); sha='a'*40
state={'connected':False,'attempt':1,'sha':sha,'mismatch':False}
run={'id':815,'name':'Backend CI','display_title':'Test fixture only','head_branch':'expert','status':'completed','conclusion':'success','run_started_at':now,'updated_at':now,'pull_requests':[]}
def fixture(path,options):
 if path.endswith('/local-delivery'):return {'ok':True,'data':{'available':True,'releases':[]}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected test fixture'}}
 if path.endswith('/overview'):return {'ok':True,'data':{'runs':[{**run,'run_attempt':state['attempt'],'head_sha':state['sha']}],'runners':[],'observedAt':now}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':state['attempt'],'observedAt':now}}
 if path.endswith('/evidence'):
  b=json.loads(options['body']);calls.append(b);rows=[('revision','passed','Exact fixture revision confirmed'),('routing','passed','Reviewed routing fixture'),('gates','failed','<script>Fixture missing bundle budget</script>'),('fence','passed','Fixture final consistency confirmed')]
  return {'ok':True,'data':{'id':b['id'],'attempt':b['attempt']+(1 if state['mismatch'] else 0),'sha':b['sha'],'state':'failed','rows':[dict(key=k,state=s,detail=d,observedAt=now) for k,s,d in rows]}}
 return {'ok':False,'data':{'error':'Unavailable'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1100});p.set_default_timeout(5000);p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,options)=>{const r=await window.fixture(path,options||{});return {ok:r.ok,json:async()=>r.data};};'+(base/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=assurance]').click();p.wait_for_function("document.querySelectorAll('#alGraph .ux-node').length===5");assert p.locator('#alReportTab').is_disabled();assert p.locator('#alPassed').inner_text()=='—';assert p.locator('#evidenceExecute').is_disabled()
 if os.getenv('AL_OFFLINE'):
  p.screenshot(path=os.environ['AL_OFFLINE'],full_page=False)
 node=p.locator('#alGraph .ux-node').first;node.focus();before=node.evaluate('(e)=>e.style.left');node.press('ArrowRight');assert node.evaluate('(e)=>e.style.left')!=before;p.locator('#alGraph [data-ux-tool=lock]').click();before=node.evaluate('(e)=>e.style.left');node.press('ArrowRight');assert node.evaluate('(e)=>e.style.left')==before;p.locator('#alGraph [data-ux-tool=reset]').click()
 state['connected']=True;p.locator('#evidenceRefresh').click();p.wait_for_function("document.getElementById('evidenceRun').options.length===2");p.locator('#evidenceRun').select_option('815:1');p.locator('[data-up=routing]').click();assert p.locator('#alSha').inner_text()==sha;assert p.locator('#alGraph .ux-node').nth(1).inner_text().startswith('Workflow routing');p.locator('#evidenceExecute').click();p.wait_for_function("document.getElementById('alReportTab').getAttribute('aria-pressed')==='true'")
 assert p.locator('#alPassed').inner_text()=='3';assert p.locator('#alFailed').inner_text()=='1';assert p.locator('#alUnseen').inner_text()=='1';assert p.locator('#alRatio').inner_text()=='3/5';assert 'Not observed' in p.locator('#alGraph .ux-node[data-key=runner]').inner_text();assert p.locator('#evidenceRows script').count()==0;assert p.locator('#alMatches').inner_text()=='4 of 4 returned checks'
 p.locator('#alFilter').select_option('failed');assert p.locator('#evidenceRows tr').count()==1;assert 'bundle budget' in p.locator('#evidenceRows').inner_text();p.locator('#alSearch').fill('nothing');assert 'No matching' in p.locator('#evidenceRows').inner_text();p.locator('#alSearch').fill('');p.locator('#alFilter').select_option('all');p.locator('#alPlanTab').click();assert 'Planned' in p.locator('#alGraph .ux-node').first.inner_text();p.locator('#alReportTab').click();assert 'Passed' in p.locator('#alGraph .ux-node').first.inner_text()
 if os.getenv('AL_FIXTURE'):
  p.evaluate("document.getElementById('pageTitle').textContent='Assurance Lab · TEST FIXTURE';document.getElementById('banner').hidden=false;document.getElementById('banner').textContent='UI TEST FIXTURE — sample inspection results, not live release evidence.';document.activeElement.blur();window.scrollTo(0,0)");p.wait_for_timeout(300);p.screenshot(path=os.environ['AL_FIXTURE'],full_page=True)
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':950});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 state['sha']='b'*40;p.locator('#refresh').click();p.wait_for_function("document.getElementById('alReportTab').disabled");assert p.locator('#evidenceExport').is_disabled();assert p.locator('#alPassed').inner_text()=='—';assert 'No inspection results' in p.locator('#evidenceRows').inner_text()
 state['mismatch']=True;p.locator('#evidenceExecute').click();p.wait_for_function("document.getElementById('evidenceResult').textContent==='Unavailable'");assert p.locator('#alReportTab').is_disabled();assert p.locator('#evidenceExport').is_disabled();state['mismatch']=False
 p.locator('#evidenceExecute').click();p.wait_for_function("!document.getElementById('alReportTab').disabled");state['attempt']=2;p.locator('#refresh').click();p.wait_for_function("document.getElementById('alReportTab').disabled&&document.getElementById('evidenceExecute').disabled");assert p.locator('#alSha').inner_text()=='—';assert not errors,errors;assert all(c['steps']==['routing','gates','runner'] for c in calls);print('Premium assurance: graph movement/lock, separate planned and recorded results, missing evidence, filters, scope rejection, revision and attempt invalidation, five widths PASS');b.close()
