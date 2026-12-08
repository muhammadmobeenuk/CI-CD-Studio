from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime
root=Path(__file__).resolve().parents[1];now=datetime.datetime.now(datetime.timezone.utc).isoformat();sha='a'*40;archive='b'*64;posts=[];errors=[];connected=True
nodes=[{'key':'routing','after':[]},{'key':'gates','after':['routing']},{'key':'runner','after':['routing']},{'key':'archive','after':['gates','runner']}]
target={'id':27,'attempt':1,'sha':sha};plans=[{'id':'diamond','name':'Diamond','nodes':nodes}]
rows=[{'key':k,'state':s,'detail':'Fixture evidence','observedAt':now} for k,s in [('revision','passed'),('routing','failed'),('gates','blocked'),('runner','blocked'),('fence','passed')]]
def record(id,rs,attempt=1):return {'id':id,'planId':'diamond','target':target,'state':'failed','started':now,'report':{'id':27,'attempt':attempt,'sha':sha,'state':'failed','rows':rs}}
executions=[record('blocked',rows),record('ambiguous',rows+[{'key':'routing','state':'passed','detail':'Conflicting fixture','observedAt':now}],2),{'id':'unconfirmed','planId':'diamond','target':target,'state':'unconfirmed','started':now,'report':None}]
def fixture(url,opts):
 if opts.get('method')=='POST':posts.append(url)
 if url=='/api/session':return {'ok':True,'data':{'repository':'muhammadmobeenuk/RepX-AI','controls':False,'localDelivery':True,'workspaces':[]}}
 if url=='/api/overview':return {'ok':connected,'data':{'runs':[{'id':27,'run_attempt':1,'head_sha':sha,'head_branch':'expert','status':'completed','conclusion':'success','updated_at':now}],'runners':[],'observedAt':now}}
 if url=='/api/local-delivery':return {'ok':True,'data':{'available':True,'releases':[{'id':archive,'commit_sha':sha,'bytes':1000}]}}
 if url=='/api/pipelines':return {'ok':True,'data':{'plans':plans,'executions':executions}}
 if url.endswith('/jobs'):return {'ok':True,'data':{'jobs':[],'attempt':1,'observedAt':now}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(url,opts)=>{const r=await fixture(url,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=designer]').click();p.wait_for_function("document.getElementById('studioPlans').textContent==='1'")
 p.locator('#studioSaved').select_option('diamond');p.locator('#studioLoad').click();assert p.locator('#studioIntelligence .pi-chains>div').count()==2;assert p.locator('#studioGraph .pi-critical').count()==4;assert 'downstream impact' in p.locator('#studioIntelligence').inner_text().lower();assert p.locator('#studioExecute').is_disabled();p.locator('#studioRun').select_option('27:1');assert p.locator('#studioExecute').is_enabled();assert 'Not a passing result' in p.locator('#studioReadiness').inner_text()
 p.locator('[data-studio-node=routing][data-studio-dep=archive]').check();assert p.locator('#studioSave').is_disabled();assert 'cycle' in p.locator('#studioIntelligence').inner_text();assert p.locator('#studioExecute').is_enabled();p.locator('[data-studio-node=routing][data-studio-dep=archive]').uncheck();assert p.locator('#studioSave').is_enabled()
 p.locator('#studioJournal').select_option('blocked');assert 'matched' in p.locator('#studioComparison').inner_text();assert '2/6' in p.locator('#studioComparison').inner_text();assert 'Full passing evidence is not established' in p.locator('#studioComparison').inner_text();assert p.locator('#uxRecordedGraph [data-key=archive] small').inner_text()=='Not observed'
 p.locator('#studioJournal').select_option('ambiguous');assert 'mismatch' in p.locator('#studioComparison').inner_text();assert 'Ambiguous: 1' in p.locator('#studioComparison').inner_text();assert p.locator('#uxRecordedGraph [data-key=routing] small').inner_text()=='Ambiguous';assert p.locator('#studioExport').is_enabled()
 p.locator('#studioJournal').select_option('unconfirmed');assert '0/6' in p.locator('#studioComparison').inner_text();assert p.locator('#studioExport').is_disabled();p.locator('#studioJournal').select_option('blocked')
 for width in [320,390,768,1024,1440,1920]:
  p.set_viewport_size({'width':width,'height':950});p.wait_for_timeout(80);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 connected=False;p.locator('#studioRefresh').click();p.wait_for_function("document.getElementById('studioExecute').disabled");p.wait_for_function("document.getElementById('studioReadiness').textContent.includes('Refresh workflow observations')");assert not posts,posts;assert not errors,errors;print('Pipeline intelligence: tied chains, transitive impact, cycle guard, saved/draft separation, historical mismatch and ambiguity, disconnected readiness, 6 widths, zero POSTs PASS',flush=True);b.close()
