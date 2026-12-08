"""Test-only fixture data for the analytics workspace. Never used in production."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime,os
base=Path(__file__).resolve().parents[1]
now=datetime.datetime.now(datetime.timezone.utc); iso=lambda seconds:(now+datetime.timedelta(seconds=seconds)).isoformat()
state={'connected':False}; errors=[]; posts=[]
def run(i,name,conclusion,ago,elapsed,attempt=1,status='completed'):
 return {'id':i,'name':name,'display_title':f'{name} #{i} <literal>','head_branch':'expert','head_sha':'a'*40,'status':status,'conclusion':conclusion,'run_attempt':attempt,'run_started_at':iso(-ago-elapsed) if elapsed is not None else None,'updated_at':iso(-ago)}
rows=[run(7,'Backend CI','success',10,120,2),run(6,'Backend CI','failure',600,600),run(5,'Asset checks','success',900,240),run(4,'Backend CI','cancelled',2000,None),run(3,'Asset checks','success',9*86400,480),run(2,'Asset checks',None,500,None,status='queued')]
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'workspaces':[]}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected fixture'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':rows,'runners':[],'observedAt':iso(0)}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':2 if '/7/' in path else 1,'observedAt':iso(0)}}
 if path=='/api/infrastructure':return {'ok':True,'data':{'observedAt':iso(0),'host':{'cpuPercent':22,'totalBytes':16*2**30,'freeBytes':8*2**30},'points':[{'at':iso(-20),'cpu':15,'memory':49},{'at':iso(0),'cpu':22,'memory':50}],'vmState':'unavailable','drive':{}}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1100});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(base/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'");p.locator('a[data-view=analytics]').click();assert p.locator('#anCount').inner_text()=='—';assert p.locator('#anTrend svg').count()==0
 if os.getenv('AN_OFFLINE'):p.screenshot(path=os.environ['AN_OFFLINE'],full_page=True)
 state['connected']=True;p.locator('#refresh').click();p.wait_for_function("document.getElementById('anCount').textContent==='6'");assert p.locator('#anSuccess').inner_text()=='60%';assert p.locator('#anMedian').inner_text()=='6m 00s';assert p.locator('#anP90').inner_text()=='10m 00s';assert p.locator('#anTrend [data-an-point]').count()==4;assert p.locator('#anHeatmap [data-an-day]').count()==30;assert p.locator('#anOutcomes').inner_text().count('completed')==2;assert p.locator('#anRows literal').count()==0
 node=p.locator('[data-an-point="7:2"]');node.focus();node.press('Enter');assert 'attempt 2' in p.locator('#anPoint').inner_text();assert node.get_attribute('aria-pressed')=='true';assert p.locator('#anInspect').is_enabled();p.locator('#anRange').select_option('7');assert p.locator('#anCount').inner_text()=='5';assert p.locator('#anSuccess').inner_text()=='50%';p.locator('#anWorkflow').select_option('Backend CI');assert p.locator('#anCount').inner_text()=='3';assert p.locator('#anSuccess').inner_text()=='33%';p.locator('#anStatus').select_option('failure');assert p.locator('#anRows [data-an-run]').count()==1;p.locator('#anSearch').fill('missing');assert p.locator('#anRows [data-an-run]').count()==0;p.locator('#anSearch').fill('');p.locator('#anStatus').select_option('all');p.locator('#anSort').select_option('slow');assert p.locator('#anRows [data-an-run]').first.get_attribute('data-an-run')=='6:1';p.locator('#anRange').select_option('all');p.locator('#anWorkflow').select_option('');p.locator('#anHeatmap [data-an-day]').first.click();assert 'no observed completions' in p.locator('#anDay').inner_text()
 p.locator('#anOpenInfra').click();p.wait_for_selector('#resourceChart svg');p.locator('a[data-view=analytics]').click();p.wait_for_selector('#anResource svg')
 if os.getenv('AN_FIXTURE'):
  p.evaluate("""()=>{const e=document.createElement('div');e.style='position:fixed;bottom:12px;right:12px;background:#31271a;color:#ffdb9a;padding:8px 14px;border:1px solid #ac863a;border-radius:7px;z-index:10000;font:12px system-ui';e.textContent='TEST FIXTURE — NOT LIVE GITHUB DATA';document.body.append(e)}""");p.screenshot(path=os.environ['AN_FIXTURE'],full_page=True);p.evaluate('document.body.lastElementChild.remove()')
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(120);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 p.locator('[data-an-point="7:2"]').click();p.locator('#anInspect').click();p.wait_for_function("document.getElementById('pageTitle').textContent==='Live pipeline'");p.locator('a[data-view=analytics]').click();state['connected']=False;p.locator('#refresh').click();p.wait_for_function("document.getElementById('anCount').textContent==='—'");assert p.locator('#anTrend svg').count()==0;assert p.locator('#anRows [data-an-run]').count()==0;assert p.locator('#anInspect').is_disabled();assert not errors,errors;assert not posts,posts;print('Analytics UX: median/P90, denominators, window/workflow filters, keyboard point selection, calendar, evidence sorting/filtering, resource samples, exact attempt navigation, responsive widths, stale clearing PASS');b.close()
