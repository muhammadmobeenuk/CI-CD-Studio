"""Fixture-only browser test. Production data stays sourced from existing API."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime, os, json
root=Path(__file__).resolve().parents[1]; now=datetime.datetime.now(datetime.timezone.utc).isoformat();connected=False;errors=[];writes=[]
def fixture(path, opts):
 if opts.get('method')=='POST':writes.append(path)
 if path=='/api/session':return {'ok':True,'data':{'repository':'muhammadmobeenuk/RepX-AI','controls':False,'workspaces':[]}}
 if not connected:return {'ok':False,'data':{'error':'No live connection in this preview'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':[{'id':27,'run_attempt':1,'head_sha':'a'*40,'head_branch':'expert','status':'completed','conclusion':'success','display_title':'Test fixture <literal>','run_started_at':now,'updated_at':now}],'runners':[{'name':'repx-ci-vm','status':'online','busy':False,'os':'Linux','labels':['self-hosted']}],'observedAt':now}}
 if path=='/api/infrastructure':return {'ok':True,'data':{'observedAt':now,'host':{'cpuPercent':25,'totalBytes':16*2**30,'freeBytes':4*2**30},'drive':{'totalBytes':100,'freeBytes':50},'points':[{'at':now,'cpu':25,'memory':75}]}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':1,'observedAt':now}}
 if path=='/api/pipelines':return {'ok':True,'data':{'plans':[],'executions':[]}}
 if path=='/api/local-delivery':return {'ok':True,'data':{'available':True,'releases':[]}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1080});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'");p.wait_for_timeout(250)
 graph=p.locator('#uxMissionGraph');assert graph.locator('.ux-node').count()==6;assert graph.locator('path[d^=M]').count()>=6;assert p.locator('#running').inner_text()=='—';assert p.locator('#uxCpu').inner_text()=='—';assert 'Not observed' in graph.inner_text();assert p.locator('#uxTrend svg').count()==0
 if os.getenv('UX_SCREENSHOT'):p.screenshot(path=os.environ['UX_SCREENSHOT'])
 node=graph.locator('[data-key=routing]');before=node.evaluate('(e)=>parseFloat(e.style.left)');paths=graph.locator('.ux-edges').inner_html();node.focus();node.press('ArrowRight');assert node.evaluate('(e)=>parseFloat(e.style.left)')==before+12;assert graph.locator('.ux-edges').inner_html()!=paths;assert graph.locator('.ux-selected').inner_text()=='Workflow routing'
 node.scroll_into_view_if_needed();box=node.bounding_box();before=node.evaluate('(e)=>parseFloat(e.style.left)');p.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2);p.mouse.down();p.mouse.move(box['x']+box['width']/2+25,box['y']+box['height']/2+12,steps=5);p.mouse.up();assert node.evaluate('(e)=>parseFloat(e.style.left)')>before
 lock=graph.locator('[data-ux-tool=lock]');lock.click();node.focus();before=node.evaluate('(e)=>parseFloat(e.style.left)');node.press('ArrowRight');assert node.evaluate('(e)=>parseFloat(e.style.left)')==before;lock.click();graph.locator('[data-ux-tool=fit]').click();old=graph.locator('.ux-zoom').inner_text();graph.locator('[data-ux-tool=in]').click();assert graph.locator('.ux-zoom').inner_text()!=old;graph.locator('[data-ux-tool=reset]').click()
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
  if width==390 and os.getenv('UX_MOBILE'):p.screenshot(path=os.environ['UX_MOBILE'],full_page=True)
 p.set_viewport_size({'width':1440,'height':1000});connected=True;p.locator('#refresh').click();p.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'");p.wait_for_selector('#uxActivity [data-ux-run]');assert '<literal>' in p.locator('#uxActivity').inner_text();assert p.locator('#uxActivity literal').count()==0
 p.locator('#uxInfra').click();p.wait_for_function("document.getElementById('uxCpu').textContent==='25.0%'");assert p.locator('#uxMemory').inner_text()=='75.0%';assert p.locator('#uxTrend svg').count()==1
 p.locator('a[data-view=overview]').click();p.locator('#uxOpenStudio').click();p.wait_for_selector('#studioGraph .ux-node');assert p.locator('#studioGraph .ux-node').count()==5;p.locator('[data-studio-node=routing][data-studio-dep=gates]').check();assert p.locator('#studioSave').is_disabled();assert p.locator('#studioGraph .ux-node').count()==0;p.locator('[data-studio-node=routing][data-studio-dep=gates]').uncheck();assert p.locator('#studioGraph .ux-node').count()==5
 # Native origin storage/reload is checked on the workstation; navigation is blocked by this harness.
 assert not errors,errors;assert not writes,writes;print('Premium UX: planned topology, keyboard and pointer node movement, connector updates, lock, zoom, fit/reset, responsive layout, real-state binding, literal labels, and invalid draft rejection PASS');b.close()
