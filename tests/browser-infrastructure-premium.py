"""Isolated browser fixtures; no remote requests or production metrics."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime, os
root=Path(__file__).resolve().parents[1]; now=datetime.datetime.now(datetime.timezone.utc); iso=lambda s:(now+datetime.timedelta(seconds=s)).isoformat(); G=1073741824
state={'connected':True,'partial':False}; errors=[]; posts=[]
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'workspaces':[]}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':[],'runners':[],'observedAt':iso(0)}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected fixture'}}
 if path=='/api/infrastructure':return {'ok':True,'data':{'observedAt':iso(0),'host':{'platform':'win32','logicalCpus':12,'cpuPercent':24.5,'totalBytes':16*G,'freeBytes':6*G},'drive':None if state['partial'] else {'totalBytes':240*G,'freeBytes':118*G},'vm':None,'vmState':'unavailable','switchTraffic':None if state['partial'] else {'receivedBytes':2*G,'sentBytes':6*G},'networkState':'unavailable' if state['partial'] else 'observed','points':[{'at':iso(-20*(30-i)),'cpu':None if i==8 else 12+i/2,'memory':60+i/10,'vmCpu':None} for i in range(30)]}}
 if path=='/api/health':return {'ok':True,'data':{'version':12,'upstream':{'active':1,'limit':4,'requestsLastMinute':12,'limitPerMinute':40},'cache':{'bytes':1048576,'entries':2,'limitBytes':16777216},'mode':'read-only','backgroundState':'connected','observedAt':iso(0)}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=infrastructure]').click();p.wait_for_function("document.getElementById('infDiskPct').textContent==='50.8%'");assert p.locator('#infDiskUsed').inner_text()=='122.0 GiB';assert p.locator('#infDiskFree').inner_text()=='118.0 GiB';assert p.locator('#infRxBar').evaluate('(e)=>e.value')==25;assert p.locator('#infTxBar').evaluate('(e)=>e.value')==75;assert p.locator('#infGraph .ux-node').count()==4;assert p.locator('#infGraph .ux-edges path').count()==3
 node=p.locator('#infGraph .ux-node').filter(has_text='repx-ci-vm');node.focus();node.press('Enter');assert 'not observed' in p.locator('#infGraph .ux-description').inner_text();before=node.evaluate('(e)=>e.style.left');node.press('ArrowRight');assert node.evaluate('(e)=>e.style.left')!=before;p.locator('#infGraph [data-ux-tool=reset]').click();p.locator('#infGraph [data-ux-tool=fit]').click()
 p.locator('#infRange').select_option('15');assert p.locator('#infSample option').count()==15;p.locator('#infSeries').select_option('vmCpu');assert p.locator('#resourceChart svg').count()==0;p.locator('#infSeries').select_option('all');p.locator('#infRange').select_option('60');p.locator('#infSample').select_option(index=8);assert p.locator('#infSampleValues dd').all_inner_texts()==['—','60.8%','—'];p.locator('#infSample').select_option(index=29)
 if os.getenv('INF_FIXTURE'):
  p.evaluate("""()=>{const e=document.createElement('div');e.style='position:fixed;bottom:12px;right:12px;background:#31271a;color:#ffdb9a;padding:8px 14px;border:1px solid #ac863a;border-radius:7px;z-index:10000;font:12px system-ui';e.id='fixture-label';e.textContent='TEST FIXTURE — NOT LIVE TELEMETRY';document.body.append(e)}""");p.screenshot(path=os.environ['INF_FIXTURE'],full_page=True);p.evaluate("document.getElementById('fixture-label').remove()")
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 state['partial']=True;p.locator('#infraRefresh').click();p.wait_for_function("document.getElementById('infDiskPct').textContent==='—'");assert p.locator('#infRxBar').is_hidden();assert p.locator('#infGraph .ux-node').count()==4
 state['connected']=False;p.locator('#infraRefresh').click();p.wait_for_function("document.getElementById('infGraph').textContent.includes('No topology evidence')");assert p.locator('#infSample').is_disabled();assert p.locator('#resourceChart svg').count()==0;assert p.locator('#healthRequests').inner_text()=='—'
 if os.getenv('INF_OFFLINE'):p.screenshot(path=os.environ['INF_OFFLINE'],full_page=True)
 assert not errors,errors;assert not posts,posts;print('Infrastructure: topology, keyboard, storage, counter shares, sample filtering, missing values and responsive checks PASS');b.close()
