"""Synthetic, read-only browser observations; no external network or production metrics."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime
root=Path(__file__).resolve().parents[1]; now=datetime.datetime.now(datetime.timezone.utc); iso=lambda s:(now+datetime.timedelta(seconds=s)).isoformat()
state={'connected':True,'telemetry':True}; errors=[]; posts=[]
rows=[]
for i,elapsed in enumerate([90,95,100,105,110,115,120,500],1):
 end=-1000+i*60;rows.append(dict(id=i,name='CI <literal>',workflow_id=10,head_branch='expert',head_sha='a'*40,run_attempt=1,status='completed',conclusion='success',updated_at=iso(end),run_started_at=iso(end-elapsed)))
rows.append(dict(rows[0],id=20,head_branch='main'))
points=[dict(at=iso((i-14)*20),cpu=73.6666666667+2*i/3,memory=50,vmCpu=None) for i in range(15)]
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'workspaces':[]}}
 if path=='/api/overview':return {'ok':state['connected'],'data':{'runs':rows,'runners':[{'name':'runner','status':'online','busy':True,'labels':[]}],'runnersObservedAt':iso(0),'observedAt':iso(0)} if state['connected'] else {'error':'offline'}}
 if path=='/api/infrastructure':return {'ok':state['telemetry'],'data':{'observedAt':iso(0),'points':points,'host':{},'drive':{}} if state['telemetry'] else {'error':'offline'}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':1,'observedAt':iso(0)}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=analytics]').click();p.wait_for_function("document.getElementById('aiWorkflowCards').textContent.includes('Slow-duration flag')");assert p.locator('#aiWorkflowCards .ai-card').count()==2;assert p.locator('#aiWorkflowCards literal').count()==0;assert '1 busy / 1 online' in p.locator('#aiRunnerSnapshot').inner_text();assert '4/4 passed' in p.locator('#aiWorkflowCards').inner_text();assert 'Insufficient separated samples' in p.locator('#aiWorkflowCards').inner_text();p.locator('#anWorkflow').select_option('CI <literal>');assert p.locator('#aiWorkflowCards .ai-card').count()==2
 for width in [320,390,768,1024,1440,1920]:
  p.set_viewport_size({'width':width,'height':900});assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),('analytics',width)
 p.locator('a[data-view=infrastructure]').click();p.wait_for_function("document.getElementById('aiForecastCards').textContent.includes('threshold scenario')");assert '1.0 min' in p.locator('#aiForecastCards').inner_text();assert 'No defensible' in p.locator('#aiForecastCards').inner_text();assert 'Latest sample is missing' in p.locator('#aiForecastCards').inner_text();p.locator('#infRange').select_option('15');assert 'threshold scenario' in p.locator('#aiForecastCards').inner_text()
 for width in [320,390,768,1024,1440,1920]:
  p.set_viewport_size({'width':width,'height':900});assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),('infrastructure',width)
 state['telemetry']=False;p.locator('#infraRefresh').click();p.wait_for_function("document.getElementById('aiForecastNote').textContent.includes('unavailable')");assert 'threshold scenario' not in p.locator('#aiForecastCards').inner_text();p.locator('a[data-view=analytics]').click();state['connected']=False;p.locator('#refresh').click();p.wait_for_function("document.getElementById('aiSampleNote').textContent.includes('unavailable')");assert p.locator('#aiWorkflowCards .ai-card').count()==0;assert 'unavailable' in p.locator('#aiRunnerSnapshot').inner_text();assert not errors,errors;assert not posts,posts;print('Analytics intelligence: scoped comparison, anomaly, runner snapshot, bounded threshold scenario, weak and missing measurements, literal safety, responsive and stale clearing PASS');b.close()
