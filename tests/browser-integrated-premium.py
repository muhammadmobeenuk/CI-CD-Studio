from playwright.sync_api import sync_playwright
from pathlib import Path
import os
root=Path(__file__).resolve().parents[1]
errors=[];posts=[]
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'repository':'muhammadmobeenuk/RepX-AI'}}
 return {'ok':False,'data':{'error':'Disconnected fixture'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'")
 views=['overview','pipeline','history','analytics','runners','infrastructure','security','operations','archive','orchestration','designer','deployment','assurance','delivery'];n=0
 for width in [320,390,768,1024,1280,1440,1920]:
  p.set_viewport_size({'width':width,'height':950})
  for view in views:
   if width<=820:p.locator('#menu').click()
   p.locator(f'a[data-view={view}]').click();p.wait_for_timeout(80)
   assert p.locator('#main').get_attribute('data-view')==view
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(width,view,p.evaluate('document.documentElement.scrollWidth'))
   n+=1
  print(width,'14 views PASS',flush=True)
 assert not errors,errors;assert not posts,posts;print('Integrated disconnected navigation:',n,'checks, zero page errors, zero POST requests PASS',flush=True);b.close()
