from playwright.sync_api import sync_playwright
import tempfile,subprocess,os
with tempfile.TemporaryDirectory() as home, sync_playwright() as p:
 env=dict(os.environ,REPX_AUTOMATION_HOME=home,LOCALAPPDATA=home)
 server=subprocess.Popen(['node','-e',"import('./local/server.mjs').then(m=>{const s=m.localServer();s.listen(0,'127.0.0.1',()=>console.log(s.address().port))})"],env=env,stdout=subprocess.PIPE)
 try:
  url='http://127.0.0.1:'+server.stdout.readline().decode().strip()
  b=p.chromium.launch(channel=os.getenv('STUDIO_BROWSER','msedge'),headless=True)
  page=b.new_page()
  errors=[]
  page.on('pageerror',lambda e:errors.append(str(e)))
  page.on('console',lambda m:print(m.text[:100]) if m.type=='error' else None)
  page.goto(url+'/centre')
  page.wait_for_selector('article',timeout=15000)
  for w in [1440,820,390]:
   page.set_viewport_size({'width':w,'height':920})
   for i in range(1,31):
    page.evaluate("n=>location.hash='v'+n",i)
    page.wait_for_function("n=>document.querySelector('nav a[aria-current]').hash==='#v'+n",arg=i,timeout=2000)
    assert page.locator('h1').inner_text().strip()
    assert page.locator('#view article').count()
    assert page.locator('nav a[aria-current]').count()==1
    assert page.locator('button:not([aria-label])').evaluate_all('(els)=>els.every(e=>e.textContent.trim().length>0)')
    if page.evaluate("document.documentElement.scrollWidth>innerWidth"):errors.append([w,i])
   page.keyboard.press('Control+k')
   assert page.locator('dialog').is_visible()
   page.keyboard.press('Escape')
   assert not page.locator('dialog').is_visible()
   page.goto(url+'/centre#v28')
   page.locator('#issues').click()
   assert page.locator('#issues').inner_text()=='Show all checks'
   page.locator('#issues').click()
  print('90 layout checks. Errors',errors)
  assert not errors
  b.close()
 finally: server.terminate();server.wait()
