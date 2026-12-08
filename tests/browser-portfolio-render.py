# Test-only rendering of both repository scopes; no real GitHub access.
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime, os
root=Path(__file__).resolve().parents[1]
now=datetime.datetime.now(datetime.timezone.utc).isoformat()
primary='muhammadmobeenuk/RepX-AI';secondary='test-owner/Second-project'
profiles=[{'repository':primary,'port':8787},{'repository':secondary,'port':8788}]
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 for repository in [primary,secondary]:
  page=b.new_page(viewport={'width':1440,'height':1000}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  def fixture(url):
   if url=='/api/session':return {'repository':repository,'controls':False,'reviewedReruns':False,'nonce':None,'localDelivery':False,'workspaces':profiles}
   if url=='/api/overview':return {'runs':[{'id':123,'run_attempt':1,'display_title':'Test-only '+repository,'head_branch':'expert','head_sha':'a'*40,'event':'push','status':'completed','conclusion':'success','run_started_at':now,'updated_at':now}],'runners':[],'observedAt':now,'runnersObservedAt':now}
   if url.endswith('/jobs'):return {'jobs':[],'attempt':1,'observedAt':now,'truncated':False}
   return {}
  page.expose_function('fixture',fixture)
  html=(root/'index.html').read_text().replace('data-repository="'+primary+'"','data-repository="'+repository+'"').replace('https://github.com/'+primary,'https://github.com/'+repository).replace('id="workspaceName">RepX-AI','id="workspaceName">'+repository.split('/')[1])
  script=(root/'app.js').read_text();html=html.replace('<script src="app.js"></script>', '<script>window.fetch=async (url)=>({ok:true,json:async()=>fixture(url)});</script><script>'+script+'</script>')
  page.set_content(html);page.locator('#portfolioLinks a').nth(1).wait_for();page.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'")
  assert page.locator('#portfolioLinks a[aria-current=true]').inner_text()==repository
  assert page.locator('#portfolioLinks a').nth(1).get_attribute('href')=='http://127.0.0.1:8788/'
  assert 'Test-only '+repository in page.locator('#rows').inner_text()
  assert page.locator('a[data-view=assurance]').is_visible()==(repository==primary)
  assert page.locator('a[data-view=orchestration]').is_visible()==(repository==primary)
  assert page.locator('a[aria-label="GitHub Actions"]').get_attribute('href')=='https://github.com/'+repository+'/actions'
  for width in [320,390,768,1024,1440]:
   page.set_viewport_size({'width':width,'height':1000});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
  assert not errors,errors;page.close()
 b.close()
print('Portfolio fixture rendering: scope labels, navigation links, locked specialized UI, 5 responsive widths, zero JS errors PASS')
