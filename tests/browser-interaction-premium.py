"""Isolated fixture: UI-only controls, matching-identity refresh, chart inspection and unavailable states."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import datetime,json,os
root=Path(__file__).resolve().parents[1];now=datetime.datetime.now(datetime.timezone.utc);iso=lambda s:(now+datetime.timedelta(seconds=s)).isoformat(); G=1073741824
state={'available':True,'cpu':15};errors=[];posts=[]
def fixture(path,opts):
 if opts.get('method')=='POST':posts.append(path)
 if path=='/api/session':return {'ok':True,'data':{'controls':False,'repository':'muhammadmobeenuk/RepX-AI'}}
 if path=='/api/overview':return {'ok':True,'data':{'runs':[],'runners':[],'observedAt':iso(0)}}
 if path=='/api/infrastructure' and state['available']:return {'ok':True,'data':{'observedAt':iso(0),'host':{'cpuPercent':state['cpu'],'totalBytes':16*G,'freeBytes':6*G},'vm':None,'drive':None,'points':[{'at':iso(-40),'cpu':12,'memory':60},{'at':iso(-20),'cpu':None,'memory':65},{'at':iso(0),'cpu':state['cpu'],'memory':70}]}}
 return {'ok':False,'data':{'error':'Unavailable fixture'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1050});p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 shim="""window.fixtureStore=new Map();Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:k=>fixtureStore.get(k)||null,setItem:(k,v)=>fixtureStore.set(k,String(v))}});window.fetch=async(path,opts)=>{const r=await fixture(path,opts||{});return {ok:r.ok,json:async()=>r.data};};"""
 html=(root/'index.html').read_text().replace('<script src="app.js"></script>','<script>'+shim+'</script><script>'+(root/'app.js').read_text()+'</script>');p.set_content(html);p.wait_for_function("document.getElementById('mode').textContent==='LIVE CONNECTION'")
 g=p.locator('#uxMissionGraph');g.locator('[data-key=routing]').focus();g.locator('[data-key=routing]').press('Enter');assert g.locator('.ux-fact-state').inner_text()=='Planned · not observed';assert g.locator('.ux-fact-in').inner_text()=='Exact revision';assert 'CI gates' in g.locator('.ux-fact-out').inner_text()
 g.locator('.ux-map-toggle').click();assert g.locator('.ux-minimap').is_visible();assert g.locator('.ux-map-svg rect.selected').count()==1;g.locator('.ux-map-select').select_option('gates');assert g.locator('.ux-selected').inner_text()=='CI gates';assert g.locator('.ux-center').is_enabled();g.locator('.ux-center').click();assert g.locator('.ux-map-svg .ux-map-window').count()==1
 p.locator('#uxPreferences').click();p.locator('#uxDensity').select_option('compact');assert g.locator('.ux-minimap').is_visible();p.locator('#uxMotion').select_option('reduce');p.locator('#uxMapDefault').check();assert p.evaluate("document.documentElement.dataset.uxMotion==='reduce'&&document.documentElement.dataset.uxDensity==='compact'");assert json.loads(p.evaluate("fixtureStore.get('repx-studio-display-v1')"))=={'density':'compact','motion':'reduce','graphMap':True};p.locator('#uxPrefsClose').click();assert p.locator('#uxPreferences').evaluate('(e)=>e===document.activeElement')
 p.locator('a[data-view=infrastructure]').click();p.wait_for_selector('#infGraph .ux-node');g=p.locator('#infGraph');n=g.locator('[data-key=host]');n.focus();n.press('Enter');assert '15.0%' in g.locator('.ux-description').inner_text();g.locator('[data-ux-tool=lock]').click();g.locator('[data-ux-tool=in]').click();zoom=g.locator('.ux-zoom').inner_text();assert g.locator('.ux-minimap').is_visible();state['cpu']=35;p.locator('#infraRefresh').click();p.wait_for_function("document.querySelector('#infGraph .ux-description').textContent.includes('35.0%')");assert g.locator('.ux-selected').inner_text()=='Local workstation';assert g.locator('[data-ux-tool=lock]').get_attribute('aria-pressed')=='true';assert g.locator('.ux-zoom').inner_text()==zoom
 chart=p.locator('#resourceChart svg');p.locator('#infSample').select_option(index=1);assert chart.locator('.inf-crosshair circle').count()==1;assert p.locator('#infSampleValues dd').all_inner_texts()==['—','65.0%','—'];xy=chart.evaluate("e=>{const p=e.createSVGPoint();p.x=66;p.y=100;const q=p.matrixTransform(e.getScreenCTM());return {x:q.x,y:q.y}}")
 chart.scroll_into_view_if_needed();xy=chart.evaluate("e=>{const p=e.createSVGPoint();p.x=66;p.y=100;const q=p.matrixTransform(e.getScreenCTM());return {x:q.x,y:q.y}}")
 p.mouse.click(xy['x'],xy['y']);assert p.locator('#infSampleValues dd').all_inner_texts()==['12.0%','60.0%','—'];assert chart.locator('.inf-crosshair circle').count()==2
 if os.getenv('UX_INTERACTION_SCREENSHOT'):
  p.locator('#infGraph').scroll_into_view_if_needed();p.locator('#infGraph').screenshot(path=os.environ['UX_INTERACTION_SCREENSHOT'])
 for width in [320,390,768,1024,1440,1920]:
  p.set_viewport_size({'width':width,'height':900});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
 state['available']=False;p.locator('#infraRefresh').click();p.wait_for_function("document.querySelector('#infGraph').textContent.includes('No topology evidence')");assert p.locator('#infGraph .ux-node-facts').count()==0;assert p.locator('#resourceChart svg').count()==0;assert p.locator('#infSelectedTime').inner_text()=='No measured observation selected'
 p.locator('#uxPreferences').click();p.locator('#uxPrefsReset').click();assert json.loads(p.evaluate("fixtureStore.get('repx-studio-display-v1')"))=={'density':'comfortable','motion':'system','graphMap':False};p.locator('#uxPrefsClose').click()
 assert not errors,errors;assert not posts,posts;print('V13.3: graph facts and minimap, persisted display preferences (fixture storage), same-identity refresh and invalidation, chart crosshair, six widths, zero writes PASS');b.close()
