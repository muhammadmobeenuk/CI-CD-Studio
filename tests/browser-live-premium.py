"""Test-only simulated observations; not production metrics."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime, os
base=Path(__file__).resolve().parents[1]; now=datetime.datetime.now(datetime.timezone.utc); iso=lambda n:(now+datetime.timedelta(seconds=n)).isoformat(); state={'connected':False,'attempt':1}; errors=[]; posts=[]
run={'id':77,'display_title':'Fixture: Backend CI','name':'CI','head_branch':'expert','head_sha':'b'*40,'status':'completed','conclusion':'failure','run_started_at':iso(-300),'updated_at':iso(-1)}
def step(n,name,status='completed',conclusion='success'):
 return {'number':n,'name':name,'status':status,'conclusion':conclusion,'started_at':iso(-300+n*30),'completed_at':iso(-280+n*30) if status=='completed' else None}
steps=[step(1,'Checkout'),step(2,'Install dependencies'),step(3,'Type-check <literal>'),step(4,'Run tests',conclusion='failure'),step(5,'Build',conclusion='skipped')]
job={'id':11,'name':'Verify structure and build','status':'completed','conclusion':'failure','steps':steps}; job2={'id':12,'name':'Asset checks','status':'completed','conclusion':'success','steps':[step(1,'Verify assets')]}
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'workspaces':[]}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected fixture'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':[dict(run,run_attempt=state['attempt'])],'runners':[],'observedAt':iso(0)}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'jobs':[job,job2] if state['attempt']==1 else [job2],'attempt':state['attempt'],'observedAt':iso(0)}}
 if '/logs/' in path:return {'ok':True,'data':{'text':'fixture log\n<unsafe>\nfailed step','observedAt':iso(0)}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1080});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(base/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'");p.locator('a[data-view=pipeline]').click();assert p.locator('#liveJobCount').inner_text()=='—';assert p.locator('#liveGraph .ux-node').count()==0;assert p.locator('#liveInspectLog').is_disabled()
 if os.getenv('LIVE_OFFLINE'):p.screenshot(path=os.environ['LIVE_OFFLINE'],full_page=True)
 state['connected']=True;p.locator('#refresh').click();p.wait_for_selector('#liveGraph .ux-node');g=p.locator('#liveGraph');assert g.locator('.ux-node').count()==5;assert g.locator('.ux-edges path').count()==4;assert p.locator('#liveJobCount').inner_text()=='2';assert p.locator('#liveFailureCount').inner_text()=='1';assert '<literal>' in g.inner_text();assert g.locator('literal').count()==0
 n=g.locator('[data-key=s3]');n.focus();n.press('ArrowRight');assert 'Run tests' in g.locator('.ux-selected').inner_text();assert 'Failed' in g.locator('.ux-description').inner_text();assert n.get_attribute('aria-pressed')=='true';g.locator('[data-ux-tool=fit]').click();g.locator('[data-ux-tool=in]').click();g.locator('[data-ux-tool=reset]').click()
 if os.getenv('LIVE_FIXTURE'):
  # Explicit on-screen fixture watermark, never included in shipped application.
  p.evaluate("""()=>{const e=document.createElement('div');e.style='position:fixed;bottom:12px;right:12px;background:#31271a;color:#ffdb9a;padding:8px 14px;border:1px solid #ac863a;border-radius:7px;z-index:10000;font:12px system-ui';e.textContent='TEST FIXTURE — NOT LIVE GITHUB DATA';document.body.append(e)}""");p.locator('.liveWorkspace').scroll_into_view_if_needed();p.screenshot(path=os.environ['LIVE_FIXTURE']);p.evaluate("document.body.lastElementChild.remove()")
 p.locator('#liveStepFilter').select_option('failure');assert p.locator('#liveStepRows tr').count()==1;assert 'Run tests' in p.locator('#liveStepRows').inner_text();p.locator('#liveStepFilter').select_option('all');p.locator('#liveStepSearch').fill('literal');assert p.locator('#liveStepRows tr').count()==1;p.locator('#liveStepSearch').fill('');p.locator('#liveJobPicker').select_option('12');assert g.locator('.ux-node').count()==1;assert g.locator('.ux-edges path').count()==0;p.locator('#liveInspectLog').click();assert p.locator('#logJob').input_value()=='12';p.locator('#loadLog').click();p.wait_for_function("document.getElementById('logOutput').textContent.includes('<unsafe>')");assert p.locator('#logOutput unsafe').count()==0
 p.locator('#liveJobPicker').select_option('11');
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 state['attempt']=2;p.locator('#refresh').click();p.wait_for_function("document.getElementById('liveEvidenceState').textContent.includes('attempt 2')");assert g.locator('.ux-node').count()==1;assert 'Verify assets' in g.inner_text();state['connected']=False;p.locator('#refresh').click();p.wait_for_function("document.getElementById('liveJobCount').textContent==='—'");assert g.locator('.ux-node').count()==0;assert p.locator('#liveInspectLog').is_disabled();assert not errors,errors;assert not posts,posts;print('Live UX: exact-attempt graph, literal evidence, step filters, job isolation, completed-log selection, responsive widths and disconnected clearing PASS');b.close()
