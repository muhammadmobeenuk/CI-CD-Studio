from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime,json,os
root=Path(__file__).resolve().parents[1];now=datetime.datetime.now(datetime.timezone.utc).isoformat();plans=[];executions=[];errors=[]
def fixture(url,opts):
 if url=='/api/session':return {'repository':'muhammadmobeenuk/RepX-AI','controls':False,'localDelivery':True,'workspaces':[]}
 if url=='/api/overview':return {'runs':[{'id':27,'run_attempt':1,'head_sha':'a'*40,'head_branch':'expert','status':'completed','conclusion':'success','display_title':'Isolated test response','run_started_at':now,'updated_at':now}],'runners':[],'observedAt':now}
 if url.endswith('/jobs'):return {'jobs':[],'attempt':1,'observedAt':now}
 if url=='/api/local-delivery':return {'available':True,'releases':[]}
 if url=='/api/pipelines':
  if opts.get('method')=='POST':
   b=json.loads(opts['body'])
   if b['action']=='save':
    p={**b['plan'],'id':'local-test-id'};plans.append(p);return p
   if b['action']=='run':
    e={'id':'execution-test','planId':b['planId'],'target':b['target'],'state':'failed','started':now,'report':{'rows':[{'key':'routing','state':'failed','detail':'<script>test</script>','observedAt':now},{'key':'runner','state':'blocked','detail':'Dependency failed','observedAt':now}]}};executions.append(e);return e
  return {'plans':plans,'executions':executions}
 return {}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(url,opts)=>({ok:true,json:async()=>fixture(url,opts||{})});</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=designer]').click();p.wait_for_function("document.getElementById('studioPlans').textContent==='0'");p.locator('#studioName').fill('Release review');p.locator('[data-studio-node=routing][data-studio-dep=gates]').check();assert p.locator('#studioSave').is_disabled();p.locator('[data-studio-node=routing][data-studio-dep=gates]').uncheck();assert p.locator('#studioSave').is_enabled();p.locator('#studioSave').click();p.wait_for_function("document.getElementById('studioSaved').value==='local-test-id'");p.locator('#studioRun').select_option('27:1');p.locator('#studioExecute').click();p.wait_for_function("document.getElementById('studioJournal').value==='execution-test'");assert p.locator('#studioRows').inner_text().find('blocked')>=0;assert p.locator('#studioRows script').count()==0;assert p.locator('#studioExport').is_enabled();assert p.locator('#studioRemove').is_disabled();assert p.locator('#uxRecordedGraph [data-key=routing] small').inner_text()=='Failed';assert p.locator('#uxRecordedGraph [data-key=runner] small').inner_text()=='Blocked';assert p.locator('#uxRecordedGraph [data-key=revision] small').inner_text()=='Not observed';p.locator('#uxRecordedGraph [data-key=routing]').focus();p.locator('#uxRecordedGraph [data-key=routing]').press('Enter');assert '<script>test</script>' in p.locator('#uxRecordedGraph .ux-description').inner_text();assert p.locator('#uxRecordedGraph script').count()==0;p.locator('#uxEvidenceFilter').select_option('blocked');assert '1 of 2' in p.locator('#uxEvidenceCount').inner_text();assert p.locator('#studioRows tr').count()==1;p.locator('#uxEvidenceSearch').fill('not present');assert 'No matching recorded stages' in p.locator('#studioRows').inner_text();assert p.locator('#studioExport').is_enabled();p.locator('#uxEvidenceSearch').fill('');p.locator('#uxEvidenceFilter').select_option('all')
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':1000});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 assert not errors,errors;print('Pipeline Studio: DAG cycle prevention, save/load, execution journal, literal evidence, export state and responsive layout PASS');b.close()
