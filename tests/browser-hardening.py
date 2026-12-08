from playwright.sync_api import sync_playwright
from pathlib import Path
import os, datetime
root=Path(__file__).resolve().parents[1]; now=datetime.datetime.now(datetime.timezone.utc).isoformat(); errors=[]
# Synthetic values are used only in this regression test, not in the delivered application.
state={'connected':True}
def fixture(url,opts):
 if url=='/api/session':return {'repository':'muhammadmobeenuk/RepX-AI','controls':False,'reviewedReruns':False,'nonce':None,'workspaces':[]}
 if url=='/api/overview':return {'runs':[],'runners':[],'observedAt':now}
 if url=='/api/infrastructure':return {'host':{},'vm':None,'observedAt':now}
 if url=='/api/health' and state['connected']:return {'version':12,'upstream':{'active':1,'limit':4,'requestsLastMinute':12,'limitPerMinute':40},'cache':{'bytes':1048576,'entries':2,'limitBytes':16777216},'mode':'read-only','backgroundState':'connected','observedAt':now}
 return {}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1100});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(url,opts)=>({ok:true,json:async()=>fixture(url,opts||{})});</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=infrastructure]').click();p.wait_for_function("document.getElementById('healthRequests').textContent==='12 / 40'");assert p.locator('#healthCache').inner_text()=='1.0 / 16 MiB';assert p.locator('#healthRequestsBar').is_visible();
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':1100});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 state['connected']=False;p.locator('#infraRefresh').click();p.wait_for_function("document.getElementById('healthRequests').textContent==='—'");assert p.locator('#healthRequestsBar').is_hidden();assert not errors,errors;print('Reliability: observed values, missing data, responsive layout PASS');b.close()
