"""Isolated fixture: visibility polling, mobile focus, graph DOM stability and reduced motion."""
from playwright.sync_api import sync_playwright
from pathlib import Path
from datetime import datetime,timezone
root=Path(__file__).resolve().parents[1]; calls=[]; errors=[]; posts=[]
def fixture(path,opts):
 calls.append(path)
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'repository':'muhammadmobeenuk/RepX-AI'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':[],'runners':[],'observedAt':datetime.now(timezone.utc).isoformat()}}
 if path=='/api/deployment':return {'ok':True,'data':{'available':False}}
 return {'ok':False,'data':{'error':'Disconnected fixture'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1000},reduced_motion='reduce');p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 shim="""window.testHidden=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>testHidden});window.setHidden=v=>{testHidden=v;document.dispatchEvent(new Event('visibilitychange'));};window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};"""
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>'+shim+'</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'")
 g=p.locator('#uxMissionGraph');g.locator('.ux-map-toggle').click();g.locator('.ux-map-select').select_option('gates');g.locator('.ux-center').click();p.evaluate("window.mapFirst=document.querySelector('#uxMissionGraph .ux-map-svg line')");g.locator('[data-ux-tool=in]').click();assert p.evaluate("mapFirst===document.querySelector('#uxMissionGraph .ux-map-svg line')"),'pan/zoom recreated static minimap geometry'
 assert p.evaluate("getComputedStyle(document.querySelector('#uxMissionGraph .ux-node')).transitionDuration==='0s'")
 p.locator('a[data-view=deployment]').click();p.wait_for_function("!deployLoading");p.evaluate('setHidden(true)');p.wait_for_timeout(150);count=calls.count('/api/deployment');overview=calls.count('/api/overview');p.wait_for_timeout(3400);assert calls.count('/api/deployment')==count;assert calls.count('/api/overview')==overview;p.evaluate('setHidden(false)');p.wait_for_function("!deployLoading&&!busy");p.wait_for_timeout(250);assert calls.count('/api/deployment')==count+1,(calls,count);assert calls.count('/api/overview')==overview+1
 p.set_viewport_size({'width':390,'height':900});p.wait_for_function("document.getElementById('sideNav').inert");p.locator('#menu').click();assert p.locator('#menu').get_attribute('aria-label')=='Close navigation';assert not p.locator('#sideNav').evaluate('e=>e.inert');assert p.locator('#main').evaluate('e=>e.inert')
 p.locator('#uxPreferences').focus();p.keyboard.press('Tab');assert p.locator('#themeToggle').evaluate('e=>e===document.activeElement');p.keyboard.press('Tab');assert p.locator('#menu').evaluate('e=>e===document.activeElement');p.keyboard.press('Tab');assert p.locator('a[data-view=overview]').evaluate('e=>e===document.activeElement');p.keyboard.press('Shift+Tab');assert p.locator('#menu').evaluate('e=>e===document.activeElement');p.keyboard.press('Escape');assert p.locator('#menu').evaluate('e=>e===document.activeElement');assert p.locator('#sideNav').evaluate('e=>e.inert')
 p.locator('#menu').click();p.locator('a[data-view=analytics]').click();assert p.locator('#pageTitle').evaluate('e=>e===document.activeElement');assert not p.locator('#main').evaluate('e=>e.inert');assert p.locator('#sideNav').evaluate('e=>e.inert')
 p.set_viewport_size({'width':1440,'height':1000});p.wait_for_function("!document.getElementById('sideNav').inert")
 p.locator('a[data-view=designer]').click();stage=p.locator('#studioNodes [data-studio-key]').first;stage.focus();stage.press('Space');assert stage.evaluate('e=>e===document.activeElement')
 p.locator('a[data-view=assurance]').click();p.wait_for_function('!evidenceLoading');up=p.locator('#evidenceSteps .v8step').nth(1).locator('[data-up]');k=up.get_attribute('data-up');up.focus();up.press('Enter');assert p.locator(f'#evidenceSteps [data-down={k}]').evaluate('e=>e===document.activeElement')
 p.locator('a[data-view=overview]').click();p.wait_for_timeout(100)
 # Computed colors on representative opaque surfaces; not a full contrast audit.
 for theme in ['midnight','oled']:
  p.evaluate(f"setTheme('{theme}')")
  results=p.evaluate(r'''() => {const linear=x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4};const lum=c=>{const v=c.match(/[\d.]+/g).map(Number);return .2126*linear(v[0])+.7152*linear(v[1])+.0722*linear(v[2]);};return ['#pageTitle','.subtitle','.nav a.active','.nav a:not(.active)','.toolbar .btn.primary'].map(sel=>{const e=document.querySelector(sel),fg=getComputedStyle(e).color;let n=e,bg;while(n){bg=getComputedStyle(n).backgroundColor;if(bg.startsWith('rgb('))break;n=n.parentElement;}const a=lum(fg),b=lum(bg);return {sel,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}})}''')
  print(theme,results,flush=True);assert all(x['ratio']>=4.5 for x in results),results
 assert not errors,errors;assert not posts,posts;print('V13.9: static minimap geometry retained, reduced motion, hidden polling pause/resume, mobile sidebar keyboard controls and route focus, zero writes PASS',flush=True);b.close()
