from playwright.sync_api import sync_playwright
from pathlib import Path
root=Path(__file__).resolve().parents[1]
errors=[];posts=[]
def fixture(path,opts):
 if opts.get('method')=='POST': posts.append(path)
 if path=='/api/session': return {'ok':True,'data':{'controls':False,'repository':'muhammadmobeenuk/RepX-AI'}}
 return {'ok':False,'data':{'error':'Disconnected fixture'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':390,'height':844});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='DISCONNECTED'")
 assert p.locator('#uxActivity').is_visible();assert not p.locator('#uxPrimary').is_visible();assert not p.locator('#dashboardGrid').is_visible();assert not p.locator('#history').is_visible()
 h=p.evaluate('document.documentElement.scrollHeight');print('390px summary page height:',h,flush=True);assert h<1800,h
 # No screenshots or other files are written by the automated test.
 p.locator('button[data-mobile-overview=topology]').press('Enter');assert p.locator('#uxMissionGraph').is_visible();assert not p.locator('#uxActivity').is_visible();assert p.locator('button[data-mobile-overview=topology]').get_attribute('aria-pressed')=='true'
 p.locator('button[data-mobile-overview=detail]').click();assert p.locator('#dashboardGrid').is_visible();assert p.locator('#history').is_visible();assert not p.locator('#uxMission').is_visible()
 p.locator('button[data-mobile-overview=summary]').click()
 for width in [320,390,768]:
  p.set_viewport_size({'width':width,'height':844});assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 p.set_viewport_size({'width':1440,'height':1000});assert not p.locator('#mobileOverview').is_visible();assert p.locator('#uxPrimary').is_visible();assert p.locator('#dashboardGrid').is_visible();assert p.locator('#history').is_visible();assert not errors,errors;assert not posts,posts;print('Adaptive overview PASS: desktop parity, mobile sections, keyboard and three viewports; no write requests',flush=True);b.close()
