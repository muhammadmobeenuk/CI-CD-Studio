# Synthetic fixtures exist only in this test, never the application runtime.
from playwright.sync_api import sync_playwright
from pathlib import Path
import json,datetime,os
root=Path(__file__).resolve().parents[1]
now=datetime.datetime.now(datetime.timezone.utc).isoformat()
state={'available':True,'ready':True,'busy':False,'staged':'a'*64,'pointer':{'current_id':None,'previous_id':None,'generation':0},'serving':None,'events':[]}; calls=[];errors=[]
def fixture(url,opts):
 if url=='/api/session':return {'repository':'muhammadmobeenuk/RepX-AI','controls':False,'deployment':True,'nonce':'test-nonce','workspaces':[]}
 if url=='/api/overview':return {'runs':[],'runners':[],'observedAt':now}
 if url=='/api/deployment':
  if opts.get('method')=='POST':
   body=json.loads(opts['body']);calls.append(body);assert opts['headers']['X-RepX-Session']=='test-nonce';state['pointer']={'current_id':body['id'],'previous_id':None,'generation':1};state['serving']={'id':body['id'],'sha':'b'*40,'files':3,'bytes':100};state['events']=[{'kind':'activate','target':body['id'],'status':'passed','detail':'<script>test</script>','at':now}];return {'id':'test'}
  return state
 return {}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(url,opts)=>({ok:true,json:async()=>fixture(url,opts||{})});</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=deployment]').click();p.wait_for_function("document.getElementById('deployHealth').textContent==='Stopped'");p.locator('#deployConfirm').fill('bad');assert p.locator('#deployExecute').is_disabled();p.locator('#deployConfirm').fill('ACTIVATE '+'a'*64);assert p.locator('#deployExecute').is_enabled();p.locator('#deployExecute').click();p.wait_for_function("document.getElementById('deployHealth').textContent==='Serving'");assert len(calls)==1 and calls[0]['generation']==0;assert p.locator('#deployRows script').count()==0;assert p.locator('#deployOpen').is_visible();assert p.locator('#deployExecute').is_disabled()
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':1000});p.wait_for_timeout(150);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 assert not errors,errors;print('Deployment: confirmation, exact generation, operation journal, preview state, literal content, responsive layout PASS');b.close()
