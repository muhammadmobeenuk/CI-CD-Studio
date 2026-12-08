"""Isolated UI tests. No GitHub credentials, real remote requests, or production fixtures."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,datetime,json
base=Path(__file__).resolve().parents[1];errors=[];calls=[]
now=datetime.datetime.now(datetime.timezone.utc).isoformat();sha='a'*40
state={'connected':False,'attempt':1};run={'id':815,'name':'Backend CI','display_title':'Test fixture only','head_sha':sha,'head_branch':'expert','status':'completed','conclusion':'success','run_started_at':now,'updated_at':now,'pull_requests':[]}
def fixture(path,options):
 if path.endswith('/local-delivery'):return {'ok':True,'data':{'available':True,'releases':[]}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected in test environment'}}
 if path.endswith('/overview'):return {'ok':True,'data':{'runs':[{**run,'run_attempt':state['attempt']}],'runners':[],'observedAt':now}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':state['attempt'],'observedAt':now}}
 if path.endswith('/evidence'):
  b=json.loads(options['body']);calls.append(b);return {'ok':True,'data':{'id':b['id'],'attempt':b['attempt'],'sha':b['sha'],'state':'failed','rows':[{'key':'revision','state':'passed','detail':'Fixture only','observedAt':now},{'key':'gates','state':'failed','detail':'<script>fixture</script>','observedAt':now}]}}
 return {'ok':False,'data':{'error':'Unavailable'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.set_default_timeout(5000);p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,options)=>{const r=await window.fixture(path,options||{});return {ok:r.ok,json:async()=>r.data};};'+(base/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'");p.locator('a[data-view=assurance]').click();p.wait_for_timeout(250);assert p.locator('#evidenceExecute').is_disabled();assert p.locator('#evidenceResult').inner_text()=='Not executed'
 if os.getenv('V8_DESKTOP'):p.screenshot(path=os.environ['V8_DESKTOP'],full_page=True)
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':950});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(width,p.evaluate('Array.from(document.querySelectorAll("*")).filter(e=>e.getBoundingClientRect().right>innerWidth+1&&e.getBoundingClientRect().width>0).slice(0,20).map(e=>[e.tagName,e.className,e.id,e.getBoundingClientRect().right])'))
  if width==390 and os.getenv('V8_MOBILE'):p.screenshot(path=os.environ['V8_MOBILE'],full_page=True)
 p.locator('#themeToggle').click();assert p.locator('html').get_attribute('data-theme')=='oled'
 if os.getenv('V8_OLED'):p.screenshot(path=os.environ['V8_OLED'],full_page=True)
 p.locator('#themeToggle').click();state['connected']=True;p.locator('#evidenceRefresh').click();p.wait_for_function("document.getElementById('evidenceRun').options.length===2");p.locator('#evidenceRun').select_option('815:1');p.locator('[data-up=routing]').click();assert p.locator('#evidenceGraph').inner_text().index('Workflow routing')<p.locator('#evidenceGraph').inner_text().index('CI quality gates');p.locator('#evidence-archive').check();assert p.locator('#evidenceExecute').is_disabled();p.locator('#evidence-archive').uncheck();assert p.locator('#evidenceExecute').is_enabled();p.locator('#evidenceExecute').click();p.wait_for_function("document.getElementById('evidenceResult').textContent==='Review required'");assert calls[0]['steps']==['routing','gates','runner'];assert '<script>' in p.locator('#evidenceRows').inner_text();assert p.locator('#evidenceRows script').count()==0;assert p.locator('#evidenceExport').is_enabled();state['attempt']=2;p.locator('#refresh').click();p.wait_for_timeout(1300);assert p.locator('#evidenceExecute').is_disabled();assert not errors,errors;print('V8 assurance: no fabricated data, reorderable checks, archive prerequisite, failure evidence, safe literal rendering, theme switching, stale attempt guard and 5 responsive widths PASS');b.close()
