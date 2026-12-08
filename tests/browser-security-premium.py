"""Isolated browser fixtures: no remote requests or real security claims."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime,os
root=Path(__file__).resolve().parents[1];now=datetime.datetime.now(datetime.timezone.utc);iso=lambda s:(now+datetime.timedelta(seconds=s)).isoformat()
state={'connected':True,'attempt':2,'partial':True,'wrong':False};errors=[];posts=[]
def step(name,status='completed',conclusion='success'):
 return {'name':name,'status':status,'conclusion':conclusion,'started_at':iso(-70),'completed_at':iso(-30) if status=='completed' else None}
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'workspaces':[]}}
 if not state['connected']:return {'ok':False,'data':{'error':'Disconnected fixture'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':[{'id':501,'name':'Backend CI','display_title':'Backend CI','head_branch':'expert','head_sha':'a'*40,'status':'completed','conclusion':'failure','run_attempt':state['attempt'],'run_started_at':iso(-600),'updated_at':iso(-20)}],'runners':[],'observedAt':iso(0)}}
 if path.endswith('/jobs'):return {'ok':True,'data':{'attempt':1 if state['wrong'] else state['attempt'],'observedAt':iso(0),'truncated':state['partial'],'jobs':[{'id':42,'name':'Verify <literal>','status':'completed','conclusion':'failure','steps':[step('Audit locked dependencies'),step('Type-check',conclusion='failure'),step('Verify isolated self-hosted runner identity'),step('Verify application browser workflows',conclusion='skipped'),step('Recheck canonical build integrity')]},{'id':43,'name':'Extra gates','status':'completed','conclusion':'failure','steps':[step('npm audit',conclusion='failure')]}]}}
 return {'ok':True,'data':{}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.locator('a[data-view=security]').click();p.wait_for_function("document.getElementById('seObserved').textContent==='5'");assert p.locator('#sePassed').inner_text()=='2';assert p.locator('#seFailed').inner_text()=='2';assert p.locator('#seMissing').inner_text()=='2';assert p.locator('#seGraph .ux-node').count()==8;assert p.locator('#seGraph .ux-edges path').count()==7;assert p.locator('#seSha').inner_text()=='a'*40;assert 'partial job list' in p.locator('#securityRun').inner_text();assert p.locator('#securityEvidence literal').count()==0
 p.locator('#seFilter').select_option('failed');assert p.locator('#securityEvidence tr').count()==2;p.locator('#seFilter').select_option('missing');assert p.locator('#securityEvidence tr').count()==2;p.locator('#seFilter').select_option('all');p.locator('#seSearch').fill('npm audit');assert p.locator('#securityEvidence tr').count()==1;p.locator('#securityEvidence summary').click();assert 'Reported conclusion: failure' in p.locator('#securityEvidence').inner_text();p.locator('#seSearch').fill('')
 node=p.locator('#seGraph .ux-node').filter(has_text='Dependency security audit');node.focus();node.press('Enter');assert '2 matching step(s)' in p.locator('#seGraph .ux-description').inner_text();before=node.evaluate('(e)=>e.style.left');node.press('ArrowRight');assert before!=node.evaluate('(e)=>e.style.left');p.locator('#seGraph [data-ux-tool=reset]').click();p.locator('#seGraph [data-ux-tool=fit]').click()
 if os.getenv('SE_FIXTURE'):
  p.evaluate("""()=>{const e=document.createElement('div');e.style='position:fixed;bottom:12px;right:12px;background:#31271a;color:#ffdb9a;padding:8px 14px;border:1px solid #ac863a;border-radius:7px;z-index:10000;font:12px system-ui';e.id='fixture-label';e.textContent='TEST FIXTURE — NOT LIVE SECURITY EVIDENCE';document.body.append(e)}""");p.screenshot(path=os.environ['SE_FIXTURE'],full_page=True);p.evaluate("document.getElementById('fixture-label').remove()")
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 state['wrong']=True;state['attempt']=3;p.locator('#refresh').click();p.wait_for_function("document.getElementById('seObserved').textContent==='—'");assert p.locator('#seGraph .ux-node').count()==0;assert p.locator('#seSha').inner_text()=='—';state['wrong']=False;p.locator('#refresh').click();p.wait_for_function("document.getElementById('securityRun').textContent.includes('attempt 3')");state['connected']=False;p.locator('#refresh').click();p.wait_for_function("document.getElementById('seObserved').textContent==='—'");assert p.locator('#seGraph .ux-node').count()==0
 if os.getenv('SE_OFFLINE'):p.screenshot(path=os.environ['SE_OFFLINE'],full_page=True)
 assert not errors,errors;assert not posts,posts;print('Security: mixed outcomes, partial evidence, filters, keyboard graph, attempt mismatch, disconnect, responsive PASS');b.close()
